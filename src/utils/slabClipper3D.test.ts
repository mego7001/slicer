import assert from 'node:assert/strict';
import test from 'node:test';
import type { ComputedSlice, PackedMesh, SliceAxis, Vec3 } from '../types/slicer';
import { clipAllSlabsFromPackedMesh, export3DSlabToBinarySTL } from './slabClipper3D';

/**
 * Builds a closed watertight square pyramid with base centered at (0,0,0),
 * width=100 (X), depth=100 (Z), height=90 (Y) — every side wall is angled ~60.9°,
 * which makes it an ideal test for true 3D carved slab clipping vs flat 2D prisms.
 */
function buildPyramidPackedMesh(): PackedMesh {
  const hw = 50;
  const hd = 50;
  const h = 90;
  const bl: Vec3 = { x: -hw, y: 0, z: -hd };
  const br: Vec3 = { x: hw, y: 0, z: -hd };
  const fr: Vec3 = { x: hw, y: 0, z: hd };
  const fl: Vec3 = { x: -hw, y: 0, z: hd };
  const apex: Vec3 = { x: 0, y: h, z: 0 };

  const tris: Array<[Vec3, Vec3, Vec3]> = [
    // Base (outward normal -Y)
    [bl, br, fr],
    [bl, fr, fl],
    // Front (+Z/+Y)
    [fl, fr, apex],
    // Right (+X/+Y)
    [fr, br, apex],
    // Back (-Z/+Y)
    [br, bl, apex],
    // Left (-X/+Y)
    [bl, fl, apex],
  ];

  const positions = new Float32Array(tris.length * 9);
  tris.forEach(([a, b, c], i) => {
    const o = i * 9;
    positions[o] = a.x;
    positions[o + 1] = a.y;
    positions[o + 2] = a.z;
    positions[o + 3] = b.x;
    positions[o + 4] = b.y;
    positions[o + 5] = b.z;
    positions[o + 6] = c.x;
    positions[o + 7] = c.y;
    positions[o + 8] = c.z;
  });

  return {
    positions,
    triangleCount: tris.length,
    bounds: {
      min: { x: -hw, y: 0, z: -hd },
      max: { x: hw, y: h, z: hd },
      size: { x: hw * 2, y: h, z: hd * 2 },
      center: { x: 0, y: h * 0.5, z: 0 },
    },
  };
}

function makeThreeSlices(totalSpan: number): ComputedSlice[] {
  const step = totalSpan / 3;
  return [0, 1, 2].map((i) => ({
    id: `s-${i}`,
    index: i,
    number: i + 1,
    thickness: step,
    offsetStart: i * step,
    offsetEnd: (i + 1) * step,
    offsetCenter: (i + 0.5) * step,
    enabled: true,
    contours: [],
    dowels: [],
    bbox: { minX: -50, minY: -50, maxX: 50, maxY: 50, width: 100, height: 100 },
    minRect: { width: 100, length: 100, area: 10000, angleDeg: 0, center: { x: 0, y: 0 }, corners: [] },
    outerArea: 5000,
    holeArea: 0,
    netArea: 5000,
    perimeter: 300,
    detailScore: 0.5,
    fitsSheet: true,
    fitsSheetRotated: false,
    partColor: '#136355',
  }));
}

function triNormal(pos: Float32Array, triIdx: number): Vec3 {
  const o = triIdx * 9;
  const ax = pos[o], ay = pos[o + 1], az = pos[o + 2];
  const bx = pos[o + 3], by = pos[o + 4], bz = pos[o + 5];
  const cx = pos[o + 6], cy = pos[o + 7], cz = pos[o + 8];
  const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
  const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
  const nx = e1y * e2z - e1z * e2y;
  const ny = e1z * e2x - e1x * e2z;
  const nz = e1x * e2y - e1y * e2x;
  const len = Math.hypot(nx, ny, nz) || 1;
  return { x: nx / len, y: ny / len, z: nz / len };
}

