# Workspace on Windows

## Add or switch projects

1. Open **Projects** in RelayDesk.
2. Enter an absolute folder path, such as `D:\Development\MyGame`.
3. Click **Add project**. RelayDesk registers the folder; it does not copy or move any project files.
4. Use the project selector to switch between registered folders.

The workspace folder selected here is also used by the Single Agent. The older folder field in AI Chat now registers/activates a project so the Projects page and Agent remain in sync.

## Edit files safely

- Select a supported text file from Explorer.
- Edit in the editor pane.
- Click **Review diff**.
- Inspect the before/after panes.
- Click **Apply changes** to write the file.

When replacing an existing file, RelayDesk compares the SHA-256 hash captured when the file was opened. If an external editor changes the file in the meantime, the save is rejected; reload the file and reapply the changes. A backup is written to `.relaydesk/backups/` before an existing file is replaced.

New text files can be created with **New file**. New folders can be created with **New folder**. Paths are relative to the project root.

## Project context

Click **Project context** and enter conventions, technology stack, important paths, test commands, or project-specific instructions. These instructions are saved per project and included in future Single Agent runs for that project. They cannot override platform safety or tool permissions.

## Managed terminal

Open the **Terminal** tab. Enter one command line and press **Run**. Review the confirmation dialog before approving it.

Examples:

```text
node --version
git status
npm run build
cargo check
```

The runner does not invoke a shell. It tokenizes the executable and arguments, then starts a direct process with `shell: false`. Common shell executables and `.cmd`, `.bat`, `.ps1`, and `.sh` wrappers are blocked. On Windows, npm/npx are mapped to their Node CLI script when RelayDesk can locate it.

The process runs in the active project or a relative subfolder. It is limited to 60 seconds by default, up to 120 seconds maximum, and output capture is capped at 256 KB. The runner is not an interactive terminal/PTY and it does not keep a shell session open. Command history is saved locally in the app database.

Only run commands from projects and tools you trust. Explicit confirmation is required for each execution.

## Files that Workspace excludes

RelayDesk blocks environment files (`.env` and `.env.*` except `.env.example`), SSH/cloud credential folders, private-key and credential filenames, symbolic links, dependency/build directories, and unsupported binary file types. File operations remain scoped to the selected project root.
