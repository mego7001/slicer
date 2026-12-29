import test from 'node:test';
import assert from 'node:assert/strict';
import type { ComputedSlice, PackedMesh, SlicePlanItem, Vec3 } from '../types/slicer';
import {
  analyzeSliceUndercuts,
  computeTriangleUndercutMask,
  resolveFlippedSliceIds,
} from './undercutCheck';
import { export3DSlabToBinarySTL } from './slabClipper3D';

/** Creates an inverted frustum/cone tapering DOWNWARD (wider at Y=height, narrower at Y=0)
 * so every side face points outward & downward (-Y) — a classic undercut that carves 100% cleanly
 * when flipped 180° on the CNC router! */
function makeInvertedPyramid(bottomHalf: number, topHalf: number, height: number): PackedMesh {
  const b = bottomHalf;
  const t = topHalf;
  const pts: number[] = [];
  const pushTri = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number) => {
    pts.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  };
  // Bottom (-Y)
  pushTri(-b, 0, -b, b, 0, -b, b, 0, b);
  pushTri(-b, 0, -b, b, 0, b, -b, 0, b);
  // Top (+Y)
  pushTri(-t, height, -t, t, height, t, t, height, -t);
  pushTri(-t, height, -t, -t, height, t, t, height, t);
  // Sides (+Z, -Z, +X, -X)
  pushTri(-b, 0, b, b, 0, b, t, height, t);
  pushTri(-b, 0, b, t, height, t, -t, height, t);
  pushTri(b, 0, -b, -b, 0, -b, -t, height, -t);
  pushTri(b, 0, -b, -t, height, -t, t, height, -t);
  pushTri(b, 0, b, b, 0, -b, t, height, -t);
  pushTri(b, 0, b, t, height, -t, t, height, t);
  pushTri(-b, 0, -b, -b, 0, b, -t, height, t);
  pushTri(-b, 0, -b, -t, height, t, -t, height, -t);

  const positions = new Float32Array(pts);
  const maxHalf = Math.max(b, t);
  return {
    positions,
    triangleCount: positions.length / 9,
    bounds: {
      min: { x: -maxHalf, y: 0, z: -maxHalf },
      max: { x: maxHalf, y: height, z: maxHalf },
      size: { x: maxHalf * 2, y: height, z: maxHalf * 2 },
      center: { x: 0, y: height * 0.5, z: 0 },
    },
  };
}

function makeDummySlices(count: number, thickness: number): ComputedSlice[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `slice-${i}`,
    index: i,
    number: i + 1,
    thickness,
    enabled: true,
    offsetStart: i * thickness,
    offsetCenter: i * thickness + thickness * 0.5,
    offsetEnd: (i + 1) * thickness,
    contours: [
      {
        points: [
          { x: -40, y: -40 },
          { x: 40, y: -40 },
          { x: 40, y: 40 },
          { x: -40, y: 40 },
        ],
        isHole: false,
        area: 6400,
        signedArea: 6400,
        perimeter: 320,
        bbox: { minX: -40, minY: -40, maxX: 40, maxY: 40, width: 80, height: 80 },
        depth: 0,
      },
    ],
    outerArea: 6400,
    holeArea: 0,
    netArea: 6400,
    perimeter: 320,
    bbox: { minX: -40, minY: -40, maxX: 40, maxY: 40, width: 80, height: 80 },
    minRect: { width: 80, length: 80, angleDeg: 0, area: 6400, center: { x: 0, y: 0 } },
    dowels: [],
    fitsSheet: true,
    fitsSheetRotated: true,
    detailScore: 0.5,
    partColor: '#1F7A70',
  }));
}

test('analyzeSliceUndercuts recommends flipping downward-tapering slices for max curve reachability', () => {
  const inverted = makeInvertedPyramid(20, 60, 120);
  const targetSize: Vec3 = { x: 120, y: 120, z: 120 };
  const slices = makeDummySlices(3, 40);

  const report = analyzeSliceUndercuts(slices, inverted, targetSize, 'Y');
  // Middle slice (1) has only downward-sloping walls, zero upward horizontal faces -> strong flip recommendation
  const mid = report['slice-1'];
  assert.ok(mid, 'Middle slice report exists');
  assert.equal(mid.recommendFlip, true);
  assert.ok(mid.flipCurveGainPct >= 20, `Expected strong gain pct, got ${mid.flipCurveGainPct}`);
  assert.ok(mid.downwardCurveRatio > mid.upwardCurveRatio);
});

