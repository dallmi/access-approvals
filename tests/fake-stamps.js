// Stands in for the identity stamp flow in browser tests: writes stamps/<eventId>.json for every event file in the
// OPFS folder `folder` that has no stamp yet, signed in as `email` (created = the event's `at`), then makes the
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
    for await (const [name, h] of events.entries()) {
      const e = JSON.parse(await (await h.getFile()).text());
      if (have.has(e.id + '.json')) continue;
      const st = { eventId: e.id, fileName: name, createdBy: email, modifiedBy: email, created: e.at, modified: e.at, versionLabel: '1.0', stampedAt: e.at };
      await put(e.id + '.json', st);
      n++;
    }
    await window.__aa.poll();
    return n;
  }, { folder, email });
}
module.exports = { stampAll };
