import test from 'node:test';
import assert from 'node:assert/strict';
import { FILTER_OPS, rowFilterCheck, applyRowFilter, splitExportNotes } from '../../core/rowfilter.js';

const H = ['Team', 'SAFE', 'Deleted'];

test('rowfilter: and of conditions', () => {
  const rows = [['Social', 'SM-1-a', 'FALSE'], ['Social', 'UX-2', 'FALSE'], ['Other', 'SM-3-b', 'FALSE'], ['Social', 'SM-4-c', 'TRUE']];
  const f = [{ column: 'Team', op: 'equals', value: 'social' }, { column: 'SAFE', op: 'prefix', value: 'SM-' }, { column: 'Deleted', op: 'is-false' }];
  const r = applyRowFilter(f, H, rows);
  assert.deepEqual(r.kept, [rows[0]]);
  assert.equal(r.dropped, 3);
  assert.deepEqual(r.missing, []);
  assert.ok(FILTER_OPS.includes('is-true'));
});

test('rowfilter: localised booleans', () => {
  const rows = ['FALSCH', 'nein', '0', '', 'WAHR', 'ja', '1', 'x'].map(v => ['T', 'S', v]);
  const f = op => [{ column: 'Deleted', op }];
  assert.deepEqual(applyRowFilter(f('is-false'), H, rows).kept.map(r => r[2]), ['FALSCH', 'nein', '0', '']);
  assert.deepEqual(applyRowFilter(f('is-true'), H, rows).kept.map(r => r[2]), ['WAHR', 'ja', '1', 'x']);
});

test('rowfilter: contains and not', () => {
  const rows = [['SM_X_PWADM', 'Active'], ['SM_X_READ', 'obsolete']];
  const h = ['AccessRightName', 'Status'];
  assert.deepEqual(applyRowFilter([{ column: 'AccessRightName', op: 'contains', value: 'pwadm' }], h, rows).kept, [rows[0]]);
  assert.deepEqual(applyRowFilter([{ column: 'Status', op: 'not', value: 'Obsolete' }], h, rows).kept, [rows[0]]);
});

test('rowfilter: a missing filter column blocks', () => {
  const f = [{ column: 'Team', op: 'equals', value: 'x' }];
  assert.deepEqual(rowFilterCheck(f, ['SAFE']), { ok: false, missing: ['Team'] });
  const r = applyRowFilter(f, ['SAFE'], [['a']]);
  assert.deepEqual(r.missing, ['Team']);
  assert.deepEqual(r.kept, []);
  assert.deepEqual(rowFilterCheck(f, [' Team ']), { ok: true, missing: [] });
});

test('rowfilter: no filter keeps all', () => {
  const rows = [['a'], ['b']];
  assert.equal(applyRowFilter(undefined, ['x'], rows).kept.length, rows.length);
  assert.equal(applyRowFilter([], ['x'], rows).dropped, 0);
});

test('rowfilter: a blank filter column blocks, never lets all rows through', () => {
  const f = [{ column: '', op: 'equals', value: 'Social' }];
  assert.deepEqual(rowFilterCheck(f, ['Team']), { ok: false, missing: [''] });
  const r = applyRowFilter(f, ['Team'], [['Social'], ['Other']]);
  assert.deepEqual(r.kept, []);
  assert.deepEqual(r.missing, ['']);
});

// F1: "starts with" or "contains" an empty value matches every row: the condition counts as incomplete and blocks
test('rowfilter: a prefix or contains condition without a value blocks', () => {
  for (const op of ['prefix', 'contains']) {
    for (const value of ['', '  ', undefined]) {
      const f = [{ column: 'Team', op, value }];
      assert.deepEqual(rowFilterCheck(f, ['Team']), { ok: false, missing: [], noValue: 1 }, op + ' ' + JSON.stringify(value));
      const r = applyRowFilter(f, ['Team'], [['Social'], ['Other']]);
      assert.deepEqual(r.kept, [], op);
      assert.equal(r.dropped, 2);
      assert.equal(r.noValue, 1);
    }
  }
  // equals / not with an empty value stay as they are: they select empty or non-empty cells
  assert.deepEqual(rowFilterCheck([{ column: 'Team', op: 'equals', value: '' }], ['Team']), { ok: true, missing: [] });
  assert.deepEqual(rowFilterCheck([{ column: 'Team', op: 'prefix', value: 'SM-' }], ['Team']), { ok: true, missing: [] });
});

test('export notes: the Power BI footer is not a data row', () => {
  const head = ['IdentityID', 'AccessRightName', 'Status'], a = ['P1', '00345678_PWADM', 'Active'];
  const note = "Applied filters:\nIsRowLatest is 1\nAccessRightName contains '_PWADM'";
  const r = splitExportNotes([head, a, [note]]);
  assert.deepEqual(r, { rows: [head, a], filters: note, omitted: '' });
  assert.deepEqual(splitExportNotes([head, a, ['Angewendete Filter: x', '', '']]).rows, [head, a]);
});

test('export notes: left-out rows are reported, above or below the data', () => {
  const head = ['A', 'B'], a = ['1', '2'], cap = 'Exported data exceeded the allowed volume. Some data may have been omitted.';
  assert.equal(splitExportNotes([head, a, ['Das Limit wurde überschritten.']]).rows.length, 2);
  for (const rows of [[[cap], head, a], [head, a, [cap]]]) assert.deepEqual(splitExportNotes(rows), { rows: [head, a], filters: '', omitted: cap });
});

test('export notes: real rows stay', () => {
  const rows = [['A', 'B'], ['only one cell', ''], ['Applied filters', 'with a value'], ['x', 'omitted']];
  assert.deepEqual(splitExportNotes(rows).rows, rows);
  const one = [['Note'], ['Applied filters: none']];
  assert.deepEqual(splitExportNotes(one).rows, one);
});
