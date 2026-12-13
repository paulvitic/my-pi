/**
 * Shows the browser extension's pairing code to the operator.
 *
 * The browser-control child (started per conversation by the agent's MCP client) writes its
 * pairing code to a private file. This watcher reports each new code on the service console.
 * The code is never exposed over HTTP or to the agent: it is the only credential protecting
 * the extension's local connection.
 */

import { readFileSync, rmSync } from 'node:fs';

export interface PairingWatch {
  stop(): void;
}

export function watchPairingCode(file: string, log: (line: string) => void, intervalMs = 300): PairingWatch {
  // A code left by an earlier run must not be reported as current.
  rmSync(file, { force: true });
  let last = '';
  const timer = setInterval(() => {
    let code = '';
    try {
      code = readFileSync(file, 'utf8').trim();
    } catch {
      return; // not written yet
    }
    if (code && code !== last) {
      last = code;
      log(`Browser extension pairing code: ${code}   (enter it in the extension popup, then choose the tab to use)`);
    }
  }, intervalMs);
  timer.unref();
  return {
    stop: () => {
      clearInterval(timer);
      rmSync(file, { force: true });
    },
  };
}
