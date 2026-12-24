# RelayDesk v0.6.0 — Phase 5 Implementation Report

## Scope

Phase 5 adds the first managed Plugin / Extension System and repairs the Skills Library source workflow based on the user's real import failures.

## Skills Library: scan → preview → select → install

All three sources now use a staged collection workflow:

1. **Local folder:** recursively scan a selected folder for `SKILL.md` package roots.
2. **ZIP:** safely extract into a temporary staging directory, then discover all nested `SKILL.md` files.
3. **Git / GitHub:** normalize repository URLs and GitHub `/tree/<branch>/<path>`, `/blob/<branch>/<path>/SKILL.md`, and `raw.githubusercontent.com` URLs. Clone the repository into staging, scope to the requested subfolder/file's parent, then discover all skills.
4. Preview valid and invalid candidates, including name, description, version, and relative path.
5. Select one, several, or all valid skills and install only those selected.

The GitHub URL from the supplied screenshots is supported:

`https://github.com/DietrichGebert/ponytail/tree/main/skills`

The installer converts it to a repository clone (`https://github.com/DietrichGebert/ponytail.git`), checks out `main`, scans only `skills/`, then presents the available skill packages. A GitHub blob URL to a single `SKILL.md` is also normalized to the repository plus the containing package path.

Folder and ZIP sources work offline. Git sources need Git for Windows on PATH and network access. Scan sessions are temporary and expire after 30 minutes. ZIP traversal, symbolic links, internal folders, and overly deep scans are blocked or skipped.

## Plugin System

The Extension Hub supports multi-package scan/preview/install from folder, ZIP, and Git sources. Each package uses `manifest.json` (or compatibility fallback `plugin.json`) with a reverse-DNS ID, semantic version, permission requests, contributions, and dependency declarations.

Implemented lifecycle:

- Scan and preview plugin packages.
- Select multiple plugins for installation.
- Inspect contribution files and bundled skills.
- Optionally install selected bundled skills into Skills Library.
- Store plugin packages and checksums in managed app data.
- Keep newly installed or updated plugins disabled until explicitly enabled.
- Grant only permissions declared by the manifest.
- Enable / disable, inspect, update from original source, rollback, and uninstall.
- Check declared command, skill, and MCP-server dependencies.

Security and current scope:

- Plugin scripts are stored as inert files and are never run during install or update.
- MCP configuration contributions are inspected and stored; they are not auto-connected or silently merged into `mcp_config.json`.
- UI contributions are stored but not dynamically loaded in this release.
- Permission grants are metadata and do not grant arbitrary OS access by themselves; future adapters must enforce each permission at their execution boundary.
- There is no remote marketplace/registry client in this phase.

## Data and compatibility

- App identifier remains `com.personalagent.relaydesk` so existing AppData, API credentials, conversations, MCP settings, and installed skills continue to be reused.
- SQLite schema migration advances to version 6, adding `plugins` and `plugin_versions` tables.
- No npm dependency was added in Phase 5. The existing Phase 4 `node_modules` folder can be copied into the new project folder once.
- Runtime package includes `plugins.js` and updated `skills.js`.

## Validation performed in the build environment

- Runtime test suite: **50/50 passed**.
- Runtime TypeScript type-check: passed.
- Runtime TypeScript compilation: passed.
- Prepared compiled Node runtime: passed.
- Compiled runtime smoke test (`runtime.health`, `skills.list`, `plugins.list`): passed.
- React TSX syntax transpilation: passed.
- ZIP integrity: verified after packaging.

## Not verified in this environment

- Full Vite production build and full React semantic type-check (project npm dependencies are not installed in this container).
- Native Tauri / Windows MSVC build.
- Live GitHub clone against the public Ponytail repository; outbound DNS/network access from the build container is unavailable. URL normalization and scan/install behavior are tested using local fixtures. The real clone must be tried on the user's Windows PC with Git for Windows and network access.
- Third-party plugin behavior in Blender, Unity, Figma, or other applications.
