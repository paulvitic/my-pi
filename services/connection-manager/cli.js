#!/usr/bin/env node
/**
 * Interactive control-server driver for manual / UAT use.
 *
 * The ControlServer only listens for commands — nothing triggers them at
 * runtime (tests and e2e-demo.js are the only callers). This CLI fills that
 * gap: it starts the server, prints the pairing code, and gives you a prompt
 * to propose or dispatch actions against the paired extension, then shows the
 * result and audit trail. Use it to drive the approval flow end-to-end.
 *
 * Usage:
 *   node services/connection-manager/cli.js            # default port 8765
 *   PORT=9000 node services/connection-manager/cli.js  # custom port
 *
 * Commands at the prompt:
 *   propose <action> [params-json] [description]   propose an action for approval
 *   exec <action> [params-json]                    dispatch a direct read-only command
 *   status                                         show connection + pending state
 *   audit                                          show audit log entries
 *   help                                           list commands
 *   quit                                           exit
 */

import readline from 'node:readline';
import { ControlServer } from './index.js';

const PORT = Number(process.env.PORT) || 8765;

const server = new ControlServer({ port: PORT });

console.log('=== Interactive Browser Control CLI ===');
console.log(`Server listening on ws://127.0.0.1:${PORT}`);
console.log(`Pairing code: ${server.pairingCode}\n`);
console.log('Load the extension in Chrome, enter this pairing code, and bridge a tab.');
console.log('Then use the commands below to drive actions.\n');

function printHelp() {
  console.log(`
Commands:
  propose <action> [params-json] [description]   Propose an action for user approval
  exec <action> [params-json]                    Dispatch a direct read-only command (no approval)
  status                                         Show connection + pending proposal state
  audit [last N]                                 Show recent audit log entries
  help                                           Show this help
  quit                                           Exit

Direct (exec) actions:    navigate | read-field | read-page
Approval-gated (propose): write-field | select-option | set-checkbox | click | submit
  Page mutations are refused as direct commands; propose them so the user can accept.
  Targets: {"selector":"#css"} or {"index":N} (element number from the last read-page).

Examples:
  exec read-page
  propose write-field {"index":2,"value":"a@b.com"} "Fill email"
  propose click {"selector":"#next"} "Click Next"
  exec read-field {"selector":"#email"}
`);
}

function formatResult(result) {
  if (!result) return '(no result)';
  const bits = [`outcome=${result.outcome}`];
  if (result.data && result.data.error) bits.push(`error=${result.data.error}`);
  if (result.id) bits.push(`id=${result.id}`);
  return bits.join(' ');
}

function printAudit(n) {
  const entries = server.auditLog.getEntries();
  const shown = n ? entries.slice(-n) : entries;
  if (shown.length === 0) {
    console.log('(audit log is empty)');
    return;
  }
  console.log(`\n--- Audit log (${shown.length} entr${shown.length === 1 ? 'y' : 'ies'}) ---`);
  for (const e of shown) {
    const decision = e.approvalDecision ? ` approval=${e.approvalDecision}` : '';
    const exec = e.executionOutcome ? ` exec=${e.executionOutcome}` : '';
    console.log(`  [${e.dispatchOutcome || '-'}] ${e.name}${decision}${exec} :: ${e.target || ''}`);
  }
  console.log('');
}

/** Parse optional JSON params from an argument list. */
function parseParams(args, startIndex) {
  // params-json is expected as the next arg if it looks like JSON
  const raw = args[startIndex];
  if (raw && (raw.startsWith('{') || raw.startsWith('['))) {
    try {
      return { params: JSON.parse(raw), next: startIndex + 1 };
    } catch (err) {
      return { params: {}, error: `Invalid params JSON: ${err.message}`, next: startIndex };
    }
  }
  return { params: {}, next: startIndex };
}

async function handleCommand(line) {
  const parts = line.trim().split(/\s+/);
  const cmd = parts[0];
  const rest = parts.slice(1);

  switch (cmd) {
    case 'help':
      printHelp();
      return;

    case 'status': {
      const paired = server.getPairedConnection() !== null;
      console.log(`paired=${paired} pendingProposals=${server.pendingProposals.size} pendingCommands=${server.pendingCommands.size}`);
      for (const [id, p] of server.pendingProposals.entries()) {
        console.log(`  pending proposal ${id}: ${p.name} :: ${p.description}`);
      }
      return;
    }

    case 'audit': {
      const n = rest[0] ? Number(rest[0]) : undefined;
      printAudit(n);
      return;
    }

    case 'quit':
    case 'exit':
      console.log('Shutting down...');
      await server.close();
      process.exit(0);
      return;

    case 'propose': {
      if (!rest[0]) {
        console.log('Usage: propose <action> [params-json] [description]');
        return;
      }
      const name = rest[0];
      const { params, error, next } = parseParams(rest, 1);
      if (error) { console.log(error); return; }
      const description = rest.slice(next).join(' ') || `Manual UAT: ${name}`;
      console.log(`\n→ Proposing "${name}" ${JSON.stringify(params)} :: ${description}`);
      try {
        const result = await server.proposeCommand(name, params, description);
        console.log(`← Result: ${formatResult(result)}`);
        if (result.data && Object.keys(result.data).length) {
          console.log(`  data: ${JSON.stringify(result.data)}`);
        }
        printAudit(1);
      } catch (err) {
        console.log(`← Error: ${err.message}`);
      }
      return;
    }

    case 'exec': {
      if (!rest[0]) {
        console.log('Usage: exec <action> [params-json]');
        return;
      }
      const name = rest[0];
      const { params, error } = parseParams(rest, 1);
      if (error) { console.log(error); return; }
      console.log(`\n→ Dispatching "${name}" ${JSON.stringify(params)}`);
      try {
        const result = await server.dispatchCommand(name, params, 15000);
        console.log(`← Result: ${formatResult(result)}`);
        if (result.data && Object.keys(result.data).length) {
          console.log(`  data: ${JSON.stringify(result.data)}`);
        }
      } catch (err) {
        console.log(`← Error: ${err.message}`);
      }
      return;
    }

    default:
      console.log(`Unknown command: ${cmd}. Type "help" for usage.`);
  }
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: '> ' });
rl.prompt();
rl.on('line', async (line) => {
  if (!line.trim()) { rl.prompt(); return; }
  try {
    await handleCommand(line);
  } catch (err) {
    console.log(`Unexpected error: ${err.message}`);
  }
  rl.prompt();
});
rl.on('close', async () => {
  console.log('Shutting down...');
  await server.close();
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('\nShutting down...');
  await server.close();
  process.exit(0);
});