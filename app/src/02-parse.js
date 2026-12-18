/* =========================================================================
   File parsing (CSV / TSV / XLSX / JSON) — runs only in this browser
   ========================================================================= */
function decodeText(buf) {
  const b = new Uint8Array(buf);
  if (b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) return new TextDecoder('utf-8').decode(b.subarray(3));
  if (b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder('utf-16be').decode(b.subarray(2));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}
function detectDelimiter(text) {
  // Score each candidate by how many of the first lines share the same field count; a title line above the header no longer misleads it.
  const lines = text.split(/\r?\n/).filter(l => l.trim()).slice(0, 25);
  let best = ',', bestScore = -1;
  for (const d of [',', ';', '\t', '|']) {
    const freq = {};
    for (const l of lines) {
      let n = 0, q = false;
      for (const ch of l) { if (ch === '"') q = !q; else if (ch === d && !q) n++; }
      if (n > 0) freq[n] = (freq[n] || 0) + 1;
    }
    const top = Object.entries(freq).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
    if (!top) continue;
    const score = top[1] * 1000 + Number(top[0]);
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}
function parseCSV(text, d) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === d) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some(x => x !== '')) rows.push(row); row = []; }
    else f += c;
  }
  row.push(f); if (row.some(x => x !== '')) rows.push(row);
  return rows;
}
async function readXlsx(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not a valid XLSX file');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const entries = {};
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    entries[new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl))] = { method: dv.getUint16(p + 10, true), csize: dv.getUint32(p + 20, true), off: dv.getUint32(p + 42, true) };
    p += 46 + nl + el + cl;
  }
  const read = async name => {
    const e = entries[name]; if (!e) return null;
    const start = e.off + 30 + dv.getUint16(e.off + 26, true) + dv.getUint16(e.off + 28, true);
    const data = u8.subarray(start, start + e.csize);
    if (e.method === 0) return new TextDecoder().decode(data);
    if (e.method !== 8) throw new Error('Unsupported XLSX compression');
    return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  };
  const xml = t => new DOMParser().parseFromString(t, 'application/xml');
  const wb = xml(await read('xl/workbook.xml'));
  const rels = xml(await read('xl/_rels/workbook.xml.rels'));
  const relMap = {};
  for (const r of rels.getElementsByTagName('Relationship')) relMap[r.getAttribute('Id')] = r.getAttribute('Target');
  const ssText = await read('xl/sharedStrings.xml');
  const shared = ssText ? [...xml(ssText).getElementsByTagName('si')].map(si => [...si.getElementsByTagName('t')].map(t => t.textContent).join('')) : [];
  const colIdx = ref => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  const sheets = [];
  for (const s of wb.getElementsByTagName('sheet')) {
    const rid = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    const target = (relMap[rid] || '').replace(/^\/?xl\//, '').replace(/^\//, '');
    const sx = await read('xl/' + target);
    const rows = [];
    if (sx) for (const r of xml(sx).getElementsByTagName('row')) {
      const row = [];
      for (const c of r.getElementsByTagName('c')) {
        const t = c.getAttribute('t'), v = c.getElementsByTagName('v')[0];
        let val = '';
        if (t === 's') val = shared[+(v && v.textContent)] || '';
        else if (t === 'inlineStr') val = [...c.getElementsByTagName('t')].map(x => x.textContent).join('');
        else val = v ? v.textContent : '';
        row[colIdx(c.getAttribute('r') || 'A')] = val;
      }
      if (row.some(x => x !== undefined && x !== '')) rows.push(Array.from(row, x => x === undefined ? '' : x));
    }
    sheets.push({ name: s.getAttribute('name'), rows });
  }
  return sheets;
}
// notes of the reporting tool are not data rows (core/rowfilter.js); the import wizard shows them
const withoutNotes = s => { const n = splitExportNotes(s.rows); return { name: s.name, rows: n.rows, filters: n.filters, omitted: n.omitted }; };
async function parseFile(file) {
  const buf = await file.arrayBuffer();
  const h = new Uint8Array(buf.slice(0, 4));
  if (h[0] === 0x50 && h[1] === 0x4B) {
    if (typeof DecompressionStream !== 'function') throw new Error('This browser cannot read XLSX. Export as CSV instead.');
    return { format: 'XLSX', sheets: (await readXlsx(buf)).map(withoutNotes) };
  }
  if (h[0] === 0xD0 && h[1] === 0xCF) throw new Error('Old .xls format. Please export as .xlsx or .csv.');
  if (h[0] === 0x25 && h[1] === 0x50) throw new Error('This is a PDF. A CSV, XLSX or JSON export is needed.');
  const text = decodeText(buf), t = text.trim();
  if (/\.json$/i.test(file.name) || t.startsWith('[') || t.startsWith('{')) {
    let j = JSON.parse(t);
    if (!Array.isArray(j)) { const k = Object.keys(j).find(k => Array.isArray(j[k])); if (!k) throw new Error('JSON contains no list of records.'); j = j[k]; }
    const keys = [...new Set(j.flatMap(o => o && typeof o === 'object' ? Object.keys(o) : []))];
    return { format: 'JSON', sheets: [{ name: 'records', rows: [keys, ...j.map(o => keys.map(k => o && o[k] != null ? (typeof o[k] === 'object' ? JSON.stringify(o[k]) : String(o[k])) : ''))] }] };
  }
  return { format: 'CSV', sheets: [withoutNotes({ name: 'data', rows: parseCSV(text, detectDelimiter(text)) })] };
}
function guessHeaderRow(rows) {
  const top = rows.slice(0, 15);
  const max = Math.max(...top.map(r => r.filter(x => String(x).trim()).length), 0);
  const i = top.findIndex(r => r.filter(x => String(x).trim()).length >= Math.max(2, max * 0.6));
  return i < 0 ? 0 : i;
}
function suggestMapping(kind, headers) {
  const used = new Set(), mapping = {};
  const hs = headers.map(h => ({ h, n: hnorm(h) }));
  for (const [key, , type, syn] of KINDS[kind].fields) {
    let best = null, bestScore = 0;
    syn.forEach((s, si) => {
      const sn = hnorm(s);
      for (const { h, n } of hs) {
        if (used.has(h) || !n) continue;
        if (type === 'date' && /^days/.test(n)) continue;   // a count of days (DaysUntilRotationDue) is not a date
        const score = n === sn ? 100 - si : (sn.length >= 4 && n.includes(sn)) ? 50 - si : 0;
        if (score > bestScore) { bestScore = score; best = h; }
      }
    });
    if (best) { mapping[key] = best; used.add(best); }
  }
  return mapping;
}

