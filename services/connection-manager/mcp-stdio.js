#!/usr/bin/env node
/**
 * Stdio entry for the browser-control MCP server.
 *
 * One process holds both ends (ADR 003): the ControlServer (WebSocket the
 * Chrome extension pairs with) and the MCP tool surface on stdio. stdout is
 * the MCP protocol channel, so ALL diagnostics go to stderr.
 *
 * Pi harness wiring (~/.pi/agent/mcp.json):
 *   "browser-control": { "command": "node", "args": ["<repo>/services/connection-manager/mcp-stdio.js"] }
 *
 * Env:
 *   PORT               WebSocket port for the extension (default 8765)
 *   PAIRING_CODE_FILE  where the pairing code is written, mode 0600, removed on
 *                      exit (default: $XDG_RUNTIME_DIR or ~/.cache, under
 *                      my-pi/pairing-code). Needed because the harness spawns
 *                      this process and may not show its stderr.
 */

// Must happen before anything logs: the server's console.log would otherwise
// corrupt the MCP stream on stdout.
console.log = console.error;
console.info = console.error;

const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js');
const { ControlServer, exitOnListenError } = await import('./index.js');
const { createMcpServer } = await import('./mcp-server.js');

const fs = await import('node:fs');
const os = await import('node:os');
const path = await import('node:path');

const port = Number(process.env.PORT) || 8765;
const controlServer = new ControlServer({ port, onListenError: exitOnListenError });
const mcp = createMcpServer(controlServer);

console.error(`[browser-control] WebSocket listening on ws://127.0.0.1:${port}`);
console.error(`[browser-control] Pairing code: ${controlServer.pairingCode}`);
console.error('[browser-control] Enter this code in the browser extension popup, then bridge a tab.');

// Also leave the code where the user can read it without the harness's stderr.
const codeFile = process.env.PAIRING_CODE_FILE
  || path.join(process.env.XDG_RUNTIME_DIR || path.join(os.homedir(), '.cache'), 'my-pi', 'pairing-code');
try {
  fs.mkdirSync(path.dirname(codeFile), { recursive: true, mode: 0o700 });
  fs.writeFileSync(codeFile, controlServer.pairingCode + '\n', { mode: 0o600 });
  fs.chmodSync(codeFile, 0o600);
  console.error(`[browser-control] Pairing code also written to ${codeFile}`);
} catch (err) {
  console.error(`[browser-control] Could not write pairing code file: ${err.message}`);
}
const removeCodeFile = () => { try { fs.rmSync(codeFile, { force: true }); } catch { /* best effort */ } };
process.on('exit', removeCodeFile);

await mcp.connect(new StdioServerTransport());

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  const force = setTimeout(() => process.exit(1), 3000);
  try {
    await mcp.close();
    await controlServer.close();
  } finally {
    clearTimeout(force);
    process.exit(0);
  }
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.stdin.on('close', shutdown);
