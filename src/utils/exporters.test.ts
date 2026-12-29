import test from 'node:test';
import assert from 'node:assert/strict';
import type { ComputedSlice, MachiningSettings, Triangle } from '../types/slicer';
import { buildUniformSlicePlan, computeSlicesFromPlan } from './slicingEngine';
import { nestSlicesOnSheets } from './nestingEngine';
import { generateDXF, generateGCode, generateSVG } from './exporters';

function makeBox(x1: number, y1: number, z1: number): Triangle[] {
  const v = [
    { x: 0, y: 0, z: 0 }, { x: x1, y: 0, z: 0 }, { x: x1, y: y1, z: 0 }, { x: 0, y: y1, z: 0 },
    { x: 0, y: 0, z: z1 }, { x: x1, y: 0, z: z1 }, { x: x1, y: y1, z: z1 }, { x: 0, y: y1, z: z1 },
  ];
  const f = [
    [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7],
    [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6],
    [0, 4, 7], [0, 7, 3], [1, 2, 6], [1, 6, 5],
  ];
  return f.map(([i, j, k]) => ({ a: v[i], b: v[j], c: v[k] }));
}

const defaultMachining: MachiningSettings = {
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

function sampleSlices(w = 200, h = 100, d = 150, thick = 25): ComputedSlice[] {
  const mesh = makeBox(w, h, d);
  const plan = buildUniformSlicePlan(h, thick);
  return computeSlicesFromPlan(mesh, 'Y', plan, 600, 900, 10, 2);
}

test('nestSlicesOnSheets packs multiple slices without exceeding sheet dimensions', () => {
  const slices = sampleSlices(200, 100, 150, 25);
  const res = nestSlicesOnSheets(slices, {
    sheetWidth: 600,
    sheetLength: 900,
    marginMm: 10,
    spacingMm: 10,
    autoRotate: true,
    enableTiling: false,
  });
  assert.equal(res.totalSheets, 1);
  assert.equal(res.oversizedCount, 0);
  assert.ok(res.maxUsedSheetWidth <= 600);
  assert.ok(res.maxUsedSheetLength <= 900);
  assert.ok(res.utilizationPct > 10);
});

test('nestSlicesOnSheets tiles oversized slices when enableTiling is enabled', () => {
  const slices = sampleSlices(800, 50, 500, 25);
  const res = nestSlicesOnSheets(slices, {
    sheetWidth: 500,
    sheetLength: 600,
    marginMm: 10,
    spacingMm: 10,
    autoRotate: true,
    enableTiling: true,
  });
  assert.ok(res.tiledCount > 0, 'Expected oversized slice to be tiled');
  assert.equal(res.oversizedCount, 0, 'All tiled sub-pieces should fit sheet');
});

test('generateDXF emits valid AC1009 structure with layers and EOF', () => {
  const slices = sampleSlices();
  const res = nestSlicesOnSheets(slices, {
    sheetWidth: 600,
    sheetLength: 900,
    marginMm: 10,
    spacingMm: 10,
    autoRotate: true,
    enableTiling: false,
  });
  const dxf = generateDXF(res.sheets[0], defaultMachining);
  assert.ok(dxf.includes('AC1009'));
  assert.ok(dxf.includes('CUT_OUTER'));
  assert.ok(dxf.includes('DOWEL_HOLES'));
  assert.ok(dxf.includes('ENGRAVE_LABELS'));
  assert.ok(dxf.includes('POLYLINE'));
  assert.ok(dxf.trim().endsWith('EOF'));
});

test('generateSVG emits exact physical mm dimensions and color-coded layers', () => {
  const slices = sampleSlices();
  const res = nestSlicesOnSheets(slices, {
    sheetWidth: 600,
    sheetLength: 900,
    marginMm: 10,
    spacingMm: 10,
    autoRotate: true,
    enableTiling: false,
  });
  const svg = generateSVG(res.sheets[0], { ...defaultMachining, mode: 'laser' });
  assert.ok(svg.includes('width="600.0mm"'));
  assert.ok(svg.includes('height="900.0mm"'));
  assert.ok(svg.includes('id="CUT_OUTER"'));
  assert.ok(svg.includes('id="DOWEL_HOLES"'));
});

test('generateGCode emits CNC multi-pass toolpaths and laser G-Code properly', () => {
  const slices = sampleSlices();
  const res = nestSlicesOnSheets(slices, {
    sheetWidth: 600,
    sheetLength: 900,
    marginMm: 10,
    spacingMm: 10,
    autoRotate: true,
    enableTiling: false,
  });
  const cnc = generateGCode(res.sheets[0], defaultMachining);
  assert.ok(cnc.includes('G21'));
  assert.ok(cnc.includes('M3 S16000'));
  assert.ok(cnc.includes('Pass 3/3'));
  assert.ok(cnc.includes('M30'));

  const laser = generateGCode(res.sheets[0], { ...defaultMachining, mode: 'laser' });
  assert.ok(laser.includes('Laser Cutter'));
  assert.ok(laser.includes('M3 S800'));
  assert.ok(laser.includes('M5'));
});
