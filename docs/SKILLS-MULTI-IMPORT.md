# Skills Library — multi-skill import

## Supported source forms

- Local folder: a single skill folder, a parent folder containing multiple skill folders, or a repository root containing a `skills/` folder.
- ZIP: an archive containing one or many nested skill package folders.
- Git: a repository URL, GitHub tree URL, GitHub blob URL to `SKILL.md`, or `raw.githubusercontent.com` URL to `SKILL.md`.

## Ponytail example

Use:

`https://github.com/DietrichGebert/ponytail/tree/main/skills`

Select **Fetch & preview**. RelayDesk clones the repository into temporary staging, scans the `skills/` directory recursively, then shows each valid skill separately. Select only the skill packages you want, or use Select all valid.

## Offline imports

Use Scan folder or Scan ZIP. Both sources are copied/extracted into a staging area before being scanned. The source folder or ZIP file is not modified. You can cancel the preview without installing anything.

## Package layout

Each skill is its own folder and contains a required `SKILL.md` file. `references/`, `scripts/`, and `assets/` may be included as supporting content. Each skill root is treated as a package boundary so nested reference samples do not become separate skills.

Example collection:

```text
MyAutSkills/
└── skills/
    ├── ponytail-audit/
    │   ├── SKILL.md
    │   └── references/
    ├── ponytail-review/
    │   └── SKILL.md
    └── ponytail-help/
        └── SKILL.md
```

Scripts remain files and are not automatically executed. Review skill instructions before enabling them for Agent discovery.
