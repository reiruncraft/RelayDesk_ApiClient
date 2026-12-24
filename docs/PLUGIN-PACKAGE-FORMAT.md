# RelayDesk Plugin Package Format v1

A plugin is a folder or ZIP containing a `manifest.json` (or `plugin.json`) file. A Git repository may contain one plugin at its root or multiple plugin packages under a subfolder.

## Example layout

```text
blender-workflow/
├── manifest.json
├── README.md
├── mcp/
│   └── blender-server.json
├── skills/
│   └── blender-scene-audit/
│       ├── SKILL.md
│       └── references/
├── scripts/
│   └── setup.ps1
├── assets/
└── ui/
```

## Example manifest

```json
{
  "id": "com.example.blender-workflow",
  "name": "Blender Workflow",
  "version": "1.0.0",
  "description": "Workflow helpers for Blender projects.",
  "author": "Example Publisher",
  "compatibility": { "app": ">=0.6.0" },
  "permissions": [
    "filesystem:selected-project",
    "process:blender"
  ],
  "dependencies": {
    "commands": ["blender"],
    "skills": [],
    "mcpServers": []
  },
  "contributions": {
    "mcp": ["mcp/**"],
    "skills": ["skills/**/SKILL.md"],
    "scripts": ["scripts/**"],
    "assets": ["assets/**"],
    "ui": ["ui/**"]
  }
}
```

## Fields

- `id`: required reverse-DNS identifier.
- `name`, `version`, `description`: required display/version metadata.
- `author`, `compatibility`: optional descriptive metadata.
- `permissions`: declared permission names; the installer only stores explicitly granted values that appear in this list.
- `dependencies.commands`: executable names or absolute paths that should exist on the current machine.
- `dependencies.skills`: installed Skills Library names required by the plugin.
- `dependencies.mcpServers`: configured MCP server names required by the plugin.
- `contributions`: relative paths/globs for MCP config, skills, scripts, assets, and UI content.

Contribution paths are validated against absolute paths and `..` traversal. The installer previews detected files before copying a package into managed plugin storage.

## Lifecycle and current limitations

Plugins install disabled by default. Users explicitly grant requested permissions and enable a plugin. Updates retain the previous version for rollback. Dependency status is surfaced in the installed plugin list and inspector.

For safety in v1, scripts are stored but not run, MCP config is inspected but not auto-connected, and UI files are not dynamically executed or loaded. A trusted plugin does not automatically receive filesystem or process access simply because its package is installed.
