import test from 'node:test';
import assert from 'node:assert/strict';
import type { MachiningSettings, PackedMesh } from '../types/slicer';
import { computePackedBounds } from './stlStreamParser';
import { analyzeMeshQuality, repairPackedMesh, rotatePackedMesh90 } from './meshQuality';
import { extractConnectedComponents, cutPackedMeshByPlane } from './segmenter';
import { buildUniformSlicePlan, computeSlicesFromPackedMesh } from './slicingEngine';
import { analyzeSliceUndercuts } from './undercutCheck';
import {
  buildSliceStlFilename,
  exportPackedMeshToBinarySTL,
  exportSliceToBinarySTL,
  generateSummaryCSV,
  generateSummaryTXT,
} from './stlExporter';
import { nestSlicesOnSheets } from './nestingEngine';

function makeBoxPacked(
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  invert = false
): PackedMesh {
  const v = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  const faces = [
    // z = z0 (back face, normal -Z)
    [0, 2, 1], [0, 3, 2],
    // z = z1 (front face, normal +Z)
    [4, 5, 6], [4, 6, 7],
    // y = y0 (bottom face, normal -Y)
    [0, 1, 5], [0, 5, 4],
    // y = y1 (top face, normal +Y)
    [2, 3, 7], [2, 7, 6],
    // x = x0 (left face, normal -X)
    [0, 4, 7], [0, 7, 3],
    // x = x1 (right face, normal +X)
    [1, 2, 6], [1, 6, 5],
  ];
  const arr = new Float32Array(faces.length * 9);
  let off = 0;
  for (const [ia, ib, ic] of faces) {
    const a = v[ia];
    const b = invert ? v[ic] : v[ib];
    const c = invert ? v[ib] : v[ic];
    arr[off++] = a[0]; arr[off++] = a[1]; arr[off++] = a[2];
    arr[off++] = b[0]; arr[off++] = b[1]; arr[off++] = b[2];
    arr[off++] = c[0]; arr[off++] = c[1]; arr[off++] = c[2];
  }
  return {
    positions: arr,
    triangleCount: faces.length,
    bounds: computePackedBounds(arr, faces.length),
  };
}

function mergePacked(a: PackedMesh, b: PackedMesh): PackedMesh {
  const pos = new Float32Array(a.positions.length + b.positions.length);
  pos.set(a.positions, 0);
  pos.set(b.positions, a.positions.length);
  const count = a.triangleCount + b.triangleCount;
  return { positions: pos, triangleCount: count, bounds: computePackedBounds(pos, count) };
}

test('analyzeMeshQuality verifies watertight box and detects inverted/degenerate issues', () => {
  const box = makeBoxPacked(-50, 0, -40, 50, 80, 40, false);
  const q = analyzeMeshQuality(box);
  assert.equal(q.triangleCount, 12);
  assert.equal(q.openEdges, 0);
  assert.equal(q.nonManifoldEdges, 0);
  assert.equal(q.componentCount, 1);
  assert.equal(q.isWatertight, true);
  assert.equal(q.invertedNormals, false);

  // Inverted winding box
  const inv = makeBoxPacked(-50, 0, -40, 50, 80, 40, true);
  const qInv = analyzeMeshQuality(inv);
  assert.equal(qInv.invertedNormals, true);
});

test('repairPackedMesh flips inverted normals, strips degenerate tris, and grounds Y=0', () => {
  const inv = makeBoxPacked(-20, 15, -20, 20, 55, 20, true);
  // Append 1 zero-area degenerate triangle
  const arr = new Float32Array(inv.positions.length + 9);
  arr.set(inv.positions, 0);
  const broken: PackedMesh = {
    positions: arr,
    triangleCount: inv.triangleCount + 1,
    bounds: computePackedBounds(arr, inv.triangleCount + 1),
  };
  const rep = repairPackedMesh(broken);
  assert.equal(rep.removedDegenerate, 1);
  assert.equal(rep.flippedWinding, true);
  assert.equal(rep.mesh.bounds.min.y, 0);
  const qAfter = analyzeMeshQuality(rep.mesh);
  assert.equal(qAfter.invertedNormals, false);
  assert.equal(qAfter.isWatertight, true);
});

test('rotatePackedMesh90 rotates bounding dimensions and re-grounds Y=0', () => {
  const box = makeBoxPacked(-50, 0, -20, 50, 30, 20, false); // 100 x 30 x 40
  const rotZ = rotatePackedMesh90(box, 'Z'); // X/Y swap -> 30 x 100 x 40
  assert.ok(Math.abs(rotZ.bounds.size.x - 30) < 0.01);
  assert.ok(Math.abs(rotZ.bounds.size.y - 100) < 0.01);
  assert.ok(Math.abs(rotZ.bounds.size.z - 40) < 0.01);
  assert.ok(Math.abs(rotZ.bounds.min.y) < 0.01);
});

test('buildUniformSlicePlan merges thin remainder slice when lastSlicePolicy is merge', () => {
  const keepPlan = buildUniformSlicePlan(110, 50, 'keep');
  assert.equal(keepPlan.length, 3);
  assert.equal(keepPlan[2].thickness, 10);

  const mergePlan = buildUniformSlicePlan(110, 50, 'merge');
  assert.equal(mergePlan.length, 2);
  assert.equal(mergePlan[1].thickness, 60);
});

