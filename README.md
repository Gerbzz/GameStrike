<p align="center">
  <a href="https://gerbzz.github.io/GameStrike/"><strong>GameStrike website</strong></a>
  &nbsp; · &nbsp; <a href="https://github.com/Gerbzz/GameStrike/releases/latest">Windows download</a>
  &nbsp; · &nbsp; <a href="https://gerbzz.github.io/GameStrike/#ch-timeline">Gallery</a>
</p>

<p align="center">
  <img src="assets/branding/GameStrike.png" alt="Approved GameStrike v2 PWDS Strike logo" width="128" height="128" />
</p>

<h1 align="center">GameStrike</h1>

<p align="center">
  <strong>One local desktop launcher for your PC store games, custom programs, and offline HTML5 games.</strong>
</p>

<p align="center">
  Rust 2024 &nbsp; · &nbsp; Windows x64, Linux &amp; macOS &nbsp; · &nbsp; <a href="https://github.com/Gerbzz/GameStrike/actions/workflows/cross-platform.yml">Cross-platform CI</a> &nbsp; · &nbsp; <a href="https://github.com/Gerbzz/GameStrike/actions/workflows/release-windows.yml">Windows releases</a> &nbsp; · &nbsp; <a href="docs/PLAYER_SECURITY.md">Player security</a>
</p>

<p align="center">
  <a href="https://gerbzz.github.io/GameStrike/"><img src="docs/assets/gamestrike-library.png" width="100%" alt="GameStrike Game Collection dashboard showing store filters, illustrated and cached game covers, and keyboard/controller prompts" /></a>
</p>

