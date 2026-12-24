# Phase 2 — Single Agent Implementation Report

**Application:** RelayDesk  
**Version:** 0.3.0  
**Scope:** Phase 0 + Phase 1 + Phase 2  
**Result:** Runtime implementation and UI source delivered; native Windows release remains to be verified on the user's machine.

## Delivered capabilities

1. Five conversation modes: Ask, Plan, Code, Agent, and Debug. Mode is persisted per conversation.
2. Bounded Single Agent execution loop using RelayRouter's OpenAI-compatible streamed chat-completions endpoint and tool-call format.
3. Workspace root selection through the AI Agent panel.
4. Workspace tools: list files, read text files, search text files, and write supported text/code/document files.
5. Ask/Plan/Debug expose read-only tools. Code/Agent may write within the explicitly configured workspace.
6. Existing files are backed up before replacement under `.relaydesk/backups/`.
7. Agent run and event history are persisted in SQLite, with schema migration version 3.
8. Context manager includes at most 80 recent messages and about 100,000 characters; UI displays included message count and estimated tokens.
9. Tool activity timeline, stop/cancel, retry, and Agent Runs history page.
10. Runtime bundler now includes `agent.js` in addition to `main.js`, `core.js`, and `provider.js`.

## Safety limits

- Maximum 8 model steps per run.
- Maximum 16 tool calls per run.
- 180-second timeout per provider step; user cancellation aborts the active request.
- Workspace paths must be relative to the configured root.
- Path traversal and symbolic links are blocked.
- Internal/dependency directory exclusions are case-insensitive (for example `.git` and `.GIT` are both blocked).
- `.git`, `node_modules`, `.relaydesk`, build-output folders, `.env`, and common credential paths are blocked or excluded.
- Read/write tools support an allowlist of text/code/document file extensions; binary assets are not read or written.
- File writes are atomic and existing targets get a backup first.
- Tool event logs omit file contents and do not persist credential values.
- No shell or arbitrary process execution is exposed in Phase 2.

## Tests performed in the delivery environment

Run command:

```powershell
node --experimental-strip-types --test packages/runtime/test/*.test.ts
```

**21/21 runtime tests passed.** Coverage includes:

- Workspace path traversal and absolute-path rejection.
- Directory listing and sensitive-file exclusion.
- Text search and ignored-directory traversal.
- Write mode gating and automatic backup.
- SQLite schema migration and conversation mode persistence.
- Context window bounds.
- End-to-end mocked Single Agent loop with streamed tool-call execution and persisted run.
- Agent cancellation aborting the active mocked provider request.
- Case-insensitive blocking of internal/dependency directory names.
- Provider model discovery, Bearer auth, SSE text streaming, SSE tool-call accumulation, and credential-required behavior.
- Phase 0/1 runtime, database, settings, conversations, and event-log regression tests.

Additional checks:

- Runtime TypeScript type-check passed with the available global TypeScript compiler and installed Node type definitions.
- React TSX transpile/syntax check passed with zero diagnostics.
- Source archive and generated runtime asset list were checked.

## Not verified in this environment

- Full frontend `tsc` project check and Vite production build: npm dependency installation timed out in this container, and React/Tauri frontend packages were not available locally.
- Native Rust/Tauri compile and installer: Rust/Cargo/MSVC are not available in the delivery container.
- Windows Credential Manager round-trip and Stop button in the actual WebView: requires testing on the user's Windows machine.
- Live RelayRouter tool-call compatibility for the user's selected model: mocked SSE protocol tests passed, but no real API request was sent from this environment.

RelayRouter documents OpenAI-compatible chat completions, streamed responses, and tool calls. Tool-call support still depends on the specific model and upstream route. See https://relayrouter.io/openai-compatible-api and https://relayrouter.io/docs/llm.

## First-run instructions

1. Keep a backup of the working Phase 1 folder.
2. Extract the Phase 2 ZIP to a new folder.
3. If the existing Phase 1 `node_modules` folder is present, it may be copied into the Phase 2 folder because Phase 2 did not add or change npm package dependencies.
4. Keep the same Tauri application identifier `com.personalagent.relaydesk`; the existing SQLite data and Windows Credential Manager entry are reused.
5. Double-click `START.bat`.
6. Open AI Agent, set a workspace folder, choose a mode/model, and submit a task.

Do not extract Phase 2 over a running Phase 1 folder. Do not delete the previous folder until Phase 2 has started and passed a real task test on Windows.