test('extractConnectedComponents separates disconnected shells cleanly', () => {
  const box1 = makeBoxPacked(-100, 0, -20, -60, 40, 20);
  const box2 = makeBoxPacked(60, 0, -20, 100, 40, 20);
  const combined = mergePacked(box1, box2);
  const parts = extractConnectedComponents(combined, 'test');
  assert.equal(parts.length, 2);
  assert.equal(parts[0].mesh.triangleCount, 12);
  assert.equal(parts[1].mesh.triangleCount, 12);
});

test('cutPackedMeshByPlane splits mesh into two capped halves with optional alignment peg', () => {
  const box = makeBoxPacked(-50, 0, -50, 50, 100, 50);
  const res = cutPackedMeshByPlane(
    box,
    {
      axis: 'Y',
      offsetPct: 0.5,
      tiltADeg: 0,
      tiltBDeg: 0,
      addPeg: true,
      pegDiameterMm: 12,
      pegLengthMm: 20,
    },
    'Cube'
  );
  assert.ok(res.cutEdgeCount >= 4);
  assert.ok(res.upper.mesh.triangleCount > 0);
  assert.ok(res.lower.mesh.triangleCount > res.upper.mesh.triangleCount, 'Lower half should include peg geometry');
  assert.ok(Math.abs(res.upper.mesh.bounds.min.y - 50) < 0.5);
  assert.ok(res.lower.mesh.bounds.max.y >= 69, 'Peg should protrude ~20mm above Y=50 cut face');
});

test('analyzeSliceUndercuts flags overhang slice above narrow base', () => {
  // Narrow stem (40x40) supporting wide roof (120x120)
  const stem = makeBoxPacked(-20, 0, -20, 20, 50, 20);
  const roof = makeBoxPacked(-60, 50, -60, 60, 100, 60);
  const mushroom = mergePacked(stem, roof);
  const target = { x: 120, y: 100, z: 120 };
  const plan = buildUniformSlicePlan(100, 50, 'keep');
  const slices = computeSlicesFromPackedMesh(mushroom, target, 'Y', plan, 600, 900, 8, 2);
  const uc = analyzeSliceUndercuts(slices, mushroom, target, 'Y');
  assert.equal(uc[slices[1].id].hasUndercut, true);
  assert.equal(uc[slices[1].id].needsDoubleSided, true);
});

test('exportSliceToBinarySTL, exportPackedMeshToBinarySTL, and CSV/TXT reports emit valid outputs', () => {
  const box = makeBoxPacked(-50, 0, -50, 50, 100, 50);
  const target = { x: 100, y: 100, z: 100 };
  const plan = buildUniformSlicePlan(100, 50, 'keep');
  const slices = computeSlicesFromPackedMesh(box, target, 'Y', plan, 600, 900, 10, 2);
  const stlBuf = exportSliceToBinarySTL(slices[0], {
    modelName: 'Box',
    axis: 'Y',
    groundToZ0: true,
    includeDowels: true,
    dowelDepthMm: 20,
  });
  const dv = new DataView(stlBuf);
  const triCount = dv.getUint32(80, true);
  assert.ok(triCount > 10);
  assert.equal(stlBuf.byteLength, 84 + triCount * 50);
  assert.equal(buildSliceStlFilename('Box', 'Y', slices[0]), 'Box_Y_50mm_slice_01.stl');

  const partBuf = exportPackedMeshToBinarySTL(box, 'BoxPart', true);
  const pdv = new DataView(partBuf);
  assert.equal(pdv.getUint32(80, true), 12);
  assert.equal(partBuf.byteLength, 84 + 12 * 50);

  const nesting = nestSlicesOnSheets(slices, {
    sheetWidth: 600,
    sheetLength: 900,
    marginMm: 10,
    spacingMm: 10,
    autoRotate: true,
    enableTiling: false,
  });
  const machining: MachiningSettings = {
    mode: 'cnc',
    toolDiameterMm: 6,
    stepDownMm: 10,
    feedRateMmMin: 2000,
    plungeRateMmMin: 700,
    spindleRpm: 16000,
    safeZMm: 15,
    tabsEnabled: true,
    tabCount: 4,
    tabWidthMm: 8,
    tabHeightMm: 3,
    dowelsEnabled: true,
    dowelType: 'cylindrical',
    dowelDiameterMm: 10,
    dowelDepthMm: 18,
    dowelEdgeMarginMm: 15,
    dowelToleranceMm: 0.4,
    dowelCount: 2,
    mortiseEnabled: false,
    mortiseWidthMm: 16,
    mortiseLengthMm: 42,
    mortiseDepthMm: 18,
    mortiseToleranceMm: 0.4,
    allowanceMm: 0,
    doubleSidedFrameEnabled: false,
    flipFrameMarginMm: 26,
    engraveLabels: true,
    engraveHiddenGlueFace: false,
    cutInnerFirst: true,
    exportGroundToZ0: true,
    laserPowerPct: 80,
    laserSpeedMmS: 15,
  };

  const csv = generateSummaryCSV('Box', 'Y', slices);
  assert.ok(csv.includes('Order,Type,FileName'));
  assert.ok(csv.includes('Box_Y_50mm_slice_01.stl'));

  const txt = generateSummaryTXT('Box', 'Y', slices, nesting, machining, [], {}, 'ar');
  assert.ok(txt.includes('تقرير تجهيز وتقطيع CNC'));
});
