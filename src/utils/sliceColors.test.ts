import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SLICE_PALETTE,
  contourPointToWorld3D,
  darkenHex,
  formatCutLineLabel,
  getSliceColorHex,
  getSliceEdgeHex,
  getVisibleCutLabelIndices,
} from './sliceColors';

test('slice palette colors are valid hex and distinct between neighbors', () => {
  assert.ok(SLICE_PALETTE.length >= 10);
  for (let i = 0; i < SLICE_PALETTE.length * 2; i++) {
    const cur = getSliceColorHex(i);
    const next = getSliceColorHex(i + 1);
    assert.match(cur, /^#[0-9a-fA-F]{6}$/);
    assert.notEqual(cur, next, `Adjacent slices ${i} and ${i + 1} must have distinct colors`);
    const edge = getSliceEdgeHex(i);
    assert.match(edge, /^#[0-9a-fA-F]{6}$/);
    assert.notEqual(edge, cur);
  }
  assert.equal(getSliceColorHex(-1), SLICE_PALETTE[SLICE_PALETTE.length - 1]);
});

test('darkenHex reduces luminance consistently', () => {
  assert.equal(darkenHex('#FFFFFF', 0.5), '#808080');
  assert.equal(darkenHex('#000000', 0.5), '#000000');
});

test('getVisibleCutLabelIndices shows all small counts and caps large counts while keeping first, last, and selected', () => {
  const small = getVisibleCutLabelIndices(8, null, 18);
  assert.equal(small.size, 8);
  for (let i = 0; i < 8; i++) assert.ok(small.has(i));

  const large = getVisibleCutLabelIndices(59, 27, 16);
  assert.ok(large.has(0));
  assert.ok(large.has(58));
  assert.ok(large.has(27));
  assert.ok(large.size <= 17); // 16 spaced + potentially 1 selected
  assert.ok(large.size >= 10);

  const empty = getVisibleCutLabelIndices(0, null);
  assert.equal(empty.size, 0);
});

test('formatCutLineLabel formats compact and localized full labels', () => {
  assert.equal(formatCutLineLabel(3, 12, 'ar', true), '#3');
  assert.equal(formatCutLineLabel(3, 12, 'en', true), '#3');
  assert.equal(formatCutLineLabel(4, 12.5, 'ar', false), '#4 · 12.5مم');
  assert.equal(formatCutLineLabel(4, 12.5, 'en', false), '#4 · 12.5mm');
});

test('contourPointToWorld3D matches slicingEngine axis projection', () => {
  assert.deepEqual(contourPointToWorld3D(10, 20, 30, 'Y'), { x: 10, y: 30, z: 20 });
  assert.deepEqual(contourPointToWorld3D(10, 20, 30, 'X'), { x: 30, y: 20, z: 10 });
  assert.deepEqual(contourPointToWorld3D(10, 20, 30, 'Z'), { x: 10, y: 20, z: 30 });
});
