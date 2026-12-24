This directory receives compiled Node runtime files during a Windows release build.

Run `scripts/prepare-runtime.ps1` before `tauri build`. The script compiles the
TypeScript runtime, copies `main.js`, `core.js`, and `provider.js` here, downloads
the official Node.js 22 Windows x64 executable, and verifies its SHA-256 checksum.
The generated executable is ignored by Git.
