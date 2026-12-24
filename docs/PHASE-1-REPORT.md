# Phase 1 — AI Chat Core

## Scope implemented

- RelayRouter provider settings with an editable API Base URL. The default is `https://relayrouter.io/v1`.
- API key input with password masking, save, replace, and remove actions. Saving the key also persists the Base URL currently entered in the provider form.
- Native Rust credential commands backed by the `keyring` crate. On Windows, the default keyring backend uses Windows Credential Manager.
- The API key is not persisted in SQLite, frontend settings, runtime log entries, or the `.env` file. The Rust host restores the key from the OS credential store to the managed Node runtime over its private stdin/stdout protocol at startup. The Node runtime keeps it in memory for provider requests.
- Provider connection test using `GET {baseUrl}/models` and Bearer authentication.
- Model discovery using `GET {baseUrl}/models`, normalized to model ID, owner, and creation timestamp.
- Default model selection persisted in SQLite preferences.
- Chat completions through `POST {baseUrl}/chat/completions`, using OpenAI-compatible message payloads and Server-Sent Events streaming. Each request is capped to the latest 80 non-system messages to respect the current runtime validation limit.
- Stream deltas forwarded from Node runtime through the Tauri host to the React chat UI using a Tauri IPC Channel.
- Release packaging updated to include the new `provider.js` runtime module alongside `main.js` and `core.js`.
- Conversation and message persistence in SQLite, including a conversation list and per-turn model metadata.
- Database migration creates `conversations` and `messages` tables and indexes without deleting Phase 0 settings or event history.
- HTTPS-only provider Base URL validation, except HTTP loopback URLs for local development gateways.

## UI delivered

- New **AI Chat** navigation item.
- Chat page with conversation history, new conversation, model selector, filterable model list, streaming assistant output, and inline provider errors.
- Settings → **AI provider · RelayRouter** section with Base URL, API key input, save, test connection, and remove key actions.
- Credential status shows whether a key exists in the OS store. The application never reads the stored key back into the React frontend.

## API contract verified against RelayRouter documentation

- Base URL: `https://relayrouter.io/v1`
- Authentication: `Authorization: Bearer <API key>`
- Model discovery: `GET /v1/models`
- Chat: `POST /v1/chat/completions`
- Streaming: request body contains `stream: true`; SSE `data:` chunks are parsed until `[DONE]`.

The application uses the configured Base URL as an OpenAI-compatible base and appends `/models` or `/chat/completions`.

## Tests executed in the delivery container

| Test | Result |
|---|---|
| Existing stdio runtime protocol | PASS |
| Provider Base URL HTTPS validation | PASS |
| Localhost HTTP exception | PASS |
| Model list normalization | PASS |
| Bearer authorization header | PASS |
| Streaming SSE delta parsing | PASS |
| Streaming usage metadata | PASS |
| Missing credential rejected | PASS |
| Provider settings persist without credential fields | PASS |
| Conversation/message persistence | PASS |
| Conversation title update | PASS |
| **Total runtime tests** | **11 passed, 0 failed** |
| TypeScript/TSX syntax transpilation | PASS |
| Full `tsc` type check | NOT VERIFIED — npm dependency install timed out in this container |
| Vite production build | NOT VERIFIED — npm dependency install timed out in this container |
| Native Tauri/Rust build | NOT VERIFIED — Rust/Cargo toolchain is unavailable in this container |
| Real RelayRouter API smoke test | NOT RUN — no user API key was supplied to the build environment |
| Windows Credential Manager round-trip | NOT RUN — requires Windows runtime |

The tests use mocked fetch responses for provider behavior. They verify request shape, headers, model parsing, SSE processing, and persistence, but do not claim a live RelayRouter request succeeded.

## Windows verification steps

1. Extract this Phase 1 ZIP into a new folder, or replace the previous project source with this version. Keep the previous project folder as a backup until the new build runs.
2. Run `START.bat`. It installs JavaScript dependencies if necessary and starts Tauri development mode with the Visual Studio x64 build environment.
3. Open **Settings → AI provider · RelayRouter**.
4. Enter the API key created from the official RelayRouter dashboard, keep the default Base URL unless using a compatible gateway, then click **Save API key**.
5. Click **Test connection**. A successful result reports the model count visible to that key.
6. Open **AI Chat**, wait for the model list, select a model, and send a small test prompt.
7. Close and reopen RelayDesk, then verify the key remains configured and prior conversations remain visible.

Do not paste API keys into chat, terminal commands, screenshots, logs, Git commits, or `.env` files.

## Known boundaries

- RelayRouter is the first provider adapter. Other provider adapters and per-conversation model routing are future work.
- Chat is a direct LLM chat client in this phase; it does not yet run tools, skills, MCP, or the Single Agent loop. Those are Phase 2–4 capabilities.
- Streaming requests have a 180-second timeout. Stop/cancel and retry controls are not implemented yet.
- The runtime currently serializes requests through one process mutex; while a streaming chat is in progress, other runtime requests wait until that stream completes.
- Full Windows validation is still required. The new `keyring`, Tauri channel, and Windows native compilation changes must be built and tested on the user's Windows machine.
