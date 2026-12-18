// The Office Script power-automate/office-scripts/read-export.ts outside Excel: types stripped, workbook replaced.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const source = readFileSync(new URL('../../power-automate/office-scripts/read-export.ts', import.meta.url), 'utf8');
const main = new Function(stripTypeScriptTypes(source) + '\nreturn main;')();
const run = (values, ...args) => main({ getWorksheets: () => [{ getUsedRange: () => (values ? { getValues: () => values } : undefined) }] }, ...args);
const today = Math.floor(Date.now() / 86400000) + 25569;
const FOOT = "Applied filters:\nIsRowLatest is 1\nAccessRightName contains '_PWADM'";

test('entitlements: active, valid, with e-mail; the footer is a note, not a row', () => {
  const head = ['Identity GPN', 'Email Address', 'AccessRightName', 'Status', 'VALIDTO', 'UpdateDate'];
  const r = run([head,
    ['P1', 'a@example.org', '00345678_PWADM', 'Active', today + 100],
    ['P2', 'b@example.org', '00345678_PWADM', 'Active', 2958465],
    ['P3', 'c@example.org', 'COMMUNITY_ONE_PWADM', 'Active', today],
    ['P4', 'd@example.org', 'COMMUNITY_ONE_PWADM', 'Obsolete', today + 100],
    ['P5', 'e@example.org', 'COMMUNITY_TWO_PWADM', 'Active', today - 1],
    ['P6', '', 'COMMUNITY_TWO_PWADM', 'Active', today + 5],
    ['P7', 'g@example.org', 'COMMUNITY_TWO_READ', 'Active', today + 5],
    ['', '', '', '', ''], [FOOT, '', '', '', '']]);
  assert.deepEqual([r.ok, r.kind, r.rows, r.kept], [true, 'Entitlements', 7, 3]);
  assert.ok(r.lines.includes('Different entitlements with at least one recipient: 2'));
  assert.ok(r.lines.includes('Active but outside their validity: 1') && r.lines.includes('Active but without an e-mail address: 1'));
  assert.ok(r.lines.some(l => l.startsWith('Note in the file: Applied filters: | IsRowLatest is 1')));
  assert.ok(!JSON.stringify(r).includes('@'), 'counts only, no addresses');
});

test('cyberark: team and not deleted; due dates against today', () => {
  const head = ['SAFE', 'Team', 'Deleted', 'RotationTargetDate', 'USERNAME'];
  const r = run([head,
    ['SM-00345678-OZM', 'Social Media', false, today + 30], ['SM-00345678-OZM', 'Social Media', false, today],
    ['SM-A-B-OZM', 'Social Media', 'False', today - 1], ['SM-COMMUNITY_ONE-OZM', 'social media', false, today + 31],
    ['SM-X-OZM', 'Social Media', true, today - 5], ['UX-1', 'Other', false, today - 5], ['SM-Y-OZM', 'Social Media', false, 'soon'], ['Total', '', '', '']]);
  assert.deepEqual([r.ok, r.kind, r.rows, r.kept], [true, 'CyberArk', 7, 5]);
  for (const l of ['Due within 30 days: 2', 'Overdue: 1', 'Without a readable due date: 1', 'Different safes: 4 (1 with a number, the rest with a name)']) assert.ok(r.lines.includes(l), l + ' in ' + r.lines.join('; '));
});

test('incomplete, unknown and empty files are not ok', () => {
  const cut = run([['SAFE', 'Team', 'Deleted', 'RotationTargetDate', 'USERNAME'], ['SM-1-a', 'Social Media', false, today, 'u'], ['Some data may have been omitted.', '', '', '']]);
  assert.equal(cut.ok, false);
  assert.ok(cut.lines.some(l => l.startsWith('INCOMPLETE')));
  for (const v of [null, [], [['A', 'B'], ['1', '2']]]) assert.deepEqual([run(v).ok, run(v).kind], [false, 'unknown']);
  assert.equal(run([['SAFE', 'RotationTargetDate'], ['SM-1-a', 1]]).lines.at(-1), 'Missing column: Team, Deleted, USERNAME');
  assert.equal(run([['SAFE', 'RotationTargetDate'], ['SM-1-a', 1]], 'extract').data, '');
});

test('rules learned in the real environment: no try...catch, workbook only in main', () => {
  const code = source.replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!/\btry\b|\bcatch\b/.test(code));
  assert.equal((code.match(/getWorksheets|getUsedRange|getValues/g) || []).length, 3);
  assert.ok(/getValues\(\)[^]*?\n}/.exec(code.slice(code.indexOf('function main'))), 'reads inside main');
});