> [!IMPORTANT]
> **Imported HTML games are untrusted code.** Offline mode blocks their network traffic at the browser layer (strict CSP, owned 403 loopback sink-hole proxy, and WebRTC policy), but `gamestrike-player` is **not** an operating-system sandbox. Review [Limitations](#limitations) and [docs/PLAYER_SECURITY.md](docs/PLAYER_SECURITY.md) before running untrusted games.

## Quick start

<p align="center">
  <img src="docs/assets/gamestrike-overview.svg" alt="Scan Stores locally without logins, Play Offline in an isolated player window, and keep Local Saves separate per game." width="100%" />
</p>

1. Download the [latest Windows x64 portable ZIP](https://github.com/Gerbzz/GameStrike/releases/latest) (`GameStrike-windows-x64.zip`), verify its SHA-256 hash against `SHA256SUMS.txt`, extract it, and open `gamestrike-launcher.exe`. (Or build from source on Windows, Linux, or macOS — see [Build and verify](#development).)
2. **Scan PC stores without signing in:** GameStrike reads local install manifests read-only for **Steam**, **Epic Games**, **GOG Galaxy**, **Ubisoft Connect**, the **EA app** (best effort), **Battle.net**, and the **Microsoft Store / Xbox app**. No store accounts, passwords, or writes to store folders.
3. **Import local HTML5 games or programs:** Press <kbd>Ctrl+O</kbd> or click **Add game** to import a single `.html`/`.htm` file, a `.zip` archive (with `index.html` at root or inside one wrapper folder), or any custom executable/shortcut.
4. **Play offline with per-game saves:** Imported HTML games open in a separate `gamestrike-player` process with its own browser origin and profile folder (`localStorage`, IndexedDB, cookies). Choose **Play with network…** only for games you trust; focus always starts on **Go back**.

## Explore the workspace

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/assets/gamestrike-detail.png"><img src="docs/assets/gamestrike-detail.png" width="100%" alt="GameStrike detail view for an imported HTML game with offline/network launch actions, custom cover controls, and metadata" /></a>
      <br/><strong>Game details &amp; cover pipeline</strong><br/>
      Launch offline or with network consent, customize covers (decoded by memory-safe Rust <code>image</code> limits and re-encoded as PNGs), rename, tag sources, or manage saves.
    </td>
    <td width="50%" valign="top">
      <a href="docs/assets/gamestrike-stores.png"><img src="docs/assets/gamestrike-stores.png" width="100%" alt="Store Libraries settings overlay toggling read-only discovery across seven PC stores and custom programs" /></a>
      <br/><strong>Read-only store discovery</strong><br/>
      Enable or disable individual PC store scanners in Settings. Uninstalled games never erase your favorites, custom covers, renames, or play counts.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/assets/gamestrike-network-consent.png"><img src="docs/assets/gamestrike-network-consent.png" width="100%" alt="Network Access consent dialog asking before permitting an HTML game to reach the network, with Go Back focused" /></a>
      <br/><strong>Explicit network consent</strong><br/>
      Offline mode is always the default and reports blocked game requests on exit. Network access prompts every time with focus safely on <strong>Go back</strong>.
    </td>
    <td width="50%" valign="top">
      <a href="docs/assets/gamestrike-saves.png"><img src="docs/assets/gamestrike-saves.png" width="100%" alt="Per-game save management showing localStorage, IndexedDB, and cookies isolation with clear saves and remove controls" /></a>
      <br/><strong>Per-game save profiles</strong><br/>
      Each game runs on a unique origin with an exclusive OS lock file. Remove a game with <code>--keep-saves</code> and re-importing the same file restores its saves.
    </td>
  </tr>
  <tr>
    <td colspan="2" valign="top">
      <a href="docs/assets/gamestrike-native-library.png"><img src="docs/assets/gamestrike-native-library.png" width="100%" alt="Native Rust gamestrike-desktop PWDS collection rendered via eframe/egui-wgpu with 12 owned synthetic fixtures" /></a>
      <br/><strong>Native Rust desktop shell (<code>gamestrike-desktop</code>)</strong><br/>
      Native <code>eframe</code>/<code>egui-wgpu</code> + WGSL PWDS Strike Dark-Studio shell with Games library browsing and real local Music queue playback (Symphonia WAV/MP3/FLAC decoder + Windows CPAL output). The primary shipping launcher is <code>gamestrike-launcher</code>.
    </td>
  </tr>
</table>

<p align="center">
  <a href="https://gerbzz.github.io/GameStrike/#ch-timeline">Open the interactive gallery &amp; module index on the GameStrike website</a>
</p>

## What works today

- **7 PC store scanners + custom programs:** Steam (Windows, Linux, macOS), Epic Games, GOG Galaxy, Ubisoft Connect, EA app (best effort), Battle.net, and Microsoft Store / Xbox app (Windows), plus custom executables, shortcuts, app bundles, and `.desktop` entries. Store games launch strictly via allow-listed URI schemes or direct argument vectors (never through a shell).
- **PWDS Strike Dark-Studio & Light-Studio workspace:** Instant-boot resizable 3-pane desktop layout (`Grid` / `List`, live right inspector with slide-over drawer at narrow widths, `Ctrl+F` search, sort cycle, grouped Platforms & Sources rail, collection mix bar, favorites, source tags, hidden titles, drag-and-drop file import, full `Tab`/`Shift+Tab` keyboard navigation, `?` shortcut sheet, standard gamepad input, and runtime-synthesized Web Audio UI cues).
- **Hardened HTML5 / ZIP import:** Single `.html`/`.htm` files or `.zip` archives (root or single wrapper folder). Rejects zip-slip traversal, absolute/drive paths, Windows device names, symlinks, case-insensitive duplicates, ambiguous entry points, zip bombs, and corrupt archives; publishes atomically.
- **Process & origin isolation:** `gamestrike-launcher` serves only compile-time bundled UI files under `default-src 'none'` and accepts 21 strictly typed JSON commands (`<= 1 KiB`, `deny_unknown_fields`). `gamestrike-player` runs as a separate child process with zero host IPC, per-game origin and profile folder, strict CSP, owned 403 loopback sink-hole proxy, blocked non-proxied WebRTC UDP, and refusal of elevated (high-integrity) execution.
- **Headless CLI (`gamestrike` / `gamestrike-cli`):** `import`, `list`, `rename`, `reset-saves`, `remove [--keep-saves]`, `set-source`, `favorite`, `set-cover`, `undo-cover`, `reset-cover`, `add-program`, `refresh-stores --fixtures`, and `stores`.

## Platforms & isolation evidence

Only platforms built and tested in [cross-platform CI](https://github.com/Gerbzz/GameStrike/actions/workflows/cross-platform.yml) — including the real loopback TCP/UDP isolation test (`tests/player_isolation.rs`) — count as verified. See [docs/PLAYER_SECURITY.md](docs/PLAYER_SECURITY.md#per-platform-implementation) for per-OS implementation details and measurements.

| Platform | Engine | Status | Default library path |
| --- | --- | --- | --- |
| Windows 10/11 x64 | WebView2 | **Supported** | `%LOCALAPPDATA%\GameStrike\Library` |
| Linux x64 | WebKitGTK 4.1 | **Supported** (CI under Xvfb) | `$XDG_DATA_HOME/gamestrike/library` (`~/.local/share/gamestrike/library`) |
| macOS 14+ | WKWebView | **Supported** (CI on Apple silicon) | `~/Library/Application Support/GameStrike/Library` |

## Development

<details>
<summary><strong>Workspace guide</strong> · Four Rust binaries, audio contract crate, and studio UI</summary>

| Component | Path | What it does |
| --- | --- | --- |
| Core library & importer | [`src/lib.rs`](src/lib.rs) | `#![forbid(unsafe_code)]` library catalog, hardened HTML/ZIP validation, atomic publishing, and memory-safe cover decoding/re-encoding. |
| Studio launcher | [`src/launcher.rs`](src/launcher.rs) & [`ui/`](ui/) | Trusted `tao` + `wry` desktop shell serving compile-time bundled UI assets and 21 typed JSON IPC commands. |
| Isolated HTML5 player | [`src/player.rs`](src/player.rs) | Dedicated child process per game with unique origin, profile lock, strict CSP, owned 403 sink-hole proxy, and zero host IPC. |
| Store library scanners | [`src/stores.rs`](src/stores.rs) | Read-only local manifest/registry parsers for Steam, Epic, GOG, Ubisoft, EA, Battle.net, and Microsoft Store plus allow-listed launching. |
| Headless CLI | [`src/main.rs`](src/main.rs) | Scriptable library management packaged as `gamestrike-cli.exe` in Windows release ZIPs. |
| Native desktop slice | [`src/bin/desktop.rs`](src/bin/desktop.rs), [`src/native_ui/`](src/native_ui/), [`src/music/`](src/music/) | Optional `native-ui` / `native-music-host` Rust `eframe`/`egui-wgpu` renderer, WGSL shaders, framebuffer capture contracts, and bounded MP3/WAV/FLAC decoder contracts. |
| Audio contracts crate | [`crates/gamestrike-audio-core`](crates/gamestrike-audio-core) | Standalone safe Rust synthetic communication-audio lifecycle, endpoint, and signal contracts. |
| Architecture & security docs | [`PROJECT.md`](PROJECT.md), [`docs/PLAYER_SECURITY.md`](docs/PLAYER_SECURITY.md), [`docs/LAUNCHER_UI.md`](docs/LAUNCHER_UI.md) | Detailed trust boundaries, per-OS isolation measurements, IPC schema, and store support matrix. |

</details>

<details>
<summary><strong>Build, test, and verify downloads</strong></summary>

**Prerequisites:** Stable Rust with edition 2024 support (`1.96+`), Node.js 20+ (for UI unit tests), plus OS WebView headers (Windows: MSVC Build Tools + WebView2 Runtime; Debian/Ubuntu: `libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev`; Fedora: `webkit2gtk4.1-devel gtk3-devel libsoup3-devel`; macOS 14+: Xcode Command Line Tools).

```powershell
# Verify branding assets and provenance
py -3 scripts/verify_branding.py --root .

# Frontend syntax & 56+ Node unit tests
Get-ChildItem ui\*.js, ui\*.cjs, scripts\*.cjs | ForEach-Object { node --check $_.FullName }
$tests = @(Get-ChildItem ui\*.test.cjs | ForEach-Object { $_.FullName })
node --test @tests

# Rust formatting, lint, and unit suites
cargo fmt --all -- --check
cargo fmt --manifest-path crates/gamestrike-audio-core/Cargo.toml -- --check
cargo clippy --locked --features launcher --all-targets -- -D warnings
cargo test --manifest-path crates/gamestrike-audio-core/Cargo.toml --locked
cargo test --locked --features launcher

# Real-player loopback TCP/UDP isolation test (prefix with `xvfb-run -a` on headless Linux)
cargo test --locked --features launcher --test player_isolation -- --ignored --nocapture

# Build launcher, isolated player, CLI, and optional native desktop binary
cargo build --locked --release --features launcher --bins
cargo build --locked --release --no-default-features --features native-music-host --bin gamestrike-desktop
```

**Verify a Windows release download (PowerShell):**

```powershell
Get-FileHash .\GameStrike-windows-x64.zip -Algorithm SHA256
```

Compare the output against `SHA256SUMS.txt` or `build-manifest.json` from the same GitHub Release. Automated Windows x64 builds run via [`.github/workflows/release-windows.yml`](.github/workflows/release-windows.yml) with PE x64 header checks, `verify_branding.py` PE icon checks, and optional Azure Artifact Signing.

</details>

## Limitations

<details>
<summary><strong>Known limitations &amp; native Rust rewrite status</strong></summary>

- **Store detection:** Parsers run in CI on Windows, Linux, and macOS against synthetic fixtures; only Steam (and an empty Ubisoft Connect install) has been exercised on a real Windows install so far. EA detection is best effort (its own catalog is encrypted), unknown Battle.net products open Battle.net directly, and Microsoft Store games without `MicrosoftGame.config` are skipped.
- **Not an OS sandbox:** `gamestrike-player` is an ordinary user-level process (no AppContainer, bubblewrap, or App Sandbox). WebView2 still defines `window.chrome.webview` in game pages (with no host handler or objects registered). In network mode, runtime requests for the game's origin outside the custom protocol resolve to `localhost:443`.
- **Platform caveats:** On Linux and macOS, WebRTC is disabled in both offline and network mode; macOS requires macOS 14+ for per-game `WKWebsiteDataStore` profiles (stored outside the library folder, so library "game data" size shows `0`). On Windows, WebView2 helper processes can briefly hold profile files after exit, so clearing saves or removing a game retries for up to 5 seconds.
- **Native Rust desktop shell:** `gamestrike-desktop` (`eframe`/`egui-wgpu`) provides native Games collection browsing and local Music queue/playlist management with Windows CPAL/Symphonia playback (`--features native-music-host`), while full settings, store toggles, and HTML player isolation live in the primary `gamestrike-launcher`. See [docs/NATIVE_DESKTOP.md](docs/NATIVE_DESKTOP.md).

</details>

## Credits and license

GameStrike is published by [PWDS (ProWebDevSolutions)](https://prowebdevsolutions.com). The geometric GameStrike mark and v2 PWDS Strike icon are original artwork for this project. The PWDS logos in `assets/branding` are official PWDS assets and are not covered by any open-source license. GameStrike uses no Microsoft, Valve, Epic, or console maker logos, artwork, sounds, or fonts, and is not affiliated with or endorsed by any store or platform holder; Xbox is a trademark of Microsoft Corporation.

The launcher bundles the self-hosted fonts [IBM Plex Sans](https://fonts.google.com/specimen/IBM+Plex+Sans), [Archivo](https://fonts.google.com/specimen/Archivo), and [JetBrains Mono](https://fonts.google.com/specimen/JetBrains+Mono) (SIL Open Font License 1.1), and the native desktop shell embeds derived OFL fonts from Nova Square and Rajdhani; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for details. Built with [Wry](https://github.com/tauri-apps/wry) and [Tao](https://github.com/tauri-apps/tao) (Apache-2.0/MIT), [webview2-com](https://github.com/wravery/webview2-rs) (MIT), [zip](https://github.com/zip-rs/zip2) (MIT), and [serde](https://serde.rs) (Apache-2.0/MIT).

No license file has been chosen for GameStrike's own code yet; until one is added, all rights are reserved by the author. Other [PWDS Strike apps](https://github.com/Gerbzz?tab=repositories&q=Strike) follow the same suite design.
