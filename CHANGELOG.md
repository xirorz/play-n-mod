# Changelog

Each tagged release (`v*`) automatically publishes its matching section from this file as the GitHub Release description.

## Unreleased

### Added
- **Support on Ko-fi link:** Added a **Support on Ko-fi** (`https://ko-fi.com/xirorz`) button at the bottom of the sidebar and in `README.md`, opening safely in your system browser via `POST /api/open-url` inside desktop builds on Windows and Linux.
- **Automated GitHub Release notes:** Release tags now pull their release summary directly from `CHANGELOG.md` so players can see at a glance why each release was shipped and what changed.

## v0.1.1

### Why this release
Linux/Proton users installing **VISE** mods (such as GPS HUD / `GpsArrows.asi`) needed Wine's `xinput1_4` DLL override (`"xinput1_4"="native,builtin"`) in their prefix so VISE's proxy DLL loads instead of Wine's builtin stub. Without it, staged VISE mods silently wouldn't activate in-game.

### What changed
- **Automatic Wine/Proton `xinput1_4` override (`user.reg`):** Automatically writes `"xinput1_4"="native,builtin"` to your Proton prefix's `user.reg` when installing VISE and before launch — without injecting `WINEDLLOVERRIDES` or wrapping your launcher.
- **VISE override status & 1-click repair:** Added **Proton Override Active** / **Missing** status badges on VISE mod cards and a 1-click **Enable Override** button in **Paths & Runtime**.
- **Verified live on Linux:** Tested working with `GpsArrows.asi` (VISE), `Achievements.dll` (ViceHook), `larp_ultimate_edition.dll` (Universal), and `trainer.asi` (ScriptHook VI).

## v0.1.0

### Why this release
Initial public release of **Play 'n' Mod** — a local, non-intrusive mod manager and static PE32+ safety inspector for **Windows** and **Linux (Wine / Proton)**.

### What's included
- **Isolated Library & Toggle Staging:** Imports `.zip`, `.asi`, `.dll`, `.lua`, `.luau`, `.ini`, and `.json` files into a SHA-256-verified library and stages only enabled mods on launch (with optional auto-revert on exit).
- **Direct Launcher Philosophy:** Invokes your configured launcher directly without intercepting flags, GPU/HDR settings, or environment variables.
- **9 Compatibility Layers:** Supports `larp`, `CNF-Larp`, `LarpCity`, `Larp-AMD`, `VIctory`, `ReVIctory`, `FoxHound`, `darner`, and `VODKA` on Windows (`%LOCALAPPDATA%`) and Linux Wine/Proton prefixes with custom path & `WINEPREFIX` overrides.
- **1-Click Runtime Installers:** Downloads and verifies official GitHub releases for ScriptHook VI, ViceHook, and VISE.
- **PE32+ Safety Inspection & Platform Caveats:** Static import/export checks (`PASS` / `REVIEW` / `REJECT`), automatic `Windows Only` WinRT detection, and quarantined helper `.exe` execution only on explicit user action.
- **Save Backups & Crash Reports:** Automatic pre-launch/pre-restore snapshots, manual backups, and live ScriptHook VI crash report parsing.
- **Cross-Platform Builds:** Native Windows x64 (`setup.exe` + portable `.zip`) and Linux x64 (`.AppImage`, `.deb`, portable `.tar.gz`).
