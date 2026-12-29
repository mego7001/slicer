import test from 'node:test';
import assert from 'node:assert/strict';
import type { Triangle } from '../types/slicer';
import {
  buildUniformSlicePlan,
  chainSegmentsToLoops,
  classifyContours,
  computeAdaptiveThicknessPlan,
  computeBounds3D,
  computeMinAreaRect,
  computeSlicesFromPlan,
  intersectMeshWithPlane,
  mergeSliceWithNext,
  scaleAndGroundTriangles,
  signedPolygonArea,
  splitSliceInPlan,
} from './slicingEngine';

/** Helper: builds a closed 12-triangle axis-aligned box. */
function makeBoxTriangles(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Triangle[] {
  const v = [
    { x: x0, y: y0, z: z0 }, // 0
    { x: x1, y: y0, z: z0 }, // 1
    { x: x1, y: y1, z: z0 }, // 2
    { x: x0, y: y1, z: z0 }, // 3
    { x: x0, y: y0, z: z1 }, // 4
    { x: x1, y: y0, z: z1 }, // 5
    { x: x1, y: y1, z: z1 }, // 6
    { x: x0, y: y1, z: z1 }, // 7
  ];
  const faces = [
    [0, 2, 1], [0, 3, 2], // front
    [4, 5, 6], [4, 6, 7], // back
    [0, 1, 5], [0, 5, 4], // bottom
    [2, 3, 7], [2, 7, 6], // top
    [0, 4, 7], [0, 7, 3], // left
    [1, 2, 6], [1, 6, 5], // right
  ];
  return faces.map(([i, j, k]) => ({ a: v[i], b: v[j], c: v[k] }));
}

test('computeBounds3D and scaleAndGroundTriangles accurately ground and scale a box', () => {
  const raw = makeBoxTriangles(-10, 5, -20, 10, 25, 20);
  const scaled = scaleAndGroundTriangles(raw, { x: 200, y: 100, z: 400 });
  const b = computeBounds3D(scaled);
  assert.equal(Math.round(b.min.y), 0);
  assert.equal(Math.round(b.size.x), 200);
  assert.equal(Math.round(b.size.y), 100);
  assert.equal(Math.round(b.size.z), 400);
  assert.equal(Math.round(b.center.x), 0);
  assert.equal(Math.round(b.center.z), 0);
});

test('intersectMeshWithPlane extracts exact area contour for a solid box', () => {
  const box = makeBoxTriangles(0, 0, 0, 100, 200, 50);
  const segs = intersectMeshWithPlane(box, 'Y', 75);
  assert.ok(segs.length >= 4, 'Expected at least 4 segments cutting a box');
  const loops = chainSegmentsToLoops(segs, 0.25);
  assert.equal(loops.length, 1);
  const area = Math.abs(signedPolygonArea(loops[0]));
  assert.ok(Math.abs(area - 5000) < 5, `Expected area ~5000, got ${area}`);
});

test('classifyContours identifies nested hole with CW winding', () => {
  const outer = [
    { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 },
  ];
  const inner = [
    { x: 25, y: 25 }, { x: 75, y: 25 }, { x: 75, y: 75 }, { x: 25, y: 75 },
  ];
  const classified = classifyContours([inner, outer]);
  assert.equal(classified.length, 2);
  assert.equal(classified[0].isHole, false);
  assert.ok(classified[0].signedArea > 0, 'Outer contour must be CCW');
  assert.equal(classified[1].isHole, true);
  assert.ok(classified[1].signedArea < 0, 'Hole contour must be CW');
  assert.equal(Math.round(classified[0].area - classified[1].area), 7500);
});

test('computeMinAreaRect finds minimal width and length of a 45-degree rotated rectangle', () => {
  const w = 40;
  const l = 120;
  const angle = Math.PI / 4;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const corners = [
    { x: -w / 2, y: -l / 2 },
    { x: w / 2, y: -l / 2 },
    { x: w / 2, y: l / 2 },
    { x: -w / 2, y: l / 2 },
  ].map((p) => ({ x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos }));

  const minRect = computeMinAreaRect(corners);
  assert.ok(Math.abs(minRect.width - 40) < 0.5, `Expected min width 40, got ${minRect.width}`);
  assert.ok(Math.abs(minRect.length - 120) < 0.5, `Expected min length 120, got ${minRect.length}`);
});

test('per-slice thickness plan editing: split, merge, and custom thicknesses stack with zero gaps', () => {
  const box = makeBoxTriangles(-100, 0, -50, 100, 150, 50);
  const initial = buildUniformSlicePlan(150, 50);
  assert.equal(initial.length, 3);

  // Override slice #1 to 70mm and split slice #2
  initial[0].thickness = 70;
  const split = splitSliceInPlan(initial, 1);
  assert.equal(split.length, 4);
  assert.equal(split[1].thickness, 25);
  assert.equal(split[2].thickness, 25);

  // Merge back
  const merged = mergeSliceWithNext(split, 1);
  assert.equal(merged.length, 3);
  assert.equal(merged[1].thickness, 50);

  const slices = computeSlicesFromPlan(box, 'Y', merged, 600, 900, 8, 2);
  assert.equal(slices.length, 3);
  assert.equal(slices[0].offsetStart, 0);
  assert.equal(slices[0].offsetEnd, 70);
  assert.equal(slices[1].offsetStart, 70);
  assert.equal(slices[1].offsetEnd, 120);
  assert.equal(slices[2].offsetStart, 120);
  assert.equal(slices[2].offsetEnd, 170);
  assert.ok(slices[0].dowels.length >= 1, 'Expected alignment dowel holes inside solid box');
});

test('computeAdaptiveThicknessPlan produces valid positive thicknesses covering the axis', () => {
  const box = makeBoxTriangles(-50, 0, -50, 50, 120, 50);
  const plan = computeAdaptiveThicknessPlan(box, 'Y', [10, 20, 40]);
  assert.ok(plan.length >= 2);
  const total = plan.reduce((s, p) => s + p.thickness, 0);
  assert.ok(Math.abs(total - 120) < 10, `Expected sum near 120, got ${total}`);
});
