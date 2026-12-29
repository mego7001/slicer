import test from 'node:test';
import assert from 'node:assert/strict';
import type { PackedMesh } from '../types/slicer';
import { computePackedBounds } from './stlStreamParser';
import { computeSignedVolume } from './meshQuality';
import {
  computeSmoothVertexNormals,
  measureMeshFacetSharpness,
  smoothPackedMesh,
} from './meshSmooth';

function buildFacetedOctahedron(radius = 100): PackedMesh {
  const verts = [
    [0, radius * 2, 0], // top
    [radius, radius, 0],
    [0, radius, radius],
    [-radius, radius, 0],
    [0, radius, -radius],
    [0, 0, 0], // bottom at Y=0
  ];
  // Outward CCW faces
  const faces = [
    [0, 2, 1],
    [0, 3, 2],
    [0, 4, 3],
    [0, 1, 4],
    [5, 1, 2],
    [5, 2, 3],
    [5, 3, 4],
    [5, 4, 1],
  ];
  const positions = new Float32Array(faces.length * 9);
  faces.forEach(([a, b, c], i) => {
    const o = i * 9;
    positions[o] = verts[a][0]; positions[o + 1] = verts[a][1]; positions[o + 2] = verts[a][2];
    positions[o + 3] = verts[b][0]; positions[o + 4] = verts[b][1]; positions[o + 5] = verts[b][2];
    positions[o + 6] = verts[c][0]; positions[o + 7] = verts[c][1]; positions[o + 8] = verts[c][2];
  });
  return {
    positions,
    triangleCount: faces.length,
    bounds: computePackedBounds(positions, faces.length),
    format: 'binary',
  };
}

function buildSpikyCylinder(radialSegs = 12, heightSegs = 8, radius = 80, height = 240): PackedMesh {
  const ringVerts: Array<Array<[number, number, number]>> = [];
  for (let yIdx = 0; yIdx <= heightSegs; yIdx++) {
    const y = (yIdx / heightSegs) * height;
    const row: Array<[number, number, number]> = [];
    for (let i = 0; i < radialSegs; i++) {
      const ang = (i / radialSegs) * Math.PI * 2;
      const jitter =
        yIdx > 0 && yIdx < heightSegs
          ? ((i + yIdx) % 2 === 0 ? 12 : -10)
          : 0;
      const r = radius + jitter;
      row.push([Math.cos(ang) * r, y, Math.sin(ang) * r]);
    }
    ringVerts.push(row);
  }

  const tris: number[] = [];
  const pushTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    tris.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };

  for (let y = 0; y < heightSegs; y++) {
    for (let i = 0; i < radialSegs; i++) {
      const next = (i + 1) % radialSegs;
      const p00 = ringVerts[y][i];
      const p10 = ringVerts[y][next];
      const p01 = ringVerts[y + 1][i];
      const p11 = ringVerts[y + 1][next];
      pushTri(p00, p01, p11);
      pushTri(p00, p11, p10);
    }
  }

  const botCenter: [number, number, number] = [0, 0, 0];
  const topCenter: [number, number, number] = [0, height, 0];
  for (let i = 0; i < radialSegs; i++) {
    const next = (i + 1) % radialSegs;
    pushTri(botCenter, ringVerts[0][i], ringVerts[0][next]);
    pushTri(topCenter, ringVerts[heightSegs][next], ringVerts[heightSegs][i]);
  }

  const positions = new Float32Array(tris);
  const count = positions.length / 9;
  return {
    positions,
    triangleCount: count,
    bounds: computePackedBounds(positions, count),
    format: 'binary',
  };
}

test('smoothPackedMesh off level returns original mesh untouched', () => {
  const octa = buildFacetedOctahedron(100);
  const res = smoothPackedMesh(octa, { level: 'off' });
  assert.equal(res.mesh, octa);
  assert.equal(res.iterationsApplied, 0);
  assert.equal(res.subdivided, false);
});

test('smoothPackedMesh subdivides coarse meshes on medium/high and dramatically reduces facet sharpness without shrinking volume', () => {
  const octa = buildFacetedOctahedron(100);
  const rawVol = computeSignedVolume(octa);
  assert.ok(rawVol > 0);

  const med = smoothPackedMesh(octa, { level: 'medium' });
  assert.equal(med.subdivided, true);
  assert.equal(med.mesh.triangleCount, 32);
  assert.ok(med.afterSharpnessDeg < med.beforeSharpnessDeg, 'medium smoothing lowers facet sharpness');

  const high = smoothPackedMesh(octa, { level: 'high' });
  assert.ok(high.afterSharpnessDeg < med.afterSharpnessDeg, 'high smoothing lowers sharpness further');

  for (let i = 0; i < high.mesh.positions.length; i++) {
    assert.ok(Number.isFinite(high.mesh.positions[i]));
  }
  const highVol = computeSignedVolume(high.mesh);
  assert.ok(highVol > rawVol * 0.85, `expected non-shrinking volume, got ${highVol} vs ${rawVol}`);
});

test('smoothPackedMesh removes jagged spikes on faceted STL while keeping flat bed base grounded at minY=0', () => {
  const spiky = buildSpikyCylinder();
  const sharpBefore = measureMeshFacetSharpness(spiky);

  const light = smoothPackedMesh(spiky, { level: 'light' });
  const medium = smoothPackedMesh(spiky, { level: 'medium' });
  const high = smoothPackedMesh(spiky, { level: 'high' });

  assert.ok(light.afterSharpnessDeg < sharpBefore);
  assert.ok(medium.afterSharpnessDeg < sharpBefore * 0.65);
  assert.ok(high.afterSharpnessDeg <= medium.afterSharpnessDeg);
  assert.ok(Math.abs(high.mesh.bounds.min.y) < 1e-3, 'bottom base stays grounded at Y=0');
  assert.ok(computeSignedVolume(high.mesh) > 0, 'outward winding preserved');
});

test('computeSmoothVertexNormals averages curved neighbors while keeping 90-degree creases razor crisp', () => {
  // Tri 0 in XY plane -> normal (0, 0, +1)
  // Tri 1 tilted 30° around Y axis sharing (0,0,0)-(0,10,0) -> normal (0.5, 0, 0.866)
  // Tri 2 flat 90° base cap in XZ plane sharing (0,0,0)-(10,0,0) -> normal (0, +1, 0)
  const positions = new Float32Array([
    0, 0, 0,  10, 0, 0,  0, 10, 0,
    0, 0, 0,  0, 10, 0,  -8.66, 0, 5,
    0, 0, 0,  10, 0, 10,  10, 0, 0,
  ]);

  const normals = computeSmoothVertexNormals(positions, 65);
  assert.equal(normals.length, positions.length);

  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    assert.ok(Math.abs(len - 1) < 1e-3, `expected unit normal, got ${len}`);
  }

  // Tri 0 corner (0,10,0) and Tri 1 corner (0,10,0) share smoothed normal (within 30° < 65°)
  assert.ok(Math.abs(normals[6] - normals[12]) < 1e-4);
  assert.ok(Math.abs(normals[7] - normals[13]) < 1e-4);
  assert.ok(Math.abs(normals[8] - normals[14]) < 1e-4);

  // Tri 2 (90° flat cap) corner (0,0,0) at index 18..20 MUST stay exact (0, +1, 0), ZERO bleeding!
  assert.ok(Math.abs(normals[18]) < 1e-4);
  assert.ok(Math.abs(normals[19] - 1) < 1e-4, `expected crisp +Y cap normal, got ${normals[19]}`);
  assert.ok(Math.abs(normals[20]) < 1e-4);
});