test('resolveFlippedSliceIds honors autoFlipForCurves and per-slice manual overrides', () => {
  const slices = makeDummySlices(3, 40);
  const undercuts = {
    'slice-0': {
      sliceId: 'slice-0',
      sliceNumber: 1,
      hasUndercut: false,
      needsDoubleSided: false,
      overhangAreaRatio: 0,
      downwardNormalRatio: 0,
      upwardCurveRatio: 0.5,
      downwardCurveRatio: 0.1,
      recommendFlip: false,
      flipCurveGainPct: 0,
    },
    'slice-1': {
      sliceId: 'slice-1',
      sliceNumber: 2,
      hasUndercut: true,
      needsDoubleSided: true,
      overhangAreaRatio: 0.3,
      downwardNormalRatio: 0.8,
      upwardCurveRatio: 0,
      downwardCurveRatio: 0.9,
      recommendFlip: true,
      flipCurveGainPct: 90,
    },
    'slice-2': {
      sliceId: 'slice-2',
      sliceNumber: 3,
      hasUndercut: true,
      needsDoubleSided: false,
      overhangAreaRatio: 0.25,
      downwardNormalRatio: 0.5,
      upwardCurveRatio: 0.1,
      downwardCurveRatio: 0.6,
      recommendFlip: true,
      flipCurveGainPct: 50,
    },
  };
  const plan: SlicePlanItem[] = [
    { id: 'slice-0', index: 0, thickness: 40, enabled: true, flipMode: 'flipped' }, // manual force flip
    { id: 'slice-1', index: 1, thickness: 40, enabled: true, flipMode: 'auto' },
    { id: 'slice-2', index: 2, thickness: 40, enabled: true, flipMode: 'normal' }, // manual force normal
  ];

  const offSet = resolveFlippedSliceIds(slices, plan, undercuts, false);
  assert.equal(offSet.has('slice-0'), true);
  assert.equal(offSet.has('slice-1'), false);
  assert.equal(offSet.has('slice-2'), false);

  const onSet = resolveFlippedSliceIds(slices, plan, undercuts, true);
  assert.equal(onSet.has('slice-0'), true);
  assert.equal(onSet.has('slice-1'), true);
  assert.equal(onSet.has('slice-2'), false);
});

test('computeTriangleUndercutMask clears undercut severity inside flipped bands', () => {
  const inverted = makeInvertedPyramid(20, 60, 120);
  const targetSize: Vec3 = { x: 120, y: 120, z: 120 };
  const normalMask = computeTriangleUndercutMask(inverted, { x: 0, y: 1, z: 0 });
  const flippedMask = computeTriangleUndercutMask(inverted, { x: 0, y: 1, z: 0 }, {
    axis: 'Y',
    targetSize,
    flippedBands: [{ start: 35, end: 85 }],
  });

  // Triangles 4..11 are the 4 sloped outward-downward faces; mid-band faces must drop to 0 when flipped!
  let normalBad = 0;
  let flippedBad = 0;
  for (let i = 4; i < inverted.triangleCount; i++) {
    if (normalMask[i] > 0.05) normalBad++;
    if (flippedMask[i] > 0.05) flippedBad++;
  }
  assert.ok(normalBad >= 4);
  assert.equal(flippedBad, 0, 'Flipped band should make downward side slopes reachable from +Z');
});

test('export3DSlabToBinarySTL with flipForMachine flips slab 180° upside down, grounds Z=0, and keeps W×L intact', () => {
  const inverted = makeInvertedPyramid(20, 60, 120);
  const targetSize: Vec3 = { x: 120, y: 120, z: 120 };
  const slices = makeDummySlices(3, 40);

  const normalStl = export3DSlabToBinarySTL(inverted, targetSize, 'Y', slices, 1, {
    modelName: 'TestFlip',
    groundToZ0: true,
    flipForMachine: false,
  });
  const flippedStl = export3DSlabToBinarySTL(inverted, targetSize, 'Y', slices, 1, {
    modelName: 'TestFlip',
    groundToZ0: true,
    flipForMachine: true,
  });

  const readExtents = (buf: ArrayBuffer) => {
    const dv = new DataView(buf);
    const tris = dv.getUint32(80, true);
    let minZ = Infinity, maxZ = -Infinity;
    let sumXAtTop = 0, topCnt = 0;
    let sumXAtBot = 0, botCnt = 0;
    for (let t = 0; t < tris; t++) {
      const base = 84 + t * 50 + 12;
      for (let v = 0; v < 3; v++) {
        const vx = Math.abs(dv.getFloat32(base + v * 12, true));
        const vz = dv.getFloat32(base + v * 12 + 8, true);
        if (vz < minZ) minZ = vz;
        if (vz > maxZ) maxZ = vz;
        if (vz > 39.5) { sumXAtTop += vx; topCnt++; }
        if (vz < 0.5) { sumXAtBot += vx; botCnt++; }
      }
    }
    return {
      tris,
      minZ,
      maxZ,
      avgTopHalfW: topCnt ? sumXAtTop / topCnt : 0,
      avgBotHalfW: botCnt ? sumXAtBot / botCnt : 0,
    };
  };

  const nExt = readExtents(normalStl);
  const fExt = readExtents(flippedStl);
  assert.ok(nExt.tris >= 12 && fExt.tris >= 12);
  assert.ok(Math.abs(fExt.minZ) < 1e-3, 'Flipped slab must stay grounded at Z=0');
  assert.ok(Math.abs(fExt.maxZ - 40) < 1e-3, 'Flipped slab height must equal 40mm');

  // In normal orientation, inverted pyramid is WIDER at top Z=40 than bottom Z=0.
  assert.ok(nExt.avgTopHalfW > nExt.avgBotHalfW);
  // In flipped 180° CNC orientation, the wider face sits flat at Z=0 and narrower face is at Z=40!
  assert.ok(fExt.avgBotHalfW > fExt.avgTopHalfW, '180° flip puts wider base at Z=0 so top tapers cleanly!');
});
