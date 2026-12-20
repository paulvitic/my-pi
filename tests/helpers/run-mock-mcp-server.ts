/** Runs the mock MCP backend for a manual check: `node tests/helpers/run-mock-mcp-server.ts [port]` (default 3901). */
import { startMockMcpServer } from './mock-mcp-server.ts';

const server = await startMockMcpServer(Number(process.argv[2]) || 3901);
console.log(`mock MCP server (tool: mock_search) listening on ${server.url}`);
process.on('SIGINT', () => { void server.close().then(() => process.exit(0)); });
