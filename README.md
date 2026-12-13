# Browser Control POC - Option B

A minimal proof-of-concept for controlling a logged-in browser tab via WebSocket commands from a local server.

## Architecture

- **Control Server** (Node.js): WebSocket server on loopback that dispatches commands to the extension
- **Browser Extension** (Chrome MV3): Receives commands and executes them in the active tab using existing session

## Features

✓ WebSocket control channel with pairing handshake  
✓ Command execution: navigate, read-field, write-field  
✓ Safety controls: no auto-submit, pause-on-challenge detection  
✓ In-memory audit logging  
✓ Structured error handling  

## Project Structure

```
src/
  server/          # Control server
    index.js       # Main server with WebSocket + command dispatch
    audit-log.js   # In-memory audit logging
  extension/       # Chrome extension
    manifest.json  # Extension manifest (MV3)
    background.js  # Service worker with command execution
    popup.html     # Status popup
    popup.js       # Popup script
  shared/
    messages.js    # Shared message types
tests/             # Test suite (30 tests)
```

## Running the Demo

```bash
# Run end-to-end demo
node tests/e2e-demo.js

# Run all tests
npm test

# Start server (for manual testing with real extension)
npm run start:server
```

## Loading the Extension

1. Open Chrome and navigate to `chrome://extensions/`
2. Enable "Developer mode" (top right)
3. Click "Load unpacked"
4. Select the `src/extension/` directory
5. The extension will connect to `ws://127.0.0.1:8765` automatically

## Configuration

Default pairing token: `dev-token-12345`  
Set via environment variable: `PAIRING_TOKEN=your-token npm run start:server`

## Safety Features

- **No auto-submit**: Refuses submit-like commands on both server and extension
- **Challenge detection**: Pauses on CAPTCHA/OTP detection and notifies user
- **In-memory only**: No persistent storage of sensitive data
- **Audit logging**: All commands logged with outcomes

## POC Scope

This is a minimal proof-of-concept focusing on:
- WebSocket control channel reliability
- Deterministic command execution
- Safety rail enforcement
- Audit trail completeness

**Not included**: LLM reasoning loop, real tax portal integration, persistent storage

## Testing

```bash
# Run all tests
npm test

# Run specific test file
node --test tests/server-dispatch.test.js
```

All 30 tests passing ✓
