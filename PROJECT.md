# GameStrike — Project Overview & Engineering Architecture

**GameStrike** (`Gerbzz/GameStrike`) is a first-party **PWDS Strike** desktop game collection workspace and isolated offline HTML5 game player for Windows, Linux, and macOS. It discovers installed titles across major PC store launchers locally without accounts or telemetry, manages custom executables and imported `.html` / `.zip` games, and runs untrusted HTML games inside a dedicated per-game isolated player process.

- **Suite Lane:** Bucket B (`bucket_b` — custom first-party PWDS Strike application; no external upstream fork)
- **Publisher:** PWDS (ProWebDevSolutions)
- **Bundle ID:** `com.pwds.gamestrike`
- **UI Theme:** `pwds-dark-studio` (`#111318` canvas · `#181b22` panels · `#f97316` Strike orange)

---

## Architecture

GameStrike separates trusted library management from untrusted game execution across distinct Rust 2024 binaries (`#![forbid(unsafe_code)]` in the core library):

1. **Trusted Studio Launcher (`gamestrike-launcher`, `src/launcher.rs` + `ui/`)**
   - Built on `tao` + `wry` (WebView2 on Windows, WebKitGTK 4.1 on Linux, WKWebView on macOS).
   - Serves only compile-time bundled assets (`UI_FILES` in `src/launcher.rs`) from the `gamestrikeui` origin under `default-src 'none'; connect-src 'none'` plus memory-safe re-encoded PNG covers (`/cover/<uuid>.png`).
   - Accepts 21 strictly typed JSON IPC commands (`<= 1 KiB`, `deny_unknown_fields`) from its own origin; the frontend never supplies raw file paths, shell commands, or arbitrary URIs.
   - Imported HTML game code is **never** loaded inside the launcher process.

2. **Isolated Per-Game HTML5 Player (`gamestrike-player`, `src/player.rs`)**
   - Spawned as a separate child process beside `gamestrike-launcher` (`gamestrike::sibling_player()`).
   - Serves each game from its own unique origin (`https://gamestrike<uuid>.localhost` on Windows) backed by an isolated per-game browser profile (`profiles/<uuid>`) and exclusive OS lock file (`profiles/<uuid>.lock`), keeping `localStorage`, IndexedDB, and cookies segregated per game.
   - Registers zero IPC handlers, host objects, or user scripts, refuses elevated (high-integrity) execution for imported games, and blocks external navigation, `file://` fetches, popups, downloads, and permission prompts.
   - **Offline mode (default):** Enforces a strict Content-Security-Policy, routes all HTTP/HTTPS/WebSocket traffic (including loopback) to an owned 403 sink-hole proxy, and restricts WebRTC to proxied traffic so UDP cannot leak. Network play requires explicit per-launch consent.

3. **Read-Only Store & Executable Discovery (`src/stores.rs`)**
   - Scans local install manifests and registry records read-only for **Steam**, **Epic Games**, **GOG Galaxy**, **Ubisoft Connect**, **EA app** (best effort), **Battle.net**, and **Microsoft Store / Xbox app**, plus user-added custom programs and shortcuts.
   - Never signs into store accounts, reads credentials/tokens, or writes to store directories. Launches store games strictly via allow-listed URI schemes or direct argument vectors (never through a command shell).
   - Decodes untrusted store/game cover art through memory-safe Rust `image` limits (16 MiB file cap, 8192 px dimension cap, 256 MiB allocator cap), resizes to `600x900`, and re-encodes fresh PNGs.

4. **Native Rust Desktop Engineering Slice (`gamestrike-desktop`, `src/bin/desktop.rs`, `src/native_ui/`, `src/music/`, `crates/gamestrike-audio-core/`)**
   - Independent `native-ui` / `native-music-host` feature tree rendered directly in Rust via `eframe` / `egui-wgpu` 0.36.2 and custom WGSL shaders (`src/native_ui/pwds.wgsl`), with worker-backed catalog services, deterministic framebuffer capture verification (`src/native_capture.rs`), bounded ID3v2/v1 + MP3/WAV/FLAC decoder contracts, and standalone synthetic communication-audio contracts (`crates/gamestrike-audio-core`).

5. **Headless Library CLI (`gamestrike`, `src/main.rs`)**
   - Packaged as `gamestrike-cli.exe` in Windows portable archives so launcher discovery resolves `gamestrike-launcher.exe` unambiguously. Supports `import`, `list`, `rename`, `reset-saves`, `remove [--keep-saves]`, `set-source`, `favorite`, `set-cover`, `undo-cover`, `reset-cover`, `add-program`, `refresh-stores --fixtures`, and `stores`.

---

## 2026 PWDS Strike Dark-Studio UI Modernization

GameStrike implements the unified **2026 PWDS Strike Dark-Studio** desktop design language across both the WebView2 studio workspace (`ui/index.html`, `ui/styles.css`, `ui/app.js`) and the native `egui`/`wgpu` renderer (`src/native_ui/paint.rs`, `src/native_ui/pwds.wgsl`):

