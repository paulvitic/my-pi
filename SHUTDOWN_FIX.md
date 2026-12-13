# Server Shutdown Fix

## Issue

The server would hang on Ctrl+C and only exit when the terminal was killed. This happened because:

1. The extension's WebSocket connection stayed open
2. The server's `close()` method only closed the WebSocket server, not individual client connections
3. Node.js couldn't exit while open handles (WebSocket connections) existed

## Solution

Two changes to `src/server/index.js`:

### 1. Enhanced `close()` method

Now closes all client connections before closing the server:

```javascript
close() {
  return new Promise((resolve) => {
    // Close all connected WebSocket clients first
    for (const [ws] of this.connectedClients.entries()) {
      ws.close(1000, 'Server shutting down');
    }
    
    // Clear any pending command timeouts
    for (const [_, pending] of this.pendingCommands.entries()) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('server-shutting-down'));
    }
    this.pendingCommands.clear();
    
    // Then close the server
    this.wss.close(resolve);
  });
}
```

### 2. Force shutdown timeout

Added a 3-second timeout to force exit if graceful shutdown hangs:

```javascript
process.on('SIGINT', async () => {
  console.log('\nShutting down...');
  
  // Force exit after 3 seconds if graceful shutdown doesn't complete
  shutdownTimeout = setTimeout(() => {
    console.log('Forcing shutdown (timeout)');
    process.exit(1);
  }, 3000);
  
  try {
    await server.close();
    clearTimeout(shutdownTimeout);
    console.log('Server closed gracefully');
    process.exit(0);
  } catch (err) {
    console.error('Error during shutdown:', err);
    process.exit(1);
  }
});
```

## Expected Behavior Now

When you press Ctrl+C:

```
Shutting down...
Server closed gracefully
```

The server should exit within 1-2 seconds. If it takes longer than 3 seconds, it will force exit with code 1.

## Testing

Start the server with an extension connected, then press Ctrl+C:

```bash
npm run start:server
# Wait for extension to connect and pair
# Press Ctrl+C
```

You should see:
```
Shutting down...
Server closed gracefully
```

And the prompt should return immediately.

## Why This Happened

Node.js won't exit while there are open handles (active WebSocket connections, timers, etc.). The `ws` library's `server.close()` only stops accepting new connections but doesn't close existing ones. We need to explicitly close each client connection.
