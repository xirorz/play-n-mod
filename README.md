# Play 'n' Mod

Cross-platform (**Windows** & **Linux / Wine / Proton**) local mod manager, PE32+ static safety inspector, and non-intrusive apply-on-launch runner.

> **Trademark & copyright safe:** Play 'n' Mod is strictly a local staging tool. It contains and distributes **zero** copyrighted game assets, `.rpf` archives, proprietary executables, or third-party mods.

---

## Key Features

- **Direct Launcher Philosophy (Never Intercepts):** Stages enabled mods into your active compatibility layer before launch and directly invokes your configured launcher without injecting `WINEDLLOVERRIDES`, extra CLI flags, or proxy DLLs.
- **Multi-Layer Compatibility Registry:** Zero-assumption support for 9 compatibility layers (`larp`, `CNF-Larp`, `LarpCity`, `Larp-AMD`, `VIctory`, `ReVIctory`, `FoxHound`, `darner`, `VODKA`) on both Windows (`%LOCALAPPDATA%`) and Linux Wine/Proton prefixes, with explicit per-layer overrides and `WINEPREFIX` fields.
- **Clean Archive & Script Importing:** Imports local `.zip`, `.asi`, `.dll`, `.lua`, `.luau`, `.ini`, and `.json` files into an isolated SHA-256-verified library, routing `.luau` scripts to `vise/scripts/` and plugins/configs safely without touching user `.ini` edits on rescan or restage.
- **Static PE32+ Inspection & Platform Caveats:** Inspects `.asi` / `.dll` imports/exports locally, blocks high-risk binaries (`REJECT`) from staging, flags WinRT dependencies (`Windows Only`) cleanly, and quarantines standalone `.exe` companion helper tools so they run only on explicit user confirmation.
- **Non-Destructive Toggle Staging & Dry-Run:** Preview exact `copy`, `sync-core`, `svg-to-png`, `preserve-user-ini`, `remove`, `restore`, and `preserve-core` actions before any disk write, with optional auto-revert when the game exits.
- **Save Backups & Crash Reports:** Automatic `pre-launch-auto` save snapshots, manual labeled backups, safe one-click restore (auto-creating a `pre-restore-auto` snapshot first), and live ScriptHook VI crash report parsing.
- **Steam / Default Launcher CLI Mode:** Run `play-n-mod --launch` (or `--apply` / `--revert`) headlessly as a Steam non-Steam game or desktop shortcut.

---

## App Walkthrough

### 1. My Mods (Everyday Home Screen)
![My Mods](docs/screenshots/my-mods.png)

- **Managed Mod Library:** Import local `.zip`, `.asi`, `.lua`, or `.luau` mods into an isolated library, toggle each mod on/off for the active profile, and inspect safety badges (`PASS` / `REVIEW` / `REJECT`) and platform tags (`Windows Only`, `Proton Override Active`).
- **One-Click Launch:** Clicking **Launch Game** in the top bar automatically snapshots your saves (if needed), stages only the checked mods into your selected compatibility layer, invokes your launcher directly, and auto-reverts staged files when the game exits.
- **Detected in Active Game Folder:** Read-only PE scan of `.asi` plugins and loader DLLs already inside your game/runner folders, with an optional import/export inspector.

---

### 2. Staging & Launch (Under-the-Hood Preview & Manual Controls)
![Staging & Launch](docs/screenshots/staging-launch.png)

You do **not** need to visit this tab for normal play (**Launch Game** in the top bar handles staging automatically). It gives you full visibility and manual control when you want it:
- **Staging Mode (`copy` vs `symlink`):** Choose `copy` *(default, safest on Proton and across drives)* or `symlink` *(avoids duplicating large asset packs)*.
- **Manual Actions:** **Stage Enabled Mods Now** lets you write checked mods without launching through Play 'n' Mod (useful if you launch directly from Steam or a script); **Unstage Scripts (Keep Core)** and **Full Revert** clean staged files back out on demand.
- **Planned Staging Operations & Cleanup Tables:** A live dry-run preview showing every exact file copy, SVG→PNG auto-raster, `.ini` preservation, or cleanup operation alongside its SHA-256 before anything touches your drive.
- **Apply-on-Launch CLI:** Ready-to-copy **Linux Bash** and **Windows CMD** snippets (`play-n-mod --apply` / `--revert`) plus the **Auto-revert on exit** toggle.

