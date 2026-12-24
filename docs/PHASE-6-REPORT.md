# RelayDesk v0.7.0 — Phase 6 Implementation Report

**Milestone:** Advanced Workspace  
**Database migration:** 7  
**Status:** Runtime implementation and tests complete; native Windows packaging remains to be verified on the user's machine.

## Delivered

Phase 6 replaces the Projects placeholder with a functional local project workspace.

### Project management
- Register more than one local project folder.
- Switch the active project without moving or copying user files.
- Remove a project registration without deleting its directory.
- Preserve the Phase 0–5 `workspaceRoot` as the first registered project during database migration.
- Store project-specific instructions and append them to future Single Agent system context.

### Explorer and editor
- Browse folders one level at a time and navigate with breadcrumbs / parent navigation.
- Search text in supported files across a bounded project scan.
- Open and edit supported UTF-8 text files (1 MB editor limit).
- Create text files and folders.
- Review a before/after diff before applying edits.
- Use optimistic SHA-256 checks to reject stale edits if the file changed outside RelayDesk after it was opened.
- Back up overwritten files under `<project>/.relaydesk/backups/`.

The current editor is a lightweight built-in text editor with line numbers and a two-pane diff review. Monaco Editor is not bundled in this release; adding it would introduce a new large frontend dependency and was not possible to install/verify from the restricted build environment. The editor/diff API is kept separate so Monaco can replace the textarea later without changing workspace storage semantics.

### Managed terminal
- Run one-shot direct executables with arguments parsed separately; `shell: false` is enforced.
- Require explicit confirmation in the UI before each command.
- Set working directory to the selected project or a validated relative subfolder.
- Block common shell launchers (`cmd`, PowerShell, bash, sh, etc.) and script-wrapper files (`.cmd`, `.bat`, `.ps1`, `.sh`).
- Limit execution to 120 seconds (UI default 60 seconds) and captured output to 256 KB.
- Store command, arguments, working directory, exit code, status, duration, and output in local SQLite history.
- Map `npm` / `npx` to the Node CLI script on Windows when it can be located next to the runtime or in PATH, avoiding direct execution of `.cmd` wrappers.

This is a managed command runner, not an interactive pseudo-terminal. It does not keep shell sessions alive, and terminal commands are not automatically exposed as Agent tools in this phase.

### Safety boundaries
- File operations are restricted to registered project roots.
- Absolute paths and `..` traversal are rejected for file operations.
- Symbolic links are not followed.
- `.git`, `node_modules`, `.relaydesk`, `dist`, `target`, build caches, and other internal folders are excluded from the explorer/search.
- `.env`, private keys, credential files, and cloud credential directories are blocked.
- Only a text/code allowlist can be opened or written; binary assets are not opened in the text editor.
- Existing file saves create a backup and compare the original SHA-256 hash before applying.
- Project removal only removes the registration; it never deletes the project folder.

## Storage

The app database is still stored in the Tauri application data directory. Migration 7 adds:
- `workspace_projects`: project registrations and project instructions.
- `workspace_terminal_runs`: recent terminal execution history.

Project source files remain where the user selected them. Backups are stored inside each project at `.relaydesk/backups/`.

## Validation results

- Runtime test suite: **59/59 passed**.
- Runtime TypeScript type-check: passed using the installed Node type definitions available in the build environment.
- Runtime TypeScript compilation: passed.
- Compiled runtime prepared into `src-tauri/resources/runtime/`, including `workspace.js`.
- Compiled runtime smoke test: `runtime.health` and `workspace.projects.list` passed.
- React TSX syntax transpilation: passed.
- Frontend dependency installation timed out because npm registry access was unavailable in the build environment. A full Vite production build and full frontend dependency-backed type-check were therefore not run.
- Rust/Cargo + MSVC native Tauri build is not available in the build container and has not been verified here. The user's Windows launcher remains the native integration test path.

## Upgrade

See `UPGRADE-FROM-PHASE-5.md`. No npm dependency was added in Phase 6, so the Phase 5 `node_modules` folder can be copied into the Phase 6 folder once. Database migration 7 is additive and preserves chat, API settings, MCP, skills, plugins, and previous workspace paths.
