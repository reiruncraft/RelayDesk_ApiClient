# Skills Library — Windows Setup

## Install from a local folder

1. Open **Skills Library** in RelayDesk.
2. Copy the absolute path of a folder containing `SKILL.md` from Windows Explorer.
3. Paste it into the Local folder field and click **Install folder**.
4. Select the imported skill, inspect its `SKILL.md`, and enable it only after reviewing the instructions.

A folder may contain `SKILL.md`, `references/`, `scripts/`, and `assets/`. RelayDesk stores the package under the app-data `skills/` directory. The original source folder is not modified.

## Install from ZIP

Paste the ZIP's absolute Windows path into the ZIP package field. RelayDesk accepts `SKILL.md` at the archive root or inside one unambiguous nested skill folder. GitHub-generated source ZIPs with wrapper directories are also supported, up to four nested levels. Archives containing multiple skill folders must be split and installed one skill at a time.

## Install from Git

Paste a trusted HTTPS or SSH repository URL. RelayDesk uses the system `git` executable and clones the default branch with shallow history. Git must be installed and available through `PATH`. Branch, tag, and commit selection are not included in this release.

## Expected SKILL.md format

```markdown
---
name: my-skill
description: A concise description of when this skill is useful.
license: MIT
compatibility: Requires a local project workspace.
metadata:
  author: Your Name
  version: 1.0.0
allowed-tools: workspace_read_file workspace_write_file
---

# Instructions

Describe the workflow the agent should follow.
```

`name` must be lowercase letters/numbers with single hyphens, maximum 64 characters. `description` is required and maximum 1,024 characters. `compatibility` is optional and maximum 500 characters. Keep instructions focused and include references for long supporting material.

## Lazy loading behavior

At the beginning of an Agent run, only the enabled skill names and descriptions are sent as a compact catalog. When one is relevant, the model can call `skill_load` to retrieve the full `SKILL.md` body. Supporting references may be loaded through `skill_read_reference` only from `references/` and only for supported text formats.

## Security

- Review a skill before enabling it; its instructions and metadata are untrusted content.
- Installing a skill does not grant new MCP tools or workspace permissions.
- Scripts are copied as files but are never automatically executed by the Skills Library.
- ZIP files with traversal, absolute paths, symbolic links, encrypted entries, or special files are rejected.
- Skill packages are subject to size and file-count limits documented in `PHASE-4-REPORT.md`.
