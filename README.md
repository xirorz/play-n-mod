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

## License

[MIT](LICENSE)
