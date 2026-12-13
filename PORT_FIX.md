# Fixing "Address Already in Use" Error

## Quick Fix

Kill the process using port 8765:

```bash
# Find and kill processes on port 8765
kill -9 $(lsof -ti:8765) 2>/dev/null

# Or use fuser (alternative)
fuser -k 8765/tcp
```

## Better Solution: Add to package.json

Add a cleanup script to `package.json`:

```json
{
  "scripts": {
    "start:server": "node src/server/index.js",
    "kill:port": "lsof -ti:8765 | xargs kill -9 2>/dev/null || true",
    "restart:server": "npm run kill:port && npm run start:server"
  }
}
```

Then use:
```bash
npm run restart:server
```

## Why This Happens

The server didn't shut down cleanly (the hang issue we just fixed), leaving orphaned Node.js processes holding port 8765. When you try to start a new instance, it can't bind to the same port.

## Prevention

The shutdown fix we implemented should prevent this going forward. If you still encounter it:

1. **Check for orphaned processes:**
   ```bash
   ps aux | grep "node src/server"
   ```

2. **Kill by PID:**
   ```bash
   kill -9 <PID>
   ```

3. **Or kill all node processes** (if you're sure):
   ```bash
   pkill -f "node src/server"
   ```

## One-liner for Future Use

Add this to your `.bashrc` or `.zshrc`:

```bash
alias killport='lsof -ti:$1 | xargs kill -9'
# Usage: killport 8765
```
