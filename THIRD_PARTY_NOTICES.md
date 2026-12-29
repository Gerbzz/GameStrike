# Third-party notices

GameStrike bundles the following third-party files into the launcher and native desktop shell. They are served only to GameStrike's own window, from the binary, with no network access.

| Component | Usage | Files | License |
| --- | --- | --- | --- |
| [IBM Plex Sans](https://fonts.google.com/specimen/IBM+Plex+Sans) | Primary launcher UI typeface (variable, Latin & Latin-Ext) | `ui/fonts/ibm-plex-sans-latin.woff2`, `ui/fonts/ibm-plex-sans-latin-ext.woff2` | SIL Open Font License 1.1 |
| [Archivo](https://fonts.google.com/specimen/Archivo) | Display headings & generated cover typography (variable, Latin & Latin-Ext) | `ui/fonts/archivo-latin.woff2`, `ui/fonts/archivo-latin-ext.woff2` | SIL Open Font License 1.1 |
| [JetBrains Mono](https://fonts.google.com/specimen/JetBrains+Mono) | Monospace file paths, keyboard caps, and tabular metadata (variable, Latin & Latin-Ext) | `ui/fonts/jetbrains-mono-latin.woff2`, `ui/fonts/jetbrains-mono-latin-ext.woff2` | SIL Open Font License 1.1 |
| [Nova Square](https://fonts.google.com/specimen/Nova+Square) & [Rajdhani](https://fonts.google.com/specimen/Rajdhani) | Native Rust `gamestrike-desktop` display/control fonts | `assets/fonts/pwds-display.ttf`, `assets/fonts/pwds-control.ttf` (derived from `ui/fonts/` OFL sources; see `ui/fonts/OFL-NovaSquare.txt`, `ui/fonts/OFL-Rajdhani.txt`) | SIL Open Font License 1.1 |

Rust crates are listed in `Cargo.lock`, each under its own license.

All interface sounds are synthesized at run time by `ui/ui-sounds.js`; GameStrike ships no audio samples. Generated box art (`ui/covers.js`) is drawn procedurally by GameStrike's own code; no third-party artwork, store logos, or console maker assets are bundled.
