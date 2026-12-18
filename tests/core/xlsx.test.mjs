// The Excel writer of the exports: a valid stored zip with one sheet, a bold header, numbers and dates as such.
import test from 'node:test';
import assert from 'node:assert/strict';
import { toXLSX } from '../../core/xlsx.js';

const text = bytes => new TextDecoder().decode(bytes);

test('xlsx: a zip with the workbook parts and the cells', () => {
  const out = toXLSX([['Account', 'Due', 'Days left'], ['Brand, <b> & "x"', '2027-01-10', 20], ['Ümlaut', '', -3]], 'Audit report');
  assert.deepEqual([...out.slice(0, 4)], [0x50, 0x4B, 0x03, 0x04]);
  const all = text(out);
  for (const part of ['[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/styles.xml']) assert.ok(all.includes(part), part);
  assert.ok(all.includes('<sheet name="Audit report"'));
  assert.ok(all.includes('<c r="A1" t="inlineStr" s="2"><is><t xml:space="preserve">Account</t>'), 'bold header');
  assert.ok(all.includes('Brand, &lt;b&gt; &amp; &quot;x&quot;'), 'escaped text');
  assert.ok(all.includes('<c r="B2" s="1"><v>46397</v></c>'), 'a date is an Excel date');
  assert.ok(all.includes('<c r="C3"><v>-3</v></c>'), 'a number is a number');
  assert.ok(all.includes('Ümlaut'));
  assert.ok(all.includes('<autoFilter ref="A1:C3"/>') && all.includes('state="frozen"'));
});

test('xlsx: an empty export and odd sheet names do not break the file', () => {
  const out = text(toXLSX([], 'a/b:c*?[d]'));
  assert.ok(out.includes('<sheet name="a b c   d "') && !out.includes('<autoFilter'));
});
