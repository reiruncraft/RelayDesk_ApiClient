# Upgrade from Phase 4 to Phase 5

1. Close RelayDesk Phase 4.
2. Extract the Phase 5 ZIP into a **new folder**, for example `D:\Development\RelayDesk-Phase5`.
3. Copy the complete `node_modules` folder from Phase 4 into the new Phase 5 project folder. Phase 5 does not add npm dependencies.
4. Keep the Phase 4 folder as a backup.
5. Double-click `START.bat` in Phase 5. The launcher should skip `npm install` when the dependency marker exists.

Do not copy the old `src`, `packages`, or `src-tauri` folders over Phase 5. Phase 5 is a complete replacement source tree, not a patch folder.

## Data continuity

The Tauri identifier remains `com.personalagent.relaydesk`. The app continues using the existing application data directory, including SQLite conversations/settings/MCP/Skills data and Windows Credential Manager secrets. The database applies migration version 6 when opened.

## First checks

1. Open **Skills Library**.
2. Paste `https://github.com/DietrichGebert/ponytail/tree/main/skills` into the Git repository field.
3. Select **Fetch & preview**.
4. Review available `ponytail-*` skill packages, select the ones to install, then select **Install selected skills**.
5. For offline import, scan a local parent folder or a ZIP archive. Both support multiple nested `SKILL.md` files.
6. Open **Extension hub** to scan a plugin package folder, ZIP, or Git source.

## If Git scan fails on Windows

- Confirm `git --version` works in a new CMD window.
- Confirm Windows can open `https://github.com` in a browser.
- Try the repository URL `https://github.com/DietrichGebert/ponytail.git` if the tree URL is blocked by a proxy. The subfolder can be scanned from the repo root after clone.
- The Git process runs locally from RelayDesk; the app does not use an external bridge.
