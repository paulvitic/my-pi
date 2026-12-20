---
type: Playbook
title: "Troubleshooting Guide"
tags: [my-pi]
status: stable
generated: { by: pi/claude-sonnet-5-5, at: 2026-12-20T17:42:45Z }
---

# Troubleshooting Guide

## Connection Issues

### Issue: Extension Shows "Disconnected"

**Symptoms:**
- Popup shows "Disconnected" even though server logs show "Client connected"
- Server appears to be running but extension won't connect

**Cause:**
Chrome MV3 service workers are **ephemeral** — they can be terminated by Chrome at any time, even with an active WebSocket connection. When the service worker restarts:
1. The WebSocket connection is lost silently
2. The popup's cached state becomes stale
3. Reconnection doesn't happen immediately

**Solution:**
The extension handles service worker lifecycle properly:
- ✅ Popup polls service worker for real-time status (every second)
- ✅ Service worker cleans up timers on suspension
- ✅ Popup shows "Checking..." when service worker is suspended
- ✅ Extension reconnects automatically when service worker wakes up

**How to Test:**
1. Start the server: `npm run start:server`
2. Reload the extension from `chrome://extensions/`
3. Open the popup and wait 1-2 seconds
4. Should see "Connected to ws://127.0.0.1:8765"

### Issue: "Address Already in Use" Error

**Symptoms:**
```
Cannot start: port 8765 is already in use. Another browser-control or connection-manager process is probably running. Stop it, or choose another port with PORT=<number>.
```
(Older versions printed a raw `EADDRINUSE` stack trace instead.)

**Quick Fix:**
Kill the process using port 8765:
```bash
# Find and kill processes on port 8765
kill -9 $(lsof -ti:8765) 2>/dev/null

# Or use the npm script
npm run kill:port
```

**Better Solution:**
Use the restart script which handles cleanup:
```bash
npm run restart:server
```

**Prevention:**
The shutdown fix ensures clean termination. If you still encounter it:
1. Check for orphaned processes: `ps aux | grep "node services/connection-manager"`
2. Kill by PID: `kill -9 <PID>`
3. Or kill all matching processes: `pkill -f "node services/connection-manager"`

**One-liner for Future Use:**
Add to your `.bashrc` or `.zshrc`:
```bash
alias killport='lsof -ti:$1 | xargs kill -9'
# Usage: killport 8765
```

### Issue: The assistant says it cannot use my browser

**Symptoms:** the chat page shows a notice that the browser tools are not available, the assistant answers but says it cannot open or read pages, and the service console printed `Browser tools not started: port 8765 is already in use ...`.

**Cause:** the agent session service starts its own browser-control server for each conversation, on port 8765, and the extension is paired to a server on that port. If another browser-control or connection-manager process already holds the port (a standalone `pnpm dev:server`, or a Pi session using the browser tools), the service's own server cannot start, so the assistant has no browser tools. Pairing the extension with the other process does not help: the assistant is not connected to it.

**Fix:** stop the other process (`pnpm kill:port` or `lsof -ti:8765 | xargs kill -9`), then click **New chat**; the service starts its own server and prints a new pairing code. Do not run a standalone `pnpm dev:server` at the same time as the agent session service. To run both, set `BROWSER_CONTROL_PORT` for the service (the extension is fixed to 8765, so only do that for tests).

### Issue: Server Hangs on Ctrl+C

**Symptoms:**
- Pressing Ctrl+C doesn't exit the server
- Terminal becomes unresponsive
- Have to kill the terminal window

**Cause:**
The server's `close()` method only closed the WebSocket server, not individual client connections. Node.js couldn't exit while open handles (WebSocket connections) existed.

**Solution:**
Two changes implemented in the server:

1. **Enhanced `close()` method** - Now closes all client connections before closing the server
2. **Force shutdown timeout** - Added a 3-second timeout to force exit if graceful shutdown hangs

**Expected Behavior:**
When you press Ctrl+C:
```
Shutting down...
Server closed gracefully
```

The server should exit within 1-2 seconds. If it takes longer than 3 seconds, it will force exit with code 1.

## Debugging

### Check Service Worker Console

1. Go to `chrome://extensions/`
2. Find "Browser Control POC"
3. Click "service worker" link (under "Inspect views")
4. Check console for:
   - `[Extension] Service worker starting`
   - `[Extension] Connecting to control server...`
   - `[Extension] Connected to server`
   - `[Extension] Paired with server successfully`

### Check Popup Console

1. Right-click the extension popup → "Inspect"
2. Check console for errors
3. Look for status update messages

### Common Issues

**Issue:** Popup stuck on "Checking..."
- **Cause:** Service worker failed to start
- **Fix:** Reload extension from `chrome://extensions/`

**Issue:** Shows "Connected" but server shows no connection
- **Cause:** Stale state from previous session
- **Fix:** Close and reopen popup, or reload extension

**Issue:** Keeps disconnecting/reconnecting
- **Cause:** Server not running or wrong port
- **Fix:** Ensure server is running on port 8765

## Manual Testing

To test command execution after connecting:

```bash
# In a separate terminal, connect to the server's WebSocket
node -e "
const WebSocket = require('ws');
const ws = new WebSocket('ws://127.0.0.1:8765');
ws.on('open', () => {
  ws.send(JSON.stringify({ type: 'pair', token: 'dev-token-12345' }));
});
ws.on('message', (data) => {
  const msg = JSON.parse(data);
  if (msg.type === 'pair-ack' && msg.success) {
    console.log('Paired! Sending navigate command...');
    ws.send(JSON.stringify({
      type: 'command',
      id: 'test-1',
      name: 'navigate',
      params: { url: 'https://example.com' }
    }));
  } else if (msg.type === 'result') {
    console.log('Result:', msg);
    ws.close();
  }
});
"
```

The extension should execute the command and you'll see the result.

## Expected Behavior Reference

### First Load
- Extension installs → service worker starts → connects to server → pairs
- Popup shows "Checking..." briefly, then "Connected to ws://127.0.0.1:8765"

### Server Restart
- Server stops → extension's WebSocket closes → service worker schedules reconnect
- Server starts → extension reconnects within 3 seconds
- Popup updates automatically within 1 second

### Service Worker Suspension
- Chrome suspends service worker after ~30 seconds idle
- Popup shows "Checking..." (service worker not available)
- When you click the extension icon or send a message, service worker wakes up
- Extension reconnects automatically