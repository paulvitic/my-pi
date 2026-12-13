# Troubleshooting: Extension Shows Disconnected

## Issue

After starting the server and loading the extension, the popup shows "Disconnected" even though the server logs show "Client connected" and "Client paired successfully".

## Cause

Chrome MV3 service workers are **ephemeral** — they can be terminated by Chrome at any time, even with an active WebSocket connection. When the service worker restarts:

1. The WebSocket connection is lost silently
2. The popup's cached state becomes stale
3. Reconnection doesn't happen immediately

## Solution

The extension now handles service worker lifecycle properly:

- ✅ Popup polls service worker for real-time status (every second)
- ✅ Service worker cleans up timers on suspension
- ✅ Popup shows "Checking..." when service worker is suspended
- ✅ Extension reconnects automatically when service worker wakes up

## How to Test

1. **Start the server:**
   ```bash
   npm run start:server
   ```

2. **Reload the extension:**
   - Go to `chrome://extensions/`
   - Find "Browser Control POC"
   - Click the refresh icon (↻)

3. **Open the popup:**
   - Click the extension icon in the toolbar
   - You should see:
     - Green dot + "Connected to ws://127.0.0.1:8765" (after ~1-2 seconds)
     - Or "Checking..." briefly while service worker wakes up

4. **Verify in server logs:**
   ```
   Client connected
   Client paired successfully
   ```

## Expected Behavior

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
