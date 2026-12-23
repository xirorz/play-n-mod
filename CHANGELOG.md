# Changelog

Each tagged release (`v*`) automatically publishes its matching section from this file as the GitHub Release description.

## v0.1.5

### Compatibility layer launch fix

Play 'n' Mod could stage mods for Vodka and start LarpCity instead. Desktop and command-line launches now use the launcher configured for the selected layer. The launch preview shows the same command.

### After updating

Check the launcher command in Paths & Runtime for each layer you use. If you previously used a global command for Vodka, select Vodka and save its command there once. LarpCity keeps the legacy default. A missing launcher or a changed selection stops the launch before staging.

Switching layers can show different saves. This update leaves your saves in place.

## v0.1.4

### Why this release
Adds full drag-and-drop mod importing directly inside the desktop app, an explicit override flow for flagged `.asi` / archive imports, and fixes Windows backslash ZIP archives that previously triggered false path-traversal rejections.

### What changed
- **Drag-and-drop mod importing:** Drop `.zip`, `.asi`, `.dll`, or `.luau` mod files directly onto **My Mods** (powered by native Tauri drag-and-drop events and backend file import endpoints).
- **Import-anyway override:** Allows explicitly confirming imports when static vetting flags a package with warnings or non-critical issues.
- **Windows backslash ZIP compatibility:** Normalizes Windows-created archive directory entries ending with `\` and skips bundled `third_party/` helper folders cleanly so community packs (such as Real Garages VI) import without false `ZIP_PATH_TRAVERSAL` errors.

## v0.1.3

### Why this release
Launching Proton / `umu-run` (or any system Python tool) from the Linux `.AppImage` failed with exit code `1` (`Fatal Python error: Failed to import encodings module`) because AppImage's `AppRun` leaked `PYTHONHOME`, `PYTHONPATH`, `LD_LIBRARY_PATH`, and `GTK_*` pointing into `/tmp/.mount_*` into child processes.

### What changed
- **Scrubbed AppImage runtime env pollution:** Cleared AppImage `/tmp/.mount_*` variables (`PYTHONHOME`, `PYTHONPATH`, `LD_LIBRARY_PATH`, `PATH` mount prefixes, `GTK_*`, `QT_*`, `XDG_DATA_DIRS`, `APPDIR`, `APPIMAGE`) in both the Tauri desktop launcher (`main.rs`) and Node backend (`buildCleanChildEnv`) before spawning game launchers, folder openers, and browser links.
- **Verified against poisoned AppImage env:** Added unit tests (`buildCleanChildEnv`) and live `.AppImage` verification confirming `python3` / `umu-run` / `launch-desktop.sh --print-env` receive a clean host environment.

## v0.1.2

### Why this release
In `v0.1.0` and `v0.1.1`, the bundled installers (Linux `.AppImage`, `.deb`, and Windows NSIS `.exe`) flattened the embedded `resources/` directory (`resources/**/*`), preventing the desktop launcher from finding `resources/runtime/node` and `resources/dist/index.html` and causing a connection-refused error on `127.0.0.1:4175`. This release fixes standalone packaging across all platforms and tests the built `.AppImage` end-to-end.

### What changed
- **Fixed standalone installer packaging (`.AppImage`, `.deb`, Windows NSIS `.exe`):** Switched `tauri.release.conf.json` to Tauri v2 array resource mapping (`["resources/"]`) so nested folders (`resources/runtime/node[.exe]`, `resources/server.mjs`, `resources/dist/assets/*`) are preserved inside every release package.
- **Hardened AppImage / standalone discovery & logging:** Added native `app.path().resource_dir()`, `APPDIR`/`APPIMAGE` path resolution, and `daemon.log` backend startup logging in the desktop launcher.
- **Added Support on Ko-fi link:** Added a **Support on Ko-fi** (`https://ko-fi.com/xirorz`) button at the bottom of the sidebar and in `README.md`, opening cleanly in your system browser via `POST /api/open-url`.
- **README walkthrough & automated release notes:** Added full 5-screen feature walkthrough screenshots to `README.md` and automated GitHub Release descriptions from `CHANGELOG.md`.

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
