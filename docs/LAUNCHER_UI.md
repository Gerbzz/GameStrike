# GameStrike launcher

`gamestrike-launcher` is a Tao/Wry window that shows only bundled files from `ui/`. Imported game HTML never loads in it. Besides HTML games, it lists the games installed with other store launchers and programs the player adds, and starts them through their own launchers (see [Store libraries](#store-libraries)).

## Trusted surface

The fixed `gamestrikeui` origin serves only the files in the `UI_FILES` table in `src/launcher.rs`: `index.html` (also at `/`), `style-gate.js`, `app.js`, `core.js`, `covers.js`, `ui-sounds.js`, `styles.css`, the GameStrike mark, the PWDS publisher logo, and the self-hosted Archivo, IBM Plex Sans, and JetBrains Mono variable WOFF2 fonts under `/fonts/`. It also serves `/cover/<game uuid>.png`, but only for a valid game ID, and only as a regular PNG file of at most 8 MiB that GameStrike itself encoded into that game's library folder (`games/<id>/` for HTML games, `stores/<id>/` for store games). Every response carries `default-src 'none'` with only `'self'` scripts, styles, images, and fonts, plus `connect-src 'none'`, `nosniff`, and `no-store`. Navigation is limited to this origin; new windows, downloads, devtools, and the default context menu are disabled. A test checks that every file in the table is served and that every ES module import resolves to a file in it.

The page can send only these IPC messages, as JSON of at most 1 KiB from the exact UI origin:

| Message | Rust action |
| --- | --- |
| `ready` | Send the library scan |
| `pick_and_import` | Open the native file picker; the page never supplies a path |
| `launch_game {id, network}` | Validate the UUID and start `gamestrike-player --offline` or `--allow-network`; refused while another game is open |
| `rename_game {id, title}` | Rename after trimming and length checks |
| `reset_saves {id}` | Delete that game's browser data |
| `remove_game {id, keep_saves}` | Remove the game's copy, optionally keeping saves |
| `pick_cover {id}` | Open the native image picker, then decode, scale, and store the cover (see below); the page never supplies a path |
| `undo_cover {id}` / `reset_cover {id}` | Bring back the previous custom cover, or return to the automatic one (the custom one is kept for Undo) |
| `set_favorite {id, favorite}` | Mark or unmark a favorite |
| `set_source {id, source}` | Set the player's note of where the game came from (1 to 32 characters; empty clears it) |
| `refresh_stores` | Rescan the store libraries in the background (ignored while a rescan runs) |
| `launch_store_game {id}` | Start a store game or custom program by ID; what to start comes only from GameStrike's own catalog and is checked again (see below) |
| `open_install_folder {id}` | Open the game's install folder, as recorded by the scan, in the system file manager |
| `add_program` | Open the native picker for a program, shortcut, or app; the page never supplies a path |
| `set_program {id, args}` | Set a custom program's arguments (at most 600 characters, split into a list by GameStrike) |
| `pick_working_folder {id}` | Open the native folder picker for a custom program's working folder |
| `remove_program {id}` | Forget a custom program (the program itself is not touched) |
| `set_hidden {id, hidden}` | Hide or show a store game |
| `set_store_enabled {store, enabled}` | Turn a store's scanning and listing on or off |
| `quit` | Close the launcher, refused while a game is open |

`rename_game`, `pick_cover`, `undo_cover`, `reset_cover`, and `set_favorite` also work for store games; a rename there only changes GameStrike's title, and an empty name goes back to the store's.

Unknown message types and unknown fields are rejected. Game titles and sources reach the page as JSON and are rendered with `textContent`.

## Store libraries

GameStrike finds the games other launchers have installed on this computer and lists them beside HTML games. Detection is **read-only and local**: it reads each launcher's own install records, never signs in, never reads store credentials, tokens, or cookies, never uses the network, and never writes to a store's folders or registry keys.

| Store | Where GameStrike looks | How the game starts | Platforms |
| --- | --- | --- | --- |
| Steam | The Steam folder (registry `SteamPath` on Windows; `~/.steam/steam`, `~/.local/share/Steam`, or the Flatpak folder on Linux; `~/Library/Application Support/Steam` on macOS), every library in `steamapps/libraryfolders.vdf` (current and older formats), and each `appmanifest_*.acf` with the installed flag (`StateFlags` bit 4). Redistributables, runtimes, and Proton are skipped. Cover: Steam's own `appcache/librarycache` art, in this order: the per-app portrait `<appid>/library_600x900*.jpg` (also one folder deeper), the per-app `<appid>/library_capsule.jpg` that newer clients write instead, the older flat `<appid>_library_600x900.jpg`; for apps with no portrait art, a portrait GameStrike composes from the wide `library_hero.jpg` with `logo.png` on it, else the wide `library_header.jpg` letterboxed over a blurred copy of itself; else a drawn cover. | `steam://rungameid/<appid>` | Windows, Linux, macOS |
| Epic Games | `%ProgramData%\Epic\EpicGamesLauncher\Data\Manifests\*.item` (JSON). Add-ons, engines, and incomplete installs are skipped. | `com.epicgames.launcher://apps/<namespace>%3A<catalogItemId>%3A<AppName>?action=launch&silent=true` (the form Playnite's Epic plugin uses), or the AppName form when the catalog IDs are missing | Windows |
| GOG Galaxy | `HKLM\SOFTWARE\WOW6432Node\GOG.com\Games\<id>` (`gameName`, `path`, `exe`); add-ons (`dependsOn`) are skipped | `GalaxyClient.exe /command=runGame /gameId=<id> /path=<folder>` when Galaxy is installed, else the game's own program with its `launchParam` and working folder | Windows |
| Ubisoft Connect | `HKLM\SOFTWARE\WOW6432Node\Ubisoft\Launcher\Installs\<id>` (`InstallDir`); the title from the `Uplay Install <id>` uninstall entry, else the folder name | `uplay://launch/<id>/0` | Windows |
| EA app | **Best effort.** The EA app keeps its install list encrypted, so GameStrike reads the registry keys EA games write (`EA Games`, `Electronic Arts`, and uninstall entries published by Electronic Arts) and each game's `__Installer\installerdata.xml` for its content IDs. Games without a content ID are skipped. | `origin2://game/launch?offerIds=<ids>&autoDownload=1`, which the EA app handles | Windows |
| Battle.net | Uninstall entries published by Blizzard Entertainment; the product comes from `--uid=` in the uninstall command | `Battle.net.exe --exec="launch <code>"` for products in a known table (WoW, Diablo III and IV, Overwatch, StarCraft, Hearthstone, Call of Duty titles, and others), `battlenet://<code>` if Battle.net's program is not found, or Battle.net itself for unknown products | Windows |
| Microsoft Store and Xbox app | Packages registered for the current user (`HKCU\...\AppModel\Repository\Packages`) whose folder has a `MicrosoftGame.config` (games built with Microsoft's game kit); the title from that file, the app ID from `AppxManifest.xml`. Older store games without that file are not found. No administrator rights are needed. | `shell:AppsFolder\<PackageFamilyName>!<AppId>` | Windows |
| Custom | A program, shortcut (`.lnk`, `.url`), app bundle, `.desktop` entry, or executable the player picks, with optional arguments and working folder | Shortcuts and `.desktop` entries open through the system; programs start directly | Windows, Linux, macOS |

- **Catalog.** Found games are kept as references (store, store ID, title, install folder, how to start, cover source) in `LIBRARY/stores/catalog.json`. The player's own data (favorite, hidden, title, custom covers, and GameStrike's launch count) lives in `LIBRARY/stores/<game id>/` and is never touched by a rescan. A game that is no longer found is marked *Not installed* and stays listed only if the player favorited, renamed, played, hid, or gave it a cover; otherwise it disappears. The launcher rescans when it starts and on *Refresh store libraries*.
- **IDs.** A store game's ID is derived from its store and store ID (SHA-256), so it stays the same across rescans and never collides with an HTML game's random ID in practice.
- **Covers.** Store art is untrusted like any cover: decoded with the same limits, scaled (or composed from Steam's wide art), re-encoded as PNG, and cached with each source's path, size, and time, so it is decoded again only when it changes.
- **Launching.** The page names a game by ID only. What to start comes from GameStrike's catalog and is checked right before use: links must use one of the store schemes above and contain only URL-safe characters; programs must have absolute paths, and their arguments (at most 32, 1024 characters in all, no NUL) are passed as a list, never through a shell. Links open through `ShellExecuteW` on Windows, `xdg-open` on Linux, and `open` on macOS. GameStrike counts its own launches but does not track store games while they run. HTML games keep their isolated player, unchanged.
- **Settings.** *Settings → Store libraries* turns each store off (it is then neither scanned nor shown) and shows which stores this OS supports.
- **Tests.** Every scanner is unit tested on all three OSes against synthetic fixtures: VDF parsing (escapes, comments, nesting limits), Steam libraries in both formats, tools and partial installs, every Steam cover layout (per-app portrait, capsule, one folder deeper, flat, hero with logo, header) and the covers composed from wide art, Epic manifests and skipped add-ons, a registry snapshot for GOG, Ubisoft, EA, Battle.net, and Microsoft Store packages, the link allow-list, argument splitting, stable IDs, catalog merging with uninstalls and player data, turned-off stores, custom programs, and cover caching. The real Windows registry and the real launch calls are not exercised in CI. Only Steam has been tried on a real install: on one Windows PC it found all 13 installed games; six of them had only the newer client's capsule and wide art, which led to the capsule and composed covers, and after that fix (`9be32d8`) all 13 showed Steam's own art and a Steam game launched from GameStrike. No other store has been tried against a real install with games.

## Dark & Light Studio workspace

GameStrike uses a unified PWDS Dark Studio workspace (with an optional Light Studio and Follow OS appearance switch in Preferences) rendered directly in native HTML/CSS/Canvas without any Three.js WebGL2 backdrop or forced splash animation.

- **Instant startup**: The library grid and sidebar render immediately on launch with zero cinema boot stall. Dragging `.html`, `.htm`, `.zip`, or desktop executables/shortcuts onto the launcher window imports them directly.
- **Grouped sidebar & live inspector**: Collections, Platforms (with per-store color badges), Sources, and Hidden games are grouped cleanly alongside a live library composition bar and a resizable/collapsible Game Inspector (slide-over drawer at compact widths down to 880×620).
- **Full keyboard navigation**: Native `Tab` / `Shift+Tab` reaches every toolbar control, splitter, sidebar item, grid tile, inspector action, and semantic bottom shortcut button. Single-click selects a game; double-click or `Enter` launches it. Press `?` for the keyboard and gamepad shortcuts reference.
- **Generated box art** (`covers.js`): Games without stored art get crisp procedural cover cards drawn on demand via `IntersectionObserver` using the bundled Archivo, IBM Plex Sans, and JetBrains Mono faces.
- **Synthetic test data**: A library with a `SYNTHETIC-TEST-LIBRARY` file in its root shows a "Synthetic test library" banner above the grid.
- **Sounds**: Subtle synthesized UI cues (no samples), mutable via `M` or Preferences.

## Input

| Action | Keyboard | Controller (standard mapping) |
| --- | --- | --- |
| Move in the grid | Arrows, Home, End | D-pad or left stick (repeats while held) |
| Move across toolbar, sidebar, splitters, grid, inspector, and bottom prompts | Tab / Shift+Tab | — |
| Toggle sidebar and grid zones | Left from the first column, Right from the sidebar, or F6 | X |
| Select a game | Click cover or Arrows | D-pad / Left stick |
| Launch the selected game (store games through their launcher, HTML games offline) | Enter, Space, or double-click cover | A |
| Toggle Game Inspector panel/drawer | `]` | — |
| Open full Game Details sheet | I, context-menu key, or right-click | Menu (Start) |
| Switch Grid / List layout | G | — |
| Rescan installed stores | R | — |
| Play with network (HTML games) | N | X in the detail view, then move to *Allow* and press A |
| Open the install folder (store games) | O in the detail view | X in the detail view |
| Sort (Recent, Title A–Z, Title Z–A, Newest) | S | Y |
| Favorite / Hide | F / H | Y in the detail view |
| Rename / Remove (HTML or custom programs) | F2 / Delete | In the detail view |
| Search | / or Ctrl+F; Enter returns to the grid | *Search games* row |
| Keyboard & gamepad shortcuts help | ? | — |
| Mute sounds | M | Settings |
| Back (leaves saves, the detail view, or the sidebar, then clears the search, then the filter) | Esc or Backspace | B |

Controller buttons fire once per press, so a held A cannot confirm a dialog that opens under it. Pad input is ignored while a game is open or the launcher is not focused. Every cover, row, and button has a visible focus state and a screen-reader label; launcher navigation does not mean a game supports controllers.

## Covers

Imported HTML games rarely have cover art, and any image that does come with them is untrusted.

- **Decoding.** Cover images are decoded only by the memory-safe Rust `image` crate (PNG, JPEG, GIF, WebP), with limits of 16 MiB per file, 8192 px per side, and 256 MiB of decoder memory. The result is scaled to fit 600 × 900 and saved as a freshly encoded PNG; nothing from the original file except its pixels is kept. SVG, HTML, and anything else are refused.
- **Automatic cover.** When a game is imported (and once for games imported earlier), GameStrike looks among the game's own top-level files for a well-known name such as `cover.png`, `thumbnail.png`, `screenshot.png`, `icon.png`, or `favicon.png`, and runs the first readable one through the same decoder.
- **Custom cover.** *Set cover image…* opens the native image picker. *Undo cover change* swaps back to the previous custom cover; *Use automatic cover* puts the custom one aside (Undo restores it).
- Covers live in the game's own library folder (`cover.png`, `cover-previous.png`, `auto-cover.png`) and are deleted with the game.

## Captures

`--capture-view` accepts the current Collection views only: library (the default), focus, controller, filters, search, favorites, long, detail, saves, moving, settings, launch, about and boot. Removed alternative dashboard names are rejected. Captures use default preferences and never save them. Readiness waits for fonts, visible covers and the rendered scene, and fails closed on missing readiness, timeouts or an invisible completed stage. The hosted capture harness exercises only the retained dashboard.

## Logic tests

`ui/core.js` holds the pure parts: filtering and sorting, the sidebar filters built from library data, the source rule (shared with Rust), cover URLs, grid and list movement, controller edge detection and repeat, legacy preference normalization to the single dashboard, the Collection scale and column count, the generated box art rules, the seeded random generator, the dome net, and formatting. `node --test ui/app.test.cjs` covers them. The DOM behaviour, the frame, the covers, and the 3D scene are checked by the launcher captures in CI; see the README.