- **Palette & WCAG AA Contrast:** Obsidian `#111318` canvas (`--bg-canvas`), `#181b22` structural panels (`--bg-panel`), `#20242e` interactive surfaces (`--bg-surface`), crisp `#f3f5f8` / `#b0b8c6` / `#8b95a7` text hierarchy, and `#f97316` PWDS Strike orange primary accents paired with high-contrast `#0b0d11` obsidian ink (`6.94:1` contrast ratio).
- **Resizable 3-Pane Desktop Workspace:**
  - **Top Command Bar:** Approved GameStrike cartridge mark (`/icon.svg`), PWDS publisher wordmark (`/pwds.svg`), live collection breadcrumb & count, `Ctrl+F` search input, sort cycle (`Recent`, `Title A–Z`, `Title Z–A`, `Newest`), `Grid | List` layout toggle (`G`), `Inspector` toggle (`]`), `Scan stores` (`R`), and primary `+ Add game` (`Ctrl+O`) button.
  - **Left Navigation Rail:** Dynamic collection filters (`All games`, `Recently played`, `Favorites`, active store catalogs, `HTML games`, user source tags, `Hidden`) plus pinned utility actions (`Add game or program…`, `Store scanners`, `Preferences`, `Quit`).
  - **Center Collection Canvas:** Responsive `3:4` poster grid (with top-right status/favorite badges that never collide with card titles, plus procedural canvas box art via `ui/covers.js` when no cover image exists) and compact `56px` row list view, with draggable & keyboard-accessible vertical splitters.
  - **Right Live Game Inspector:** Selected game cover hero, origin/isolation status pills, primary launch CTA (`Play offline` or `Launch via <Store>`), `With network…`, `Open folder`, `Favorite`, `Manage…`, runtime telemetry (`Platform`/`Format`, `Plays`, `Last played`, `Save profile`, `Location`), and quick actions (`Set cover…`, `Rename`, `Clear saves…`, `Hide`, `Remove…`).
  - **Bottom Status & Input Bar:** Selected title status summary and adaptive keyboard (`Enter`, `Esc`, `Tab`, `S`, `I`) / standard controller (`A`, `B`, `X`, `Y`, `≡`) prompts.

---

## Data & Storage Locations

GameStrike stores library manifests, re-encoded covers, store catalog cache, and per-game browser profiles locally:

| Platform | Default Library Root |
| --- | --- |
| Windows | `%LOCALAPPDATA%\GameStrike\Library` |
| Linux | `$XDG_DATA_HOME/gamestrike/library` (fallback `~/.local/share/gamestrike/library`) |
| macOS | `~/Library/Application Support/GameStrike/Library` |

Pass `--library <DIRECTORY>` to `gamestrike-launcher`, `gamestrike-player`, `gamestrike-desktop`, or `gamestrike` (`gamestrike-cli`) to operate against an isolated directory.

---

## Local Development & Verification

### Prerequisites
- **Rust:** Stable toolchain with Rust 2024 edition support (`1.96+`)
- **Node.js:** Node 20+ (runs zero-dependency `node:test` frontend unit suites and syntax checks)
- **Windows:** MSVC Build Tools + WebView2 Runtime (preinstalled on Windows 11)

### Frontend & Contract Checks (No Rust Compile Required)
```powershell
# JavaScript syntax validation across all UI and fixture scripts
Get-ChildItem ui\*.js, ui\*.cjs, scripts\*.cjs | ForEach-Object { node --check $_.FullName }

# 56+ Node unit tests (filtering, natural sort, gamepad edges, WebGL fallback, startup, audio cues, WCAG tokens)
$tests = @(Get-ChildItem ui\*.test.cjs | ForEach-Object { $_.FullName })
node --test @tests

# Pure PowerShell native capture metadata contracts
powershell -ExecutionPolicy Bypass -File .\scripts\native-capture-contract.tests.ps1
```

### Rust Checks & Release Builds
```powershell
cargo fmt --all -- --check
cargo fmt --manifest-path crates/gamestrike-audio-core/Cargo.toml -- --check
cargo clippy --locked --features launcher --all-targets -- -D warnings
cargo test --manifest-path crates/gamestrike-audio-core/Cargo.toml --locked
cargo test --locked --features launcher

# Build primary Windows launcher, isolated HTML player, and CLI
cargo build --locked --release --features launcher --bins

# Build optional native eframe/egui/wgpu desktop binary
cargo build --locked --release --no-default-features --features native-music-host --bin gamestrike-desktop
```

---

## Windows Release Packaging

Automated Windows x64 release packaging lives in [`.github/workflows/release-windows.yml`](.github/workflows/release-windows.yml) and runs on `windows-latest` via `workflow_dispatch` or `v*` tags:

1. Validates JS syntax, all `ui/*.test.cjs` unit suites, PowerShell capture contracts, `rustfmt`, and Rust unit tests (`gamestrike-audio-core`, `launcher`, and `native-ui`).
2. Compiles x64 MSVC release binaries (`gamestrike-launcher.exe`, `gamestrike-player.exe`, `gamestrike-desktop.exe`, and `gamestrike.exe` staged as `gamestrike-cli.exe`), verifies `0x8664` PE headers, and runs a headless CLI import/list smoke test.
3. Packages `GameStrike-windows-x64.zip` alongside `build-manifest.json` and `SHA256SUMS.txt`, verifies flat root extraction, uploads the workflow artifact, and publishes a GitHub Release automatically on `v*` tags.
