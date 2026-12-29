import test from 'node:test';
import assert from 'node:assert/strict';
import type { PackedMesh } from '../types/slicer';
import { computePackedBounds } from './stlStreamParser';
import {
  normalizeRotationDeg,
  rotateDirectionAroundAxis,
  transformPackedMeshScaleAndAxisRotation,
} from './meshQuality';

function makeBoxPackedMesh(w: number, h: number, d: number): PackedMesh {
  const hw = w / 2;
  const hd = d / 2;
  const verts = [
    // bottom
    -hw, 0, -hd, hw, 0, hd, hw, 0, -hd,
    -hw, 0, -hd, -hw, 0, hd, hw, 0, hd,
    // top
    -hw, h, -hd, hw, h, -hd, hw, h, hd,
    -hw, h, -hd, hw, h, hd, -hw, h, hd,
    // front
    -hw, 0, hd, -hw, h, hd, hw, h, hd,
    -hw, 0, hd, hw, h, hd, hw, 0, hd,
    // back
    -hw, 0, -hd, hw, h, -hd, -hw, h, -hd,
    -hw, 0, -hd, hw, 0, -hd, hw, h, -hd,
    // left
    -hw, 0, -hd, -hw, h, hd, -hw, h, -hd,
    -hw, 0, -hd, -hw, 0, hd, -hw, h, hd,
    // right
    hw, 0, -hd, hw, h, -hd, hw, h, hd,
    hw, 0, -hd, hw, h, hd, hw, 0, hd,
  ];
  const positions = new Float32Array(verts);
  return {
    positions,
    triangleCount: positions.length / 9,
    bounds: computePackedBounds(positions, positions.length / 9),
  };
}

test('normalizeRotationDeg wraps negative and >=360 angles cleanly', () => {
  assert.equal(normalizeRotationDeg(0), 0);
  assert.equal(normalizeRotationDeg(360), 0);
  assert.equal(normalizeRotationDeg(405), 45);
  assert.equal(normalizeRotationDeg(-90), 270);
});

test('transformPackedMeshScaleAndAxisRotation preserves dimensions across Y, X, Z 0-360° rotations', () => {
  const box = makeBoxPackedMesh(100, 60, 40);
  const targetZero = { x: 500, y: 300, z: 200 };

  // 0 and 360 return exact unrotated reference without drift
  const r0 = transformPackedMeshScaleAndAxisRotation(box, targetZero, 'Y', 0);
  const r360 = transformPackedMeshScaleAndAxisRotation(box, targetZero, 'Y', 360);
  assert.equal(r0.mesh, box);
  assert.deepEqual(r0.rotatedSize, targetZero);
  assert.equal(r360.mesh, box);
  assert.deepEqual(r360.rotatedSize, targetZero);

  // 90° around Y swaps X and Z, preserves Y height and grounds minY=0
  const rY90 = transformPackedMeshScaleAndAxisRotation(box, targetZero, 'Y', 90);
  assert.deepEqual(rY90.rotatedSize, { x: 200, y: 300, z: 500 });
  assert.ok(Math.abs(rY90.mesh.bounds.min.y) < 1e-4);

  // 45° around Y grows bounding X/Z footprint accurately (~495) without shrinking the mesh
  const rY45 = transformPackedMeshScaleAndAxisRotation(box, targetZero, 'Y', 45);
  assert.ok(rY45.rotatedSize.x >= 490 && rY45.rotatedSize.x <= 500);
  assert.equal(rY45.rotatedSize.y, 300);

  // 90° around X swaps Y and Z while preserving X
  const rX90 = transformPackedMeshScaleAndAxisRotation(box, targetZero, 'X', 90);
  assert.deepEqual(rX90.rotatedSize, { x: 500, y: 200, z: 300 });
  assert.ok(Math.abs(rX90.mesh.bounds.min.y) < 1e-4);

  // 90° around Z swaps X and Y while preserving Z
  const rZ90 = transformPackedMeshScaleAndAxisRotation(box, targetZero, 'Z', 90);
  assert.deepEqual(rZ90.rotatedSize, { x: 300, y: 500, z: 200 });
  assert.ok(Math.abs(rZ90.mesh.bounds.min.y) < 1e-4);
});

test('inverse pivot transform keeps asymmetric shape vertices stationary across X, Y, Z rotations', () => {
  // Asymmetric L-wedge so center shifts when rotated
  const verts = new Float32Array([
    -100, 0, -40,  100, 0, -40,  -80, 120, 20,
    -100, 0, 40,   100, 0, 40,   -80, 120, 20,
  ]);
  const mesh: PackedMesh = {
    positions: verts,
    triangleCount: 2,
    bounds: computePackedBounds(verts, 2),
  };
  const worldSize = { x: 400, y: 240, z: 160 };
  const b0 = mesh.bounds;
  const sx = worldSize.x / b0.size.x;
  const sy = worldSize.y / b0.size.y;
  const sz = worldSize.z / b0.size.z;

  for (const spinAxis of ['X', 'Y', 'Z'] as const) {
    for (const deg of [0, 37, 90, 143, 270]) {
      const sliced = transformPackedMeshScaleAndAxisRotation(mesh, worldSize, spinAxis, -deg);
      const pos = sliced.mesh.positions;
      const sb = sliced.mesh.bounds;
      const ssx = sb.size.x > 1e-6 ? sliced.rotatedSize.x / sb.size.x : 1;
      const ssy = sb.size.y > 1e-6 ? sliced.rotatedSize.y / sb.size.y : 1;
      const ssz = sb.size.z > 1e-6 ? sliced.rotatedSize.z / sb.size.z : 1;
      for (let i = 0; i < pos.length; i += 3) {
        const expectedWorld = {
          x: (verts[i] - b0.center.x) * sx,
          y: (verts[i + 1] - b0.min.y) * sy,
          z: (verts[i + 2] - b0.center.z) * sz,
        };
        const sliceSpacePt = {
          x: (pos[i] - sb.center.x) * ssx,
          y: (pos[i + 1] - sb.min.y) * ssy,
          z: (pos[i + 2] - sb.center.z) * ssz,
        };
        const shifted = {
          x: sliceSpacePt.x + sliced.pivotShift.x,
          y: sliceSpacePt.y + sliced.pivotShift.y,
          z: sliceSpacePt.z + sliced.pivotShift.z,
        };
        const rotatedBack = rotateDirectionAroundAxis(shifted, spinAxis, deg);
        const restoredWorld = {
          x: rotatedBack.x,
          y: rotatedBack.y + worldSize.y * 0.5,
          z: rotatedBack.z,
        };
        assert.ok(Math.abs(restoredWorld.x - expectedWorld.x) < 1.0);
        assert.ok(Math.abs(restoredWorld.y - expectedWorld.y) < 1.0);
        assert.ok(Math.abs(restoredWorld.z - expectedWorld.z) < 1.0);
      }
    }
  }
});

