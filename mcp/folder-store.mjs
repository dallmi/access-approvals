// Node twin of the browser's FolderStore (app/src/03-stores.js): same folders, same file names, same stamp keys.
// Imports only node: builtins and ../core/*.js, so tests outside mcp/ can load it without node_modules.
import fs from 'node:fs/promises';
import path from 'node:path';
import { slug } from '../core/util.js';

export const NAME_RE = /^\d{4}-\d{2}-\d{2}T[\d-]+Z_[a-z0-9-]+_[a-z0-9]+\.json$/;

const ls = async dir => { try { return await fs.readdir(dir, { withFileTypes: true }); } catch { return []; } };

export class NodeFolderStore {
  constructor(root) { this.root = root; this.unexpected = 0; }
  info() { return { kind: 'folder', shared: true, identity: 'stamp', unexpected: this.unexpected }; }

  // Everything is read fresh on every call; the file name is the `_file` of an event or import, never written.
  async readDir(dir, out) {
    for (const d of await ls(dir)) {
      if (!d.isFile()) continue;
      if (!NAME_RE.test(d.name)) { this.unexpected++; continue; }
      try { const j = JSON.parse(await fs.readFile(path.join(dir, d.name), 'utf8')); if (j && typeof j === 'object') j._file = d.name; out.push(j); }
      catch { /* not fully synced yet; the browser retries, so do we on the next call */ }
    }
  }
  // Keys as in the browser: <eventId>, import-<importId>, _bootstrap. A stamp must name its own file.
  async readStamps() {
    const out = {}, dir = path.join(this.root, 'stamps');
    for (const d of await ls(dir)) {
      if (!d.isFile() || !/^[A-Za-z0-9_-]+\.json$/.test(d.name)) continue;
      try {
        const j = JSON.parse(await fs.readFile(path.join(dir, d.name), 'utf8'));
        if (d.name === '_bootstrap.json') { out._bootstrap = j; continue; }
        const imp = d.name.startsWith('import-'), id = imp ? d.name.slice(7, -5) : d.name.slice(0, -5);
        if (!j || j.eventId !== id || (imp && !/^[a-z0-9]+$/.test(id))) { this.unexpected++; continue; }
        out[imp ? 'import-' + id : id] = j;
      } catch { /* not fully synced yet */ }
    }
    return out;
  }
  async readAll() {
    this.unexpected = 0;
    const events = [], imports = [];
    await this.readDir(path.join(this.root, 'events'), events);
    for (const d of await ls(path.join(this.root, 'imports'))) if (d.isDirectory()) await this.readDir(path.join(this.root, 'imports', d.name), imports);
    return { events, imports, stamps: await this.readStamps() };
  }

  fileName(by, id) { return `${new Date().toISOString().replace(/[:.]/g, '-')}_${slug(by)}_${id}.json`; }
  async write(rel, name, obj) {
    const dir = path.join(this.root, rel);
    await fs.mkdir(dir, { recursive: true });
    const { _file, ...clean } = obj;  // an object read back carries _file: never persist it
    await fs.writeFile(path.join(dir, name), JSON.stringify(clean, null, 1));
    return name;
  }
  writeEvent(e) { return this.write('events', this.fileName(e.by, e.id), e); }
  writeImport(i) { return this.write(path.join('imports', i.sourceId), this.fileName(i.importedBy, i.id), i); }
}
