import assert from 'node:assert/strict';
import test from 'node:test';
import type { PackedMesh } from '../types/slicer';
import { simplifyPackedMesh } from './meshSimplify';
import { computePackedBounds } from './stlStreamParser';

/** Builds a dense closed UV sphere with `segU * segV * 2` triangles. */
function buildDenseSphere(radius: number, segU: number, segV: number): PackedMesh {
  const tris: number[] = [];
  const pt = (u: number, v: number): [number, number, number] => {
    const th = (u / segU) * Math.PI * 2;
    const ph = (v / segV) * Math.PI;
    const sinP = Math.sin(ph);
    return [
      radius * sinP * Math.cos(th),
      radius * Math.cos(ph) + radius,
      radius * sinP * Math.sin(th),
    ];
  };

  for (let v = 0; v < segV; v++) {
    for (let u = 0; u < segU; u++) {
      const a = pt(u, v);
      const b = pt(u + 1, v);
      const c = pt(u + 1, v + 1);
      const d = pt(u, v + 1);
      if (v > 0) tris.push(...a, ...b, ...c);
      if (v < segV - 1) tris.push(...a, ...c, ...d);
    }
  }

  const positions = new Float32Array(tris);
  const triangleCount = positions.length / 9;
  return {
    positions,
    triangleCount,
    bounds: computePackedBounds(positions, triangleCount),
  };
}

function totalSurfaceArea(mesh: PackedMesh): number {
  let area = 0;
  const p = mesh.positions;
  for (let i = 0; i < mesh.triangleCount; i++) {
    const o = i * 9;
    const e1x = p[o + 3] - p[o], e1y = p[o + 4] - p[o + 1], e1z = p[o + 5] - p[o + 2];
    const e2x = p[o + 6] - p[o], e2y = p[o + 7] - p[o + 1], e2z = p[o + 8] - p[o + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    area += 0.5 * Math.hypot(nx, ny, nz);
  }
  return area;
}

test('simplifyPackedMesh returns small meshes untouched', () => {
  const small = buildDenseSphere(50, 12, 8);
  const out = simplifyPackedMesh(small, 5000);
  assert.equal(out, small);
});

test('simplifyPackedMesh preserves solid surface area and bounds with zero degenerate triangles', () => {
  const dense = buildDenseSphere(100, 120, 80); // ~18,960 triangles
  const areaBefore = totalSurfaceArea(dense);
  const simplified = simplifyPackedMesh(dense, 2500);

  assert.ok(simplified.triangleCount > 200, 'simplified mesh should remain substantial');
  assert.ok(
    simplified.triangleCount <= 2500 * 1.15,
    `expected <= ~2875 tris, got ${simplified.triangleCount}`
  );

  // Surface area MUST remain very close to the original closed sphere (NOT 15% Swiss cheese!)
  const areaAfter = totalSurfaceArea(simplified);
  const areaRatio = areaAfter / areaBefore;
  assert.ok(
    areaRatio > 0.90 && areaRatio < 1.10,
    `surface area ratio should stay near 1.0 (got ${areaRatio.toFixed(3)})`
  );

  // Bounding box stays tight
  assert.ok(Math.abs(simplified.bounds.size.x - dense.bounds.size.x) < 12);
  assert.ok(Math.abs(simplified.bounds.size.y - dense.bounds.size.y) < 12);
  assert.ok(Math.abs(simplified.bounds.size.z - dense.bounds.size.z) < 12);

  // Zero degenerate triangles
  const p = simplified.positions;
  for (let i = 0; i < simplified.triangleCount; i++) {
    const o = i * 9;
    const e1x = p[o + 3] - p[o], e1y = p[o + 4] - p[o + 1], e1z = p[o + 5] - p[o + 2];
    const e2x = p[o + 6] - p[o], e2y = p[o + 7] - p[o + 1], e2z = p[o + 8] - p[o + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    assert.ok(nx * nx + ny * ny + nz * nz > 1e-12, `degenerate triangle at ${i}`);
  }
});
