// Runs power-automate/office-scripts/read-export.ts outside Excel, for test_rotation_exports.py.
// stdin: {"cells": [[...]], "args": [mode, today, reports, log, settings]}; stdout: {"result"} or {"error"}.
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const { cells, args } = JSON.parse(readFileSync(0, 'utf8'));
const source = readFileSync(new URL('../power-automate/office-scripts/read-export.ts', import.meta.url), 'utf8');
const main = new Function(stripTypeScriptTypes(source) + '\nreturn main;')();
let out;
try { out = { result: main({ getWorksheets: () => [{ getUsedRange: () => ({ getValues: () => cells }) }] }, ...args) }; }
catch (e) { out = { error: String(e.stack || e) }; }
process.stdout.write(JSON.stringify(out));
