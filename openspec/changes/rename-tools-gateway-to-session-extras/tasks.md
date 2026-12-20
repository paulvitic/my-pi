## 1. Rename code
- [x] 1.1 `git mv services/agent-session/src/tools-gateway services/agent-session/src/session-extras`; `gateway-extension.ts` → `session-extras.ts`; fix all imports
- [x] 1.2 Rename `createGatewayExtras` → `createSessionExtras`, `GATEWAY_TOOL_PREFIX` → `LOCAL_TOOL_PREFIX` (value `local__`), and gateway wording in comments, log lines and warnings
- [x] 1.3 In `index.ts`: `toolsGatewayEnabled/Config` → `sessionExtrasEnabled/Config`, `DEFAULT_TOOLS_GATEWAY_CONFIG` → `DEFAULT_SESSION_EXTRAS_CONFIG`, header docs
- [x] 1.4 `git mv` both YAML configs to `session-extras.config*.yaml` and update their comments and handler paths

## 2. Deprecation fallback
- [x] 2.1 Read `ENABLE_SESSION_EXTRAS` / `SESSION_EXTRAS_CONFIG`, falling back to the old names with a warning
- [x] 2.2 Fall back to `tools-gateway.config.yaml` when the new default file is absent, with a warning
- [x] 2.3 Test both fallbacks and that the new names win when both are set

## 3. Tests
- [x] 3.1 `git mv tests/tools-gateway-*.test.ts` → `tests/session-extras-*.test.ts`; update imports, prefix, config names
- [x] 3.2 Update `tests/helpers/mock-mcp-server.ts` and `tests/agent-session-web-ui.test.ts`
- [x] 3.3 Run typecheck and the full test suite; all pass

## 4. Docs and specs
- [x] 4.1 Add ADR 009 "Session extras"; mark ADR 008 superseded by it
- [x] 4.2 Update `docs/architecture.md`, `docs/agent-session-service.md`, `docs/index.md` (use the okf-knowledge skill)
- [x] 4.3 Update the one mention in `openspec/changes/add-browser-control-sessions/tasks.md`

## 5. Verify
- [x] 5.1 Grep `-i gateway` finds nothing outside the allowed places listed in design D4
- [x] 5.2 `openspec validate rename-tools-gateway-to-session-extras`