test('clipAllSlabsFromPackedMesh preserves sloped 3D surfaces and bounds along Y, X, and Z', () => {
  const pyramid = buildPyramidPackedMesh();
  const targetSize: Vec3 = { x: 100, y: 90, z: 100 };

  for (const axis of ['Y', 'X', 'Z'] as SliceAxis[]) {
    const span = axis === 'X' ? targetSize.x : axis === 'Y' ? targetSize.y : targetSize.z;
    const slices = makeThreeSlices(span);
    const slabs = clipAllSlabsFromPackedMesh(pyramid, targetSize, axis, slices, {
      includeCaps: true,
    });

    assert.equal(slabs.length, 3, `expected 3 slabs for axis ${axis}`);

    for (const slab of slabs) {
      assert.ok(slab.triangleCount > 0, `slab ${slab.sliceNumber} on ${axis} should have triangles`);

      let foundSloped = false;
      for (let i = 0; i < slab.triangleCount; i++) {
        const o = i * 9;
        for (let v = 0; v < 3; v++) {
          const coord =
            axis === 'Y' ? slab.positions[o + v * 3 + 1]
              : axis === 'X' ? slab.positions[o + v * 3]
                : slab.positions[o + v * 3 + 2];
          assert.ok(
            coord >= slab.axisStart - 1e-3 && coord <= slab.axisEnd + 1e-3,
            `vertex ${coord} out of [${slab.axisStart}, ${slab.axisEnd}] on axis ${axis}`
          );
        }

        const n = triNormal(slab.positions, i);
        const axisComp = Math.abs(axis === 'Y' ? n.y : axis === 'X' ? n.x : n.z);
        // True sloped wall normal has component strictly between 0.05 and 0.95 along slice axis
        if (axisComp > 0.05 && axisComp < 0.95) {
          foundSloped = true;
        }
      }

      assert.ok(
        foundSloped,
        `slab ${slab.sliceNumber} on ${axis} must preserve sloped 3D triangles (not flat 2D prism walls)`
      );
    }
  }
});

test('middle slab on Y has outward flat lower (-Y) and upper (+Y) glue-up caps', () => {
  const pyramid = buildPyramidPackedMesh();
  const targetSize: Vec3 = { x: 100, y: 90, z: 100 };
  const slices = makeThreeSlices(90);

  const slabs = clipAllSlabsFromPackedMesh(pyramid, targetSize, 'Y', slices, {
    includeCaps: true,
    onlySliceIndex: 1,
  });

  assert.equal(slabs.length, 1);
  const mid = slabs[0];
  let hasLowerCap = false;
  let hasUpperCap = false;

  for (let i = 0; i < mid.triangleCount; i++) {
    const o = i * 9;
    const y0 = mid.positions[o + 1];
    const y1 = mid.positions[o + 4];
    const y2 = mid.positions[o + 7];
    const n = triNormal(mid.positions, i);
    if (Math.abs(y0 - 30) < 0.01 && Math.abs(y1 - 30) < 0.01 && Math.abs(y2 - 30) < 0.01) {
      assert.ok(n.y < -0.95, `lower cap normal should point -Y, got ${n.y}`);
      hasLowerCap = true;
    }
    if (Math.abs(y0 - 60) < 0.01 && Math.abs(y1 - 60) < 0.01 && Math.abs(y2 - 60) < 0.01) {
      assert.ok(n.y > 0.95, `upper cap normal should point +Y, got ${n.y}`);
      hasUpperCap = true;
    }
  }

  assert.ok(hasLowerCap, 'middle slab should have a flat lower cap at y=30');
  assert.ok(hasUpperCap, 'middle slab should have a flat upper cap at y=60');
});

test('export3DSlabToBinarySTL writes valid CNC Z-up Binary STL grounded at Z=0', () => {
  const pyramid = buildPyramidPackedMesh();
  const targetSize: Vec3 = { x: 100, y: 90, z: 100 };
  const slices = makeThreeSlices(90);

  const buf = export3DSlabToBinarySTL(pyramid, targetSize, 'Y', slices, 1, {
    modelName: 'PyramidTest',
    groundToZ0: true,
  });

  assert.ok(buf.byteLength > 84);
  const view = new DataView(buf);
  const triCount = view.getUint32(80, true);
  assert.ok(triCount > 0);
  assert.equal(buf.byteLength, 84 + triCount * 50);

  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  let foundSloped = false;

  for (let i = 0; i < triCount; i++) {
    const off = 84 + i * 50;
    const nz = view.getFloat32(off + 8, true);
    if (Math.abs(nz) > 0.05 && Math.abs(nz) < 0.95) foundSloped = true;
    for (let v = 0; v < 3; v++) {
      const vo = off + 12 + v * 12;
      const x = view.getFloat32(vo, true);
      const y = view.getFloat32(vo + 4, true);
      const z = view.getFloat32(vo + 8, true);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }

  assert.ok(Math.abs(minZ) < 1e-3, `slab should be grounded at Z=0, got minZ=${minZ}`);
  assert.ok(Math.abs(maxZ - 30) < 0.05, `slab thickness should be ~30mm, got maxZ=${maxZ}`);
  assert.ok(Math.abs((minX + maxX) * 0.5) < 1e-2, 'X should be centered around 0');
  assert.ok(Math.abs((minY + maxY) * 0.5) < 1e-2, 'Y should be centered around 0');
  assert.ok(foundSloped, 'exported STL must keep 3D sloped outer surfaces');
});

test('maxSourceTriangles striding runs cleanly without throwing', () => {
  const pyramid = buildPyramidPackedMesh();
  const targetSize: Vec3 = { x: 100, y: 90, z: 100 };
  const slices = makeThreeSlices(90);

  const slabs = clipAllSlabsFromPackedMesh(pyramid, targetSize, 'Y', slices, {
    maxSourceTriangles: 4,
    includeCaps: false,
  });
  assert.equal(slabs.length, 3);
});
