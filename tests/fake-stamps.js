// Stands in for the identity stamp flow in browser tests: writes stamps/<eventId>.json for every event file and
// stamps/import-<importId>.json for every import file (imports/<source>/) in the OPFS folder `folder` that has no
// stamp yet, signed in as `email` (created = the event's `at` / the import's `importedAt`), carrying the parsed
// file as `event` / `import` like the real flow (ruling R13), then makes the
// page read them at once (window.__aa.poll, page opened with #golden). Configuration counts only when an admin's
// verified sign-in is on it, so it also writes stamps/_bootstrap.json naming `email` as first admin (in reality the
// site owner writes that file), and tests that set up a folder workspace stamp it as that person.
async function stampAll(page, folder, email) {
  return page.evaluate(async ({ folder, email }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
    const events = await root.getDirectoryHandle('events'), stamps = await root.getDirectoryHandle('stamps', { create: true });
    const have = new Set(); for await (const [n] of stamps.entries()) have.add(n);
    const put = async (name, obj) => { const w = await (await stamps.getFileHandle(name, { create: true })).createWritable(); await w.write(JSON.stringify(obj)); await w.close(); };
    if (!have.has('_bootstrap.json')) await put('_bootstrap.json', { admins: [email] });
    let n = 0;
    const stamp = async (dir, prefix, timeOf) => {
      for await (const [name, h] of dir.entries()) {
        if (h.kind !== 'file') continue;
        const x = JSON.parse(await (await h.getFile()).text());
        if (have.has(prefix + x.id + '.json')) continue;
        const at = timeOf(x);
        // like the flow on create (R13): the parsed file as `event` / `import`, and the SharePoint item id
        await put(prefix + x.id + '.json', { eventId: x.id, fileName: name, itemId: 'item-' + prefix + x.id, createdBy: email, modifiedBy: email, created: at, modified: at, versionLabel: '1.0', stampedAt: at, [prefix ? 'import' : 'event']: x });
        n++;
      }
    };
    await stamp(events, '', e => e.at);
    let imports = null;
    try { imports = await root.getDirectoryHandle('imports'); } catch { /* no imports yet */ }
    if (imports) for await (const [, d] of imports.entries()) if (d.kind === 'directory') await stamp(d, 'import-', i => i.importedAt);
    await window.__aa.poll();
    return n;
  }, { folder, email });
}
module.exports = { stampAll };
