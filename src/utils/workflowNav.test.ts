import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKFLOW_STAGES,
  getAvailableToolsForContext,
  getNextStage,
  getPrevStage,
  getStageIndex,
  resolveActiveToolForStage,
} from './workflowNav.ts';

test('workflow stages follow exact guided sequence: model -> method -> nesting -> export', () => {
  assert.deepEqual(WORKFLOW_STAGES, ['model', 'method', 'nesting', 'export']);
  assert.equal(getStageIndex('model'), 0);
  assert.equal(getStageIndex('method'), 1);
  assert.equal(getStageIndex('nesting'), 2);
  assert.equal(getStageIndex('export'), 3);

  assert.equal(getPrevStage('model'), null);
  assert.equal(getNextStage('model'), 'method');
  assert.equal(getNextStage('method'), 'nesting');
  assert.equal(getNextStage('nesting'), 'export');
  assert.equal(getNextStage('export'), null);
  assert.equal(getPrevStage('export'), 'nesting');
});

test('icon rail exposes focused tool groups per stage and method', () => {
  assert.deepEqual(getAvailableToolsForContext('model', 'slices'), ['upload', 'prep']);
  assert.deepEqual(getAvailableToolsForContext('method', 'slices'), [
    'slicing',
    'thermal',
    'slices_table',
    'upload',
  ]);
  assert.deepEqual(getAvailableToolsForContext('method', 'parts'), []);
  assert.deepEqual(getAvailableToolsForContext('nesting', 'slices'), []);
  assert.deepEqual(getAvailableToolsForContext('export', 'slices'), []);
});

test('resolveActiveToolForStage switches cleanly when moving between stages', () => {
  assert.equal(resolveActiveToolForStage('model', 'slices', 'thermal'), 'upload');
  assert.equal(resolveActiveToolForStage('model', 'slices', 'prep'), 'prep');
  assert.equal(resolveActiveToolForStage('method', 'slices', 'prep'), 'slicing');
  assert.equal(resolveActiveToolForStage('method', 'slices', 'thermal'), 'thermal');
  assert.equal(resolveActiveToolForStage('method', 'parts', 'slicing'), null);
});
