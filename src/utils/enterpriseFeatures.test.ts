import test from 'node:test';
import assert from 'node:assert/strict';
import type { Contour2D, MachiningSettings, PackedMesh } from '../types/slicer';
import { computePackedBounds } from './stlStreamParser';
import { autoAlignToBed, repairPackedMesh } from './meshQuality';
import {
  applyMachiningAllowance,
  checkToolRadiusAccessibility,
  computeDoubleSidedFlipFrame,
  computeMortiseAndTenonJoints,
  computeSmartHollowing,
  offsetPolygon2D,
} from './sliceFeatures';
import { computeTriangleUndercutMask, findOptimalOrientation } from './undercutCheck';
import { cutPackedMeshByPlane } from './segmenter';
import { buildUniformSlicePlan, computeSlicesFromPackedMesh, computeBBox2D, polygonPerimeter, signedPolygonArea } from './slicingEngine';
import { nestSlicesOnSheets } from './nestingEngine';
import { generateDXF, generateGCode, generatePdfReportHTML, generateSVG } from './exporters';

function makeBoxPacked(
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number
): PackedMesh {
  const v = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  const faces = [
    [0, 2, 1], [0, 3, 2],
    [4, 5, 6], [4, 6, 7],
    [0, 1, 5], [0, 5, 4],
    [2, 3, 7], [2, 7, 6],
    [0, 4, 7], [0, 7, 3],
    [1, 2, 6], [1, 6, 5],
  ];
  const arr = new Float32Array(faces.length * 9);
  let off = 0;
  for (const [ia, ib, ic] of faces) {
    for (const idx of [ia, ib, ic]) {
      arr[off++] = v[idx][0];
      arr[off++] = v[idx][1];
      arr[off++] = v[idx][2];
    }
  }
  return {
    positions: arr,
    triangleCount: faces.length,
    bounds: computePackedBounds(arr, faces.length),
  };
}

function makeContour(points: Array<{ x: number; y: number }>, isHole = false): Contour2D {
  const sArea = signedPolygonArea(points);
  return {
    points,
    isHole,
    signedArea: sArea,
    area: Math.abs(sArea),
    perimeter: polygonPerimeter(points),
    bbox: computeBBox2D(points),
    depth: isHole ? 1 : 0,
  };
}

const fullMachining: MachiningSettings = {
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
  dowelType: 'conical',
  dowelDiameterMm: 10,
  dowelDepthMm: 18,
  dowelEdgeMarginMm: 15,
  dowelToleranceMm: 0.5,
  dowelCount: 2,
  mortiseEnabled: true,
  mortiseWidthMm: 16,
  mortiseLengthMm: 40,
  mortiseDepthMm: 18,
  mortiseToleranceMm: 0.5,
  allowanceMm: 2,
  doubleSidedFrameEnabled: true,
  flipFrameMarginMm: 26,
  engraveLabels: true,
  engraveHiddenGlueFace: true,
  cutInnerFirst: true,
  exportGroundToZ0: true,
  laserPowerPct: 80,
  laserSpeedMmS: 15,
};

test('repairPackedMesh removes duplicate triangles and fills open hole', () => {
  const box = makeBoxPacked(-40, 0, -40, 40, 80, 40);
  // Drop last triangle to create open hole AND duplicate first triangle
  const kept = box.triangleCount - 1;
  const arr = new Float32Array((kept + 1) * 9);
  arr.set(box.positions.subarray(0, kept * 9), 0);
  arr.set(box.positions.subarray(0, 9), kept * 9);
  const broken: PackedMesh = {
    positions: arr,
    triangleCount: kept + 1,
    bounds: computePackedBounds(arr, kept + 1),
  };
  const rep = repairPackedMesh(broken);
  assert.equal(rep.removedDuplicates, 1);
  assert.ok(rep.holesFilled >= 1);
});

test('autoAlignToBed aligns largest flat face downward and grounds min.y to 0', () => {
  // Tall skinny box whose largest face is along X (200x120) so it should lay flat
  const tall = makeBoxPacked(-15, 20, -60, 15, 220, 60); // 30 x 200 x 120
  const aligned = autoAlignToBed(tall);
  assert.ok(Math.abs(aligned.mesh.bounds.min.y) < 0.05);
  assert.ok(aligned.mesh.bounds.size.y < tall.bounds.size.y, 'Should rotate tall box flat onto its largest face');
});

test('offsetPolygon2D and applyMachiningAllowance expand outers and shrink inner holes', () => {
  const outer = makeContour([
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ], false);
  const hole = makeContour([
    { x: 30, y: 30 },
    { x: 30, y: 70 },
    { x: 70, y: 70 },
    { x: 70, y: 30 },
  ], true);
  const shiftedOuter = offsetPolygon2D(outer.points, 2);
  assert.ok(Math.abs(signedPolygonArea(shiftedOuter)) > outer.area);

  const res = applyMachiningAllowance([outer, hole], 2);
  assert.ok(res[0].area > outer.area, 'Outer contour should expand by sanding allowance');
  assert.ok(res[1].area < hole.area, 'Inner hole should contract inward for sanding allowance');
});

test('computeMortiseAndTenonJoints places keyed joints with tolerance inside solid contour', () => {
  const outer = makeContour([
    { x: 0, y: 0 },
    { x: 300, y: 0 },
    { x: 300, y: 200 },
    { x: 0, y: 200 },
  ], false);
  const joints = computeMortiseAndTenonJoints([outer], outer.bbox, fullMachining);
  assert.ok(joints.length >= 1);
  assert.equal(joints[0].width, fullMachining.mortiseWidthMm + fullMachining.mortiseToleranceMm);
  assert.equal(joints[0].length, fullMachining.mortiseLengthMm + fullMachining.mortiseToleranceMm);
});

