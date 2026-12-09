import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { openDesk } from './desk.mjs';
import { TOOLS } from './tools.mjs';

// Registers whatever the tool table holds; no tool names or workflow ids here. stdout is the protocol: log to stderr only.
const fail = text => ({ isError: true, content: [{ type: 'text', text }] });

export function createServer({ desk, tools = TOOLS }) {
  const server = new McpServer({ name: 'approval-desk', version: '0.1.0' });
  for (const t of tools) {
    server.registerTool(t.name, { description: t.description, inputSchema: t.input }, async (args = {}) => {
      try {
        const r = await t.handler(desk, args);
        return r && r.error ? fail(String(r.error)) : { content: [{ type: 'text', text: JSON.stringify(r) }] };
      } catch (e) { return fail(e.message || String(e)); }
    });
  }
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.DESK_FOLDER) { console.error('DESK_FOLDER is required (the shared Approval Desk folder).'); process.exit(2); }
  const root = path.resolve(process.env.DESK_FOLDER);
  try { JSON.parse(await fs.readFile(path.join(root, 'workspace.json'), 'utf8')); }
  catch { console.error(`DESK_FOLDER ${root} has no readable workspace.json; is this the shared Approval Desk folder?`); process.exit(2); }
  console.error('approval-desk folder: ' + root);
  const desk = openDesk({ root, actFor: process.env.DESK_ACT_FOR, agentName: process.env.DESK_AGENT_NAME || 'Agent' });
  await createServer({ desk }).connect(new StdioServerTransport());
  console.error('approval-desk MCP server ready');
}