---

### 3. Save Backups
![Save Backups](docs/screenshots/save-backups.png)

- **Automatic & Manual Snapshots:** Play 'n' Mod automatically snapshots your save folder before launching with save-touching mods, and lets you create labeled manual backups anytime.
- **Safe One-Click Restore:** Clicking **Restore…** automatically takes a `pre-restore-auto` safety snapshot of your current saves before restoring an older backup, or click **Open folder** to inspect the files directly.

---

### 4. Crash Reports
![Crash Reports](docs/screenshots/crash-reports.png)

- **Live `shvi/crashes/` Reader:** New installs start empty (`0` reports). Whenever ScriptHook VI records a real crash, Play 'n' Mod parses it automatically here — highlighting the faulting module (e.g. a `.asi` plugin or game address), loaded plugins, and full stack trace so you can tell which mod caused an issue and share accurate details with mod authors.

---

### 5. Paths & Runtime
![Paths & Runtime](docs/screenshots/paths-runtime.png)

- **Launcher Command & Lifecycle:** Point directly to your launcher executable or script (`launch-desktop.sh`, `larp.exe`, etc.) — Play 'n' Mod never intercepts flags or injects hidden environment variables.
- **Loader Runtimes (1-Click Official Installers):** Install or reinstall **ScriptHook VI**, **ViceHook**, and **VISE** directly from their official GitHub releases with SHA-256 verification. On Linux/Proton, Play 'n' Mod also manages the required `xinput1_4` `user.reg` override for VISE and surfaces a clear status pill + 1-click **Enable Override** button if it's ever missing.
- **Default Desktop / Steam Launcher & Multi-Layer Registry:** Shows the exact `--launch` command for Steam non-Steam game shortcuts and lets you configure custom paths or Linux `WINEPREFIX` overrides for all 9 supported compatibility layers.

---

## Downloads (Windows & Linux)

Prebuilt installers and portable archives are published automatically via GitHub Actions on the **[Releases](../../releases)** page:

- **Windows (x64):**
  - `Play 'n' Mod_<version>_x64-setup.exe` (NSIS installer)
  - `Play-n-Mod-<version>-windows-x64-portable.zip` (portable archive)
- **Linux (x64):**
  - `Play 'n' Mod_<version>_amd64.AppImage` (portable AppImage)
  - `Play 'n' Mod_<version>_amd64.deb` (Debian / Ubuntu package)
  - `Play-n-Mod-<version>-linux-x64-portable.tar.gz` (portable binary + standalone runtime)

Verify downloads against `SHA256SUMS-windows.txt` / `SHA256SUMS-linux.txt` attached to each release.

---

## Build From Source

### Prerequisites

- **Node.js** 22+ & **pnpm** 10+
- **Rust toolchain** (`rustup` / `cargo` stable) for the Tauri v2 desktop wrapper
- **Linux desktop dependencies (if building Tauri on Linux):** `libwebkit2gtk-4.1-dev`, `libappindicator3-dev`, `librsvg2-dev`, `patchelf`, `libssl-dev`

### Commands

```bash
pnpm install
pnpm build       # Builds @vicedock/core, frontend dist/, and bundled server.mjs
pnpm typecheck
pnpm test

# Optional: build native desktop binary
cd apps/manager/src-tauri
cargo build --release
# Output binary:
#   Linux:   apps/manager/src-tauri/target/release/play-n-mod
#   Windows: apps/manager/src-tauri/target/release/play-n-mod.exe
```

---

## Support

If Play 'n' Mod helps you out and you'd like to show some love: [Support on Ko-fi](https://ko-fi.com/xirorz)

---

## License

[MIT](LICENSE)