test('computeSmartHollowing generates internal rib-supported cavity bays with positive material savings', () => {
  const outer = makeContour([
    { x: 0, y: 0 },
    { x: 400, y: 0 },
    { x: 400, y: 300 },
    { x: 0, y: 300 },
  ], false);
  const res = computeSmartHollowing([outer], {
    enabled: true,
    wallThicknessMm: 25,
    ribSpacingMm: 140,
    ribThicknessMm: 16,
  });
  assert.ok(res.cavities.length >= 2, 'Expected multiple rib-separated cavity bays');
  assert.ok(res.savingsPct > 15 && res.savingsPct < 80, `Unexpected savingsPct: ${res.savingsPct}`);
});

test('checkToolRadiusAccessibility detects sharp concave corners for round CNC bits', () => {
  // L-shaped CCW polygon with a tight concave corner near (40,40)
  const lShape = makeContour([
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 40 },
    { x: 40, y: 40 },
    { x: 40, y: 50 },
    { x: 0, y: 50 },
  ], false);
  const warnings = checkToolRadiusAccessibility([lShape], 12);
  assert.ok(warnings.length >= 1, 'Should warn on sharp concave corner with short adjacent leg');
});

test('computeDoubleSidedFlipFrame builds 4 symmetric 180-degree alignment dowels', () => {
  const frame = computeDoubleSidedFlipFrame(
    { minX: 0, minY: 0, maxX: 200, maxY: 120, width: 200, height: 120 },
    26,
    10
  );
  assert.equal(frame.flipDowels.length, 4);
  assert.equal(frame.outerRect.width, 252);
  assert.equal(frame.outerRect.height, 172);
});

test('computeTriangleUndercutMask and findOptimalOrientation detect overhangs accurately', () => {
  const box = makeBoxPacked(-50, 0, -50, 50, 100, 50);
  const mask = computeTriangleUndercutMask(box, { x: 0, y: 1, z: 0 });
  assert.equal(mask.length, box.triangleCount);
  const downwardCount = Array.from(mask).filter((v) => v > 0.5).length;
  assert.equal(downwardCount, 2, 'Bottom face of box (2 triangles) faces downward (-Y)');

  const rec = findOptimalOrientation(box, 'Y');
  assert.equal(typeof rec.beforeUndercutPct, 'number');
  assert.equal(typeof rec.afterUndercutPct, 'number');
});

test('cutPackedMeshByPlane supports spline wave cutMode and square alignment keys', () => {
  const box = makeBoxPacked(-50, 0, -50, 50, 100, 50);
  const res = cutPackedMeshByPlane(
    box,
    {
      axis: 'Y',
      offsetPct: 0.5,
      tiltADeg: 0,
      tiltBDeg: 0,
      cutMode: 'spline',
      splineAmpMm: 8,
      splineFreq: 2,
      keyType: 'square',
      keyToleranceMm: 0.5,
      addPeg: true,
      pegDiameterMm: 14,
      pegLengthMm: 22,
    },
    'WaveCube'
  );
  assert.ok(res.cutEdgeCount >= 4);
  assert.ok(res.lower.mesh.triangleCount > res.upper.mesh.triangleCount);
});

test('DXF, SVG, G-Code emit enterprise layers and generatePdfReportHTML embeds snapshot image', () => {
  const box = makeBoxPacked(-150, 0, -100, 150, 80, 100);
  const target = { x: 300, y: 80, z: 200 };
  const plan = buildUniformSlicePlan(80, 40, 'keep', 10);
  const slices = computeSlicesFromPackedMesh(box, target, 'Y', plan, 800, 1000, 10, 2, 15, {
    machining: fullMachining,
    hollowing: { enabled: true, wallThicknessMm: 25, ribSpacingMm: 130, ribThicknessMm: 16 },
  });
  assert.ok((slices[0].cavityContours?.length ?? 0) >= 1, 'Slices should carry hollowing cavities');

  const nesting = nestSlicesOnSheets(slices, {
    sheetWidth: 800,
    sheetLength: 1000,
    marginMm: 10,
    spacingMm: 10,
    autoRotate: true,
    enableTiling: false,
  });

  const dxf = generateDXF(nesting.sheets[0], fullMachining);
  assert.ok(dxf.includes('MORTISE_JOINTS'));
  assert.ok(dxf.includes('HOLLOW_CAVITY'));
  assert.ok(dxf.includes('FLIP_FRAME'));
  assert.ok(dxf.includes('PART_ID_GLUEFACE'));

  const svg = generateSVG(nesting.sheets[0], fullMachining);
  assert.ok(svg.includes('MORTISE_JOINTS'));
  assert.ok(svg.includes('HOLLOW_CAVITY'));
  assert.ok(svg.includes('FLIP_FRAME'));
  assert.ok(svg.includes('PART_ID_GLUEFACE'));

  const gcode = generateGCode(nesting.sheets[0], fullMachining);
  assert.ok(gcode.includes('MORTISE_JOINTS'));
  assert.ok(gcode.includes('HOLLOW_CAVITY'));
  assert.ok(gcode.includes('FLIP_FRAME'));
  assert.ok(gcode.includes('PART_ID_GLUEFACE'));

  const pdfHtml = generatePdfReportHTML('RamadanTrain', nesting, fullMachining, 'ar', {
    explodedImageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    slices,
  });
  assert.ok(pdfHtml.includes('data:image/png;base64,iVBORw0KGgo='));
  assert.ok(pdfHtml.includes('window.print()'));
  assert.ok(pdfHtml.includes('RamadanTrain'));
});
