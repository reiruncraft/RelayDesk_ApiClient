# Phase 0 — Foundation handoff

## Scope delivered

- Tauri 2 application shell and Windows NSIS/MSI bundle configuration.
- React 19.3 + TypeScript frontend with Vite 8 and Tailwind CSS 4.
- Node.js local runtime started and owned by the Tauri host.
- Newline-delimited JSON request/response protocol over child-process stdin/stdout.
- SQLite database bootstrap and first schema migration.
- Persisted and validated local preferences: theme, accent color, reduced motion, and language.
- Runtime health and host environment diagnostics.
- Local runtime log and event history capped at the newest 1,000 records.
- Windows prerequisite check, runtime preparation with official Node checksum verification, and build scripts.

## Deliberately deferred

RelayRouter provider adapter and API key management, model discovery, streaming chat, Single Agent loop, MCP server manager, Skills Library, plugin installer, project workspace, and Multi-Agent orchestration belong to later roadmap phases. The UI labels those screens as not implemented yet.

## Verification performed in the delivery container

| Check | Result | Evidence |
|---|---|---|
| Runtime database bootstrap | PASS | Node test suite |
| Runtime health endpoint | PASS | Unit test + process test |
| Settings validation | PASS | Rejects unknown keys and invalid values |
| Settings persistence | PASS | Values survive DB close/reopen |
| Event logging | PASS | Event recorded and queried |
| Event retention | PASS | History is capped at the newest 1,000 records |
| Managed stdio protocol | PASS | Child process starts, responds to health, updates settings, and returns persisted values |
| Frontend/runtime TSX syntax transpilation | PASS | TypeScript transpile parser reported no syntax errors |
| Tauri/package config JSON parsing | PASS | Python JSON parser |
| Full TypeScript type check | NOT RUN | npm dependency installation timed out; `@types/node`, Vite, React and related packages were unavailable in the container |
| Vite production frontend build | NOT RUN | Same dependency/network limitation |
| Native Tauri compile | NOT RUN | `rustc` and `cargo` are not installed in the delivery container |
| Windows installer install-and-launch | NOT RUN | Requires Windows, MSVC Build Tools, WebView2 and the bundled Windows Node runtime |

The runtime test suite result at handoff: **5 tests passed, 0 failed**.

## Runtime implementation notes

- The Rust host launches Node as a child process and owns its lifecycle. Development uses Node from PATH; packaged builds include a Node 22 Windows x64 executable and compiled runtime JavaScript under the Tauri resources directory.
- The runtime protocol is local stdio, not a localhost HTTP server or manually operated bridge.
- The runtime database uses Node's built-in `node:sqlite`. Node 22 currently emits an experimental-feature warning for this API. The API works in the tests here, but its stability should be reassessed before a long-lived production release; the storage adapter is isolated in `packages/runtime/src/core.ts` for replacement if needed.
- Runtime logs go to the app-data `logs/runtime.log`. Protocol stdout is reserved exclusively for JSON responses.
- No provider API key is used or stored in Phase 0.

## Acceptance checklist

- [x] Tauri 2 source project and app window configuration created.
- [x] React/TypeScript frontend source created.
- [x] Node backend process and stdio request protocol created.
- [x] SQLite and local settings implementation created.
- [x] Runtime health, diagnostics, and logging implementation created.
- [x] Windows runtime bundling and build scripts created.
- [x] Runtime tests executed successfully: 5/5 pass.
- [x] Frontend/runtime source syntax and JSON configuration parse checks passed.
- [ ] Full TypeScript type check and Vite production build.
- [ ] Tauri native compilation verified on Windows.
- [ ] MSI/NSIS installer installed and launched on Windows.

Phase 0 is delivered as a source project and backend foundation, with the above native-build verification items remaining environment-dependent. It is not represented as a compiled Windows installer.
