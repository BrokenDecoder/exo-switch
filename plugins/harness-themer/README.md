# Harness Themer (demo plugin)

One theme + layout request for every supported harness. The plugin uses each
harness's **native configuration wherever one exists** and only falls back to
CSS injection (or a patched-instance config) for Claude Desktop, whose desktop
app exposes no user-facing colour or shape settings.

| Harness | Method | What is written |
| --- | --- | --- |
| **Codex CLI / TUI** | `native-config` | `$CODEX_HOME/themes/<name>.tmTheme` (Sublime Text theme XML) and `[tui]` keys in `$CODEX_HOME/config.toml` |
| **Codex Desktop (GUI)** | `native-config` | `[desktop]` appearance keys and the `[desktop.appearanceDarkChromeTheme]` / `[desktop.appearanceLightChromeTheme]` tables in the same `$CODEX_HOME/config.toml` |
| **OpenCode TUI** | `native-config` | `<configDir>/themes/<name>.json` (OpenCode `theme.json` schema) and `theme` / layout keys in `cli.json` |
| **OpenCode Desktop (GUI)** | `native-theme-plugin` | Generated local GUI theme plugin `<configDir>/plugins/exo-switch-theme/` (`plugin.toml` + `init.js` calling `ctx.AddTheme(...)`) |
| **Claude Desktop** | `style-injection` (live) or `patched-config` | Loopback DevTools `<style>` injection into renderer windows, or `resources/claude-desktop-patch.json` + runtime hook in an ASAR-patched copy |

The plugin ships as a directory of dependency-free Node.js scripts. Copy it to
`~/ExoProxy/plugins/harness-themer/`, enable **Plugins** in the Exo Switch
dashboard, open the **Plugins** dialog and use the `apply`, `preview`, `status`,
`reset` or `explain` actions (the action input is JSON).

- **Node.js 22+** is required for Claude Desktop live mode (built-in `fetch`
  and `WebSocket`).
- **Node.js 18+** is sufficient for `preview`, `explain`, all Codex and
  OpenCode native adapters (TUI and Desktop) and Claude Desktop patched mode.

Nothing in this plugin is required for Exo Switch to run; it is a reference
implementation for the local plugin host.

## Quick start

Select the harnesses with `harness` (or `targets`): `"codex"`, `"codex-gui"`,
`"opencode"`, `"opencode-gui"`, `"claude-desktop"`, `"all"`, or an array.
`codex-desktop` / `codex-app` and `opencode-desktop` are accepted aliases.
Without a selector, `apply` and `reset` target the native adapters
(`codex`, `codex-gui`, `opencode`, `opencode-gui`); the two GUI targets are
skipped automatically unless their desktop settings or app are detected, so a
TUI-only machine is unaffected. Claude Desktop is opt-in because its live mode
needs a loopback control port (and yours may be open).

```json
{
  "harness": "all",
  "theme": {
    "foreground": "#E7EDF7",
    "background": "#0C1320",
    "sidebarBackground": "#101A2A",
    "accent": "#D97756",
    "borderColor": "#334155",
    "borderThickness": 2,
    "cornerRadius": 12
  },
  "layout": {
    "contentMaxWidth": 110,
    "sidebarWidthPercent": 34,
    "promptMaxHeight": 12,
    "promptMaxWidth": 96,
    "animations": true,
    "effects": { "starfield": false },
    "diffStyle": "stacked",
    "scrollSpeed": 1.25,
    "mouse": false
  }
}
```

`apply` writes only what each harness supports natively (see the matrix below).
Unsupported fields are reported per harness in `results[].unsupported` and are
never "faked" for terminal UIs.

Press **Preview plan** (`preview`) first to inspect the plan without writing
anything. Add `"includeCss": true` to also receive the generated Claude Desktop
CSS (size and text).

### Claude Desktop: live mode (no app files changed)

Claude Desktop has no native theme settings. Start it with a loopback DevTools
port, or let the plugin launch it (`"launch": true`). Quit any running Claude
Desktop first: a second launch without the flag is redirected to the existing
instance and never opens the port.

```json
{
  "harness": "claude-desktop",
  "launch": true,
  "theme": {
    "foreground": "#E7EDF7",
    "background": "#0C1320",
    "sidebarBackground": "#101A2A",
    "panelBackground": "#171E2B",
    "accent": "#D97756",
    "borderColor": "#334155",
    "borderThickness": 2,
    "cornerRadius": 12,
    "selectionColor": "#3B2A2E"
  }
}
```

What happens:

1. A free loopback port is chosen (or `"port": 9333`).
2. If nothing is listening and `launch` is `true`, the plugin auto-detects the
   Claude Desktop executable (or uses `"executable"`) and starts it with
   `--remote-debugging-port=<port>` (plus `--user-data-dir=<dir>` if given).
3. Every renderer page target is found via `http://127.0.0.1:<port>/json/list`
   and gets a `<style id="exo-claude-desktop-theme">` element injected with
   generated `--cds-*` design-token overrides.
4. A detached watcher re-injects the style every 1.5 s, so reloads and new
   windows stay themed. It exits about two minutes after Claude Desktop closes
   and is stopped by `reset`.

`reset` kills the watcher and removes the style from open pages. Closing Claude
Desktop also removes the theme because nothing on disk was changed.

If `launch` is omitted or `false` and no endpoint is listening, `apply` returns
a skipped result with instructions instead of launching anything.

### Claude Desktop: patched-instance mode

For an ASAR-patched Claude Desktop copy built with the launcher hook (the
`D:\newharness\work\claude-desktop-patch\build-instance.py` approach), point
at its folder. No DevTools port or watcher is used; the theme is loaded by
`resources/claude-desktop-patch.js` on every window and applies after restart.

```json
{
  "harness": "claude-desktop",
  "instanceDir": "D:\\newharness\\dist\\Claude-Desktop-Patched-19.56994.1",
  "theme": {
    "foreground": "#E7EDF7",
    "background": "#0C1320",
    "sidebarBackground": "#101A2A",
    "accent": "#D97756",
    "borderThickness": 2,
    "cornerRadius": 14
  }
}
```

`apply` (or `target: "patched"`):

- backs up the existing `resources/claude-desktop-patch.json` once to
  `claude-desktop-patch.json.exo-backup.json` and preserves unrelated keys
  (`cli`, `subagents`, ...);
- writes the merged `theme` object, including `borderRadius` for compatibility
  with the original `Set-ClaudeTheme.ps1` workflow;
- copies `claude-desktop-theme.cjs` and `claude-desktop-patch.js` into
  `resources/`, replacing the earlier payload with one that understands all
  theme fields.

`reset` sets `theme.enabled = false`. Quit and relaunch the patched instance to
apply or remove the theme.

## Theme fields

Colors accept `#RRGGBB` (three-digit `#RGB` is expanded). Invalid values fall
back with a warning in `warnings`. Theme input can be nested under `theme` or
passed at the top level; omitted fields reuse the last applied values under the
plugin state directory.

| Field | Default | Harnesses | Notes |
| --- | --- | --- | --- |
| `foreground` | `#E7EDF7` | all | Primary text; base for muted text, washes and default borders. Codex Desktop chrome `ink`; OpenCode Desktop `palette.ink`. |
| `background` | `#0C1320` | all | Main window / non-sidebar background. Codex Desktop chrome `surface`; OpenCode Desktop `palette.neutral`. |
| `sidebarBackground` | derived (2.5% foreground mix) | Claude Desktop; approximated | `--cds-surface-sidebar`; OpenCode TUI maps panel/element surfaces only; Codex TUI has one background; the GUI targets derive sidebar tints from surface/neutral. |
| `panelBackground` | derived (5%) | all | Claude `--cds-surface-panel`; Codex tmTheme `lineHighlight`/gutter; OpenCode TUI `backgroundPanel`; GUI targets derive panel/popover/elevated surfaces from the neutral/ink scales. |
| `popoverBackground` | derived (9.5%) | Claude Desktop | `--cds-surface-popover` (desktop GUI targets derive their own elevated surfaces). |
| `userMessageBackground` | derived (5.8%) | Claude Desktop | `--cds-bg-user-message` (desktop GUI targets derive their own surfaces). |
| `accent` | `#D97757` | all | Anthropic clay orange by default. Claude: brand/fill/role-accent/orange ramp; Codex: caret, keywords, tags, headings, GUI chrome `accent` (`accentSource = "custom"`); OpenCode: primary/accent/syntax/markdown tokens, Desktop `palette.primary`/`accent`. |
| `accentForeground` | computed for contrast | all | Text/icons on accent; the desktop GUIs derive their own on-accent text from the palette contrast. |
| `borderColor` | derived (16% foreground) | Claude Desktop, OpenCode | Claude: border/composer/ring tints; OpenCode TUI: `border`/`borderSubtle`. Codex has no border colour token; the GUI targets derive borders from ink/neutral. |
| `borderThickness` | `1px` (0-4 px) | Claude Desktop only | `--cds-ring-hairline/inner/outer` and `.border` width. Terminal UIs own cell borders; Codex Desktop's chrome theme has no border width. |
| `cornerRadius` | `14px` (0-40 px or `px/rem/em/%`) | Claude Desktop only | `--cds-radius*` and legacy `--radius*`. `borderRadius` is accepted as an alias. Not exposed by Codex Desktop or OpenCode Desktop themes. |
| `selectionColor` | accent at 30% alpha | Claude Desktop, Codex | Claude `::selection`; Codex tmTheme `selection` (opaque mix); desktop GUI targets derive selection from accent. |
| `mode` | `auto` | Claude Desktop, computed for all | `dark`, `light` or `auto` (background luminance). Claude sets `color-scheme`; Codex/OpenCode theme tokens use the computed effective mode. Codex Desktop sets `desktop.appearanceTheme` to the effective mode (it derives different tint alphas per variant); OpenCode Desktop writes both light and dark variants from the same palette. |

## Layout / appearance fields

Layout input can be nested under `layout` or passed at the top level. Only the
native knobs exposed by a harness are written; everything else is reported as
unsupported for that harness.

| Field | Native mapping | Values |
| --- | --- | --- |
| `contentMaxWidth` | Codex `tui.max_conversation_width`; OpenCode `prompt.max_width` when 20-500 | integer 20-65535 |
| `sidebarWidthPercent` | Codex `tui.sidebar_width_percent` | integer 1-99 |
| `promptMaxWidth` | OpenCode `prompt.max_width` | integer 20-500 or `"auto"` |
| `promptMaxHeight` | OpenCode `prompt.max_height` | integer 0-200 |
| `animations` | Codex TUI `tui.animations`; Codex Desktop `reduced-motion-preference` (`true` -> `"off"`, `false` -> `"on"`) | boolean |
| `effects` | Codex TUI `tui.effects.<name>` | object of booleans: `starfield`, `shimmer`, `welcome`, `effort`, `progress`, `title` |
| `statusLineColors` | Codex TUI `tui.status_line_use_colors` | boolean |
| `diffStyle` | OpenCode TUI `diff_style` | `"auto"` or `"stacked"` |
| `scrollSpeed` | OpenCode TUI `scroll_speed` | number 0.25-20 |
| `scrollAcceleration` | OpenCode TUI `scroll_acceleration.enabled` | boolean |
| `mouse` | OpenCode TUI `mouse` | boolean |
| `contrast` | Codex Desktop chrome theme `contrast` | integer 0-100; defaults 60 (dark) / 45 (light) |
| `opaqueWindows` | Codex Desktop chrome theme `opaqueWindows` | boolean; default `true`; `false` enables the native translucent sidebar |
| `sansFontSize` | Codex Desktop `desktop.sansFontSize` | integer 11-16 |
| `codeFontSize` | Codex Desktop `desktop.codeFontSize` | integer 8-24 |
| `diffMarkerStyle` | Codex Desktop `desktop.appearanceDiffMarkerStyle` | `"color"` or `"symbols"` |
| `useFontSmoothing` | Codex Desktop `desktop.useFontSmoothing` | boolean |
| `usePointerCursors` | Codex Desktop `desktop.usePointerCursors` | boolean |

### Capability matrix

| Field group | Codex TUI | Codex Desktop | OpenCode TUI | OpenCode Desktop | Claude Desktop |
| --- | --- | --- | --- | --- | --- |
| foreground, background, accent | native | native (ink / surface / accent) | native | native (palette ink / neutral / primary) | injected/patched |
| accentForeground | native (computed) | approximated (app derives it) | native | approximated (app derives it) | injected/patched |
| mode | native theme choice | native `appearanceTheme` | native | native light/dark variants | injected/patched |
| panelBackground, selectionColor | native | - (derived from neutral/ink) | panel only | derived from neutral/ink scales | injected/patched |
| sidebarBackground, popoverBackground, userMessageBackground | - | - (derived by the app) | - (panel approximation) | derived from the neutral scale | injected/patched |
| borderColor | - | - (derived) | native | derived | injected/patched |
| borderThickness, cornerRadius | - (terminal emulator) | - (not in chrome theme) | - (terminal emulator) | - | injected/patched |
| contentMaxWidth, sidebarWidthPercent | native | - | prompt width (20-500) | - | - |
| promptMaxWidth, promptMaxHeight | - | - | native | - | - |
| animations | native | native (`reduced-motion-preference`) | - | - | - |
| effects.*, statusLineColors | native | - | - | - | - |
| diffStyle, scrollSpeed, scrollAcceleration, mouse | - | - | native | - | - |
| contrast, opaqueWindows, sansFontSize, codeFontSize, diffMarkerStyle, useFontSmoothing, usePointerCursors | - | native | - | - | - |

## How each adapter works

### Codex CLI / TUI (`adapters/codex.mjs`)

- **Theme file:** `$CODEX_HOME/themes/<themeName>.tmTheme` (default
  `exo-switch`, `$CODEX_HOME` defaults to `~/.codex`). It is a standard
  `.tmTheme` plist with background, foreground, caret, selection, line
  highlight, gutter and syntax scopes (comment, string, number, keyword,
  function, type, operator, tag, markup and diff).
- **Config:** `[tui]` in `$CODEX_HOME/config.toml` gets `theme = "exo-switch"`
  and any native layout keys above. The editor is line-based and only touches
  those keys inside the `[tui]` table:
  - existing lines are replaced in place (trailing comments preserved);
  - missing keys are inserted at the end of the `[tui]` block;
  - a missing `[tui]` table is appended (not created if all values are
    unchanged);
  - unrelated tables, comments, blank lines and multi-line values elsewhere
    are untouched;
  - inline `tui = { ... }` tables and top-level dotted `tui.*` keys are
    **refused** with a clear error instead of risking a corrupt file.
- **Apply:** your first apply backs up `config.toml` and any same-named theme
  file under `<plugin>/.state/backups/`. `reset` restores the exact previous
  `[tui]` lines and theme file recorded on first apply.
- Restart Codex or reopen the TUI. The theme also appears in `/theme`.
- Codex is a terminal app: borders, outer margins and corner radius are drawn by
  the terminal emulator.

### OpenCode TUI (`adapters/opencode.mjs`)

- **Theme file:** `<configDir>/themes/<themeName>.json` (default `exo-switch`).
  The file name is the theme name OpenCode lists. `configDir` is
  `~/.config/opencode` on Windows/macOS, `$XDG_CONFIG_HOME/opencode` or
  `~/.config/opencode` on Linux. The JSON follows OpenCode's theme schema
  (`"$schema": "https://opencode.ai/theme.json"`) and resolves all ~50 UI,
  markdown, diff and syntax tokens to hex colors (primary, secondary, accent,
  error/warning/success/info, text/textMuted, background/backgroundPanel/
  backgroundElement, border/borderActive/borderSubtle, diff*, markdown*,
  syntax*).
- **CLI config:** `cli.json` (schema
  `https://opencode.ai/v2/cli.json`; a legacy `tui.json` is edited when it is
  the existing file). Strict JSON is required; an unparseable file is left
  untouched and reported. Existing keys are preserved; `theme` and native
  layout keys are written and `reset` restores the recorded previous values.
- Restart OpenCode or reopen its TUI.
- OpenCode is a terminal app: border thickness, outer margins and corner radius
  are owned by the terminal emulator.

### Codex Desktop (GUI) (`adapters/codex-gui.mjs`)

The Codex desktop app stores its appearance in the same
`$CODEX_HOME/config.toml` as the CLI (observed in Codex 26.1218.6710.0's webview
settings schema: `appearanceTheme`, `appearanceDarkChromeTheme`,
`appearanceLightChromeTheme`, `appearanceDiffMarkerStyle`, `sansFontSize`
11-16, `codeFontSize` 8-24, `useFontSmoothing`, `usePointerCursors` and
`reduced-motion-preference`).

- **Tables written** (only the chrome theme for the palette's effective mode):
  - `[desktop]` — `appearanceTheme = "dark"|"light"`, plus the requested
    layout keys `sansFontSize`, `codeFontSize`,
    `appearanceDiffMarkerStyle`, `useFontSmoothing`, `usePointerCursors`
    and `reduced-motion-preference` (from `animations`: `true` -> `"off"`,
    `false` -> `"on"`).
  - `[desktop.appearance<Dark|Light>ChromeTheme]` — `accent`,
    `accentSource = "custom"`, `contrast` (layout `contrast`, else 60 dark /
    45 light), `ink`, `opaqueWindows` (layout `opaqueWindows`, default
    `true`), `surface`.
  - `[desktop.appearance<Dark|Light>ChromeTheme.fonts]` — created empty when
    missing; existing font face overrides are left untouched.
  - `[desktop.appearance<Dark|Light>ChromeTheme.semanticColors]` —
    `diffAdded`, `diffRemoved`, `skill` derived from the palette (success /
    error / accent-foreground mix, contrast-checked).
- **Why only one variant:** the app computes different alpha ramps for light
  and dark chrome variants (dark builds tints from ink over the surface, light
  builds them from surface over white), so copying a dark palette into the
  light variant would produce nearly invisible borders. `mode: "auto"`
  therefore resolves to the palette's luminance (dark for the default theme),
  exactly like the other adapters' `effectiveMode`, and sets
  `appearanceTheme` to it.
- **Editor:** uses the shared format-preserving TOML table editor
  (`toml-table.mjs`, also used for `[tui]`). Existing keys are replaced in
  place (trailing comments preserved), missing keys are inserted at the end of
  their table, missing tables are appended, and `reset` restores the exact
  previous lines and removes tables it created. Inline chrome theme tables
  (`appearanceDarkChromeTheme = { ... }`), arrays of tables (`[[desktop]]`)
  and conflicting dotted keys (`appearanceDarkChromeTheme.accent = ...`, or
  top-level `desktop.appearanceDarkChromeTheme...`) are refused with guidance
  instead of risking a corrupt config.
- Corner radius, border width, margins and font faces are not part of the
  native chrome theme; they are reported as unsupported.
- Restart the Codex app (or reload its window) after applying.

### OpenCode Desktop (GUI) (`adapters/opencode-gui.mjs`)

OpenCode Desktop loads GUI plugins from local plugin folders. A GUI plugin is a
folder containing a `plugin.toml` manifest and an entry module that calls the
window plugin API (`ctx.AddTheme(...)`). The adapter writes such a folder and
lets the desktop list it as a native theme:

- `<configDir>/plugins/exo-switch-theme/plugin.toml`
  (`id = "exo-switch-theme"`, `name`, `version`, `contract = "1.15"`,
  `entry = "init.js"`, description, homepage, license);
- `<configDir>/plugins/exo-switch-theme/init.js` — CommonJS:
  `const plugin = require("@opencode/plugin"); module.exports =
  plugin.defineWindow((ctx) => { ctx.AddTheme({ id: "exo-switch", name: "Exo
  Switch", light: variant, dark: variant }) })`. Each variant provides both
  `seeds` (`neutral`, `primary`, `success`, `warning`, `error`, `info`,
  `interactive`, `diffAdd`, `diffDelete`) and `palette` (`neutral`,
  `ink`, `primary`, `success`, `warning`, `error`, `info`, `accent`,
  `interactive`, `diffAdd`, `diffDelete`), so older and newer plugin hosts
  resolve the same colors.
- The desktop then lists the theme in **Settings > Appearance** as
  `exo-switch-theme:exo-switch`. Select it there once: the selected theme is
  stored in the renderer's `localStorage` (`opencode-theme-id`), not in a
  config file, so the themer cannot switch it for you.
- **Contract/version note:** the `plugin.toml` GUI plugin API is the current
  documented contract (1.15+). OpenCode Desktop 2.4.1 — the build installed on
  this machine — still uses the legacy Electron GUI bundle API (observed in
  `resources/app.asar`: no `plugin.toml` loader; `@opencode/plugin/gui`
  CommonJS bundle loader instead). The adapter reads the desktop's
  `resources/app.asar` package version for a best-effort probe and emits a
  warning plus `status.desktop.legacyBundleApi: true` when an update is needed.
- `reset` restores backed-up plugin files or removes the generated folder.
  The OpenCode TUI theme remains the separate `opencode` target.

### Claude Desktop (`claude-desktop.mjs` + `claude-desktop-patch.js`)

Claude Desktop (Electron) ships an internal `--cds-*` design-token system but
no user setting for arbitrary colors or shapes. A REA inspection of Claude
Desktop 19.56994.1's `app.asar` (SHA-256
`5b7dcb9855c227a423d7c5d255e4bd5d25aa8a9bc15b3307837b63a4c328d542`, 6,880
inventory entries, 2,249-node nested graph; evidence
`ev_9a707d58acfc3ee7b64fa1f17c098a372470105c57c444ada77a9c95882b304f`) found
the main-process bundle only reads `nativeTheme.shouldUseDarkColors` /
`shouldUseDarkColorsForSystemIntegratedUI` and calls
`webContents.setBackgroundColor(...)` per window. There is no
appearance/theme config file for the desktop shell. The only `theme` enum
found (`auto`, `dark`, `light`, `dark-daltonized`, `light-daltonized`,
`dark-ansi`, `light-ansi`) belongs to the embedded Claude Code settings schema
(`claude-code-settings.json`), not to Claude Desktop's own chrome. This adapter
therefore is the only one that injects or patches:

- **Live mode (`target: "live"`, default):** DevTools Protocol injection.
  - Launch detection checks `input.executable`, `CLAUDE_DESKTOP_EXECUTABLE`,
    `instanceDir/claude.exe`, common install paths and
    `%ProgramFiles%\WindowsApps\Claude_*\app\claude.exe` on Windows.
  - `apply` only launches Claude when `launch: true`; otherwise it attaches to
    an instance already started with `--remote-debugging-port=<port>`.
  - CSS injection creates `<style id="exo-claude-desktop-theme">` with
    `--claude-patch-*` variables and overrides `--cds-*` tokens on the
    `html.cds-root:root` / `.cds-root[data-mode]` scopes (foreground/muted
    text, surfaces, sidebar, panels, popovers, user messages, borders, ring
    thickness, radii, clay/brand/accent/orange ramp, role accents, selection,
    plus `.border` / `.cds-choice-card` width).
  - A detached watcher (`themer.mjs --watch-claude --port N --state-dir ...`)
    re-injects every 1.5 s and exits after ~120 s without a reachable port.
  - `status` reports watcher state and per-page `hasTheme` / `cssLength`.
  - `reset` stops the watcher and removes the style from every open page.
  - No Claude Desktop files are modified; closing the app restores its normal
    appearance.
- **Patched mode (`target: "patched"` or `instanceDir`):** writes
  `resources/claude-desktop-patch.json` (merging `theme` and keeping unrelated
  keys) and copies `claude-desktop-theme.cjs` / `claude-desktop-patch.js` into
  `resources/`. It requires an existing patched copy whose `app.asar` launcher
  bootstrap calls `require(resources/claude-desktop-patch.js)(require("electron"))`
  — the same hook used by the `D:\newharness` builder, which also provides
  `resolveClaudeBinary` for pointing Claude Desktop at a PATH `claude.exe`.
  The runtime injects CSS via `webContents.insertCSS` on `dom-ready` for every
  existing and future window and sets `nativeTheme.themeSource`. Restart the
  patched app to apply; `reset` disables the theme.
- **Security:** the live port listens on `127.0.0.1` only, but any local
  process can control a renderer while it is open. Use `launch`/devtools on a
  trusted machine, and close Claude Desktop or run `reset` when finished.

## Actions

| Action | Scope | Purpose |
| --- | --- | --- |
| `apply` | harness | Merge theme/layout over saved state and apply it to the selected harnesses. |
| `status` | harness | Report detection, config paths, selected theme, managed theme file, layout values, desktop chrome theme tables / GUI plugin status, and Claude watcher/pages/patched config. Defaults to all five harnesses (read-only). |
| `reset` | harness | Restore previous native keys/theme files (Codex/OpenCode TUI and Desktop, including removing the generated OpenCode Desktop plugin folder), disable the patched theme, or stop the watcher and remove the live style. |
| `preview` | app | Dry run of `apply`; never writes files, launches Claude, installs GUI plugins, or starts a watcher. `includeCss: true` returns the Claude Desktop CSS. |
| `explain` | app | Field reference, capability matrix, targeting rules, examples, executable candidates, patched state. |

### Targeting and options

| Input field | Meaning |
| --- | --- |
| `harness` / `targets` | `"codex"`, `"codex-gui"` (`"codex-desktop"`/`"codex-app"`), `"opencode"`, `"opencode-gui"` (`"opencode-desktop"`), `"claude-desktop"` (or `"claude"`), `"all"`, or an array. Default for `apply`/`reset`: `["codex","codex-gui","opencode","opencode-gui"]`; unnamed GUI targets are skipped unless detected. |
| `theme` | Theme fields object (or pass them at the top level). |
| `layout` | Layout fields object (or pass them at the top level). |
| `dryRun` | `true` behaves like `preview`. |
| `includeCss` | With `preview`, include `claudeDesktopCss` and `claudeDesktopCssBytes`. |
| `harnessOptions.codex` | `{ "home": "...", "configPath": "...", "themeName": "exo-switch" }` |
| `harnessOptions.codex-gui` | `{ "home": "...", "configPath": "..." }`; inherits `harnessOptions.codex` options. |
| `harnessOptions.opencode` | `{ "configDir": "...", "configPath": "...", "themesDir": "...", "themeName": "exo-switch" }` |
| `harnessOptions.opencode-gui` | `{ "configDir": "...", "pluginDir": "...", "appAsar": "...", "desktopPath": "..." }`; inherits `harnessOptions.opencode` configDir. |
| `harnessOptions["claude-desktop"]` | `{ "target": "live"|"patched", "instanceDir": "...", "port": 9333, "launch": false, "watch": true, "executable": "...", "userDataDir": "...", "waitMs": 9000, "enabled": true }` |
| top-level Claude convenience | `port`, `launch`, `watch`, `executable`, `userDataDir`, `waitMs`, `instanceDir`, `target` (only `live`/`patched`) are also read for Claude Desktop. |

`preview` output contains `results[]` with `harness`, `method`, `applied`,
`unsupported`, `warnings`, `files` (`action` + `keys`/bytes) and per-harness
notes. `apply` returns the same plus `partial: true` when some harnesses
succeeded and others failed. A failure in one harness never rolls back another;
each result carries its own error message.

## State, backups and reset

Default state directory: `<plugin>/.state/` (override with
`--state-dir <dir>` when invoking `themer.mjs` directly).

| File | Contents |
| --- | --- |
| `theme.json` | Last applied normalized theme (merged into later applies). |
| `layout.json` | Last applied layout. |
| `codex.json` | `[tui]` previous raw lines, whether the table was created, backup paths. |
| `codex-gui.json` | `[desktop]` and chrome-theme raw previous lines per table, whether each table was created, backup path. |
| `opencode-gui.json` | Generated plugin folder, whether it was created, per-file existence and backup paths. |
| `opencode.json` | `cli.json` previous values per JSON path, whether the file was created, backup paths. |
| `backups/` | Timestamped copies of the first original `config.toml` / theme file and `cli.json` / theme file. |
| `claude-desktop/theme.json` | Last live/patched Claude theme. |
| `claude-desktop/live.json` | Saved live port/executable. |
| `claude-desktop/watcher.json` | Watcher PID, port, heartbeat and page count. |

`reset` uses the recorded previous values (not a blind file overwrite), so
edits made after `apply` are kept where possible. `reset` returns `restored:
false` with a note when there is no saved state for a harness.

## Examples

Preview a full palette and layout, including the Claude CSS:

```json
{ "harness": "all", "includeCss": true, "theme": { "background": "#0E1626", "foreground": "#E6EDF7", "accent": "#F59E0B" }, "layout": { "contentMaxWidth": 120, "animations": false } }
```

Apply to the default native target set (Codex + OpenCode, TUI and Desktop when detected):

```json
{ "theme": { "foreground": "#E7EDF7", "background": "#0C1320", "accent": "#D97756", "selectionColor": "#3B2A2E" }, "layout": { "animations": true, "diffStyle": "stacked", "scrollSpeed": 1.5 } }
```

Apply the Codex desktop chrome theme and its native appearance keys:

```json
{ "harness": "codex-gui", "theme": { "foreground": "#E7EDF7", "background": "#0C1320", "accent": "#D97757" }, "layout": { "animations": true, "opaqueWindows": false, "sansFontSize": 14, "codeFontSize": 13, "contrast": 60, "diffMarkerStyle": "symbols" } }
```

Install the OpenCode Desktop GUI theme plugin (then pick `exo-switch-theme:exo-switch` in Settings > Appearance):

```json
{ "harness": "opencode-gui", "theme": { "foreground": "#E7EDF7", "background": "#0C1320", "accent": "#D97757" } }
```

Apply to an already-running Claude Desktop whose DevTools port is 9333:

```json
{ "harness": "claude-desktop", "port": 9333, "launch": false, "theme": { "background": "#0C1320", "foreground": "#E7EDF7", "sidebarBackground": "#101A2A", "accent": "#D97756", "borderThickness": 2, "cornerRadius": 14 } }
```

Reset everything (passed as input to `reset`):

```json
{ "harness": "all" }
```

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Could not start plugin command: node` | Install Node.js 22+ (or put `node` on `PATH`; the host gives commands a minimal environment containing `PATH`). |
| Claude `apply` returns `skipped` | Claude Desktop is not listening on the selected loopback port. Quit it, then re-run with `launch: true`, or start it with `--remote-debugging-port=<port>` and pass that `port`. |
| Claude launched but “endpoint did not appear” | Another Claude Desktop instance is already running and swallowed the launch. Quit all Claude Desktop processes, then retry with `launch: true`. |
| Live theme disappears after reload | The watcher should re-inject within ~1.5 s. If you set `watch: false`, run `apply` again. Check `status.live.watcher.running`. |
| Codex theme not listed | Check `status.harnesses.codex.themeFileExists`. The file must be `$CODEX_HOME/themes/<name>.tmTheme` and `[tui] theme` must equal `<name>`. Restart Codex. |
| Codex error about inline/dotted `tui` | The adapter refuses `tui = { ... }` and top-level `tui.*` keys. Expand them into a `[tui]` table and retry. |
| OpenCode CLI config not strict JSON | `cli.json`/`tui.json` contains comments or trailing commas; the adapter leaves it untouched. Remove them or fix the JSON, then retry. |
| OpenCode theme missing | The file must be `~/.config/opencode/themes/<name>.json` and `cli.json` `"theme"` must name it. Restart OpenCode. |
| Claude patched mode writes files but nothing changes | The copy's `app.asar` must already contain the launcher hook that loads `resources/claude-desktop-patch.js`; rebuilt stock apps without the hook ignore the payload. |
| Codex Desktop theme not visible | Check `status.harnesses["codex-gui"].appearanceTheme` and the `[desktop.appearance*ChromeTheme]` tables. Only the effective-mode chrome theme is written; reload or restart the Codex app. Corner radius and borders cannot be set through the chrome theme. |
| Codex error about an inline/dotted chrome theme | Expand `appearanceDarkChromeTheme = { ... }` / dotted `appearanceDarkChromeTheme.*` keys into `[desktop.appearanceDarkChromeTheme]` and retry. |
| OpenCode Desktop theme missing from Settings > Appearance | The plugin folder is `<configDir>/plugins/exo-switch-theme/`. Current `plugin.toml` GUI plugins require a desktop build with the current GUI plugin contract; `status.harnesses["opencode-gui"].desktop.legacyBundleApi: true` means OpenCode Desktop 2.4.1 or older is installed and must be updated. After updating, restart the app or use Settings > Extensions > Plugins > Reload. |
| Want the original look back | Run `reset` for the affected harnesses (and relaunch the app). |

## Limitations

- Native configuration is always preferred; fields a harness does not expose
  (terminal cell borders, window radius/margins, per-message backgrounds in
  TUI apps) are reported as unsupported instead of being forced.
- Claude Desktop CSS relies on internal `--cds-*` token names observed in
  19.56994.1; a future release that renames them may need selector updates.
  Unknown variables are harmless.
- Live mode covers renderer page targets (main and child windows). DevTools
  targets, extension pages and native menus are excluded.
- The Codex adapters use the shared format-preserving TOML table editor
  (`toml-table.mjs`) for `[tui]` and `[desktop]` / chrome theme tables; inline
  tables, arrays of tables and conflicting dotted keys are refused rather than
  rewritten. OpenCode TUI uses strict JSON for `cli.json`.
- Codex Desktop chrome themes expose only surface, ink, accent, contrast,
  opaqueWindows and semanticColors; corner radius, borders and font faces
  cannot be themed natively.
- OpenCode Desktop registers a theme through the documented GUI plugin API
  (`plugin.toml`, contract 1.15) but cannot select it for you: the theme choice
  lives in renderer `localStorage`. OpenCode Desktop 2.4.1 and earlier use the
  legacy Electron GUI bundle API and will not load a `plugin.toml` theme until
  updated.
- This is a demo plugin, not a promise of upstream API stability: Codex
  `.tmTheme` discovery, OpenCode theme tokens and Claude Desktop CSS variable
  names can change between releases.

## Self-tests

The plugin ships its own `node:test` suites (Exo Switch's Rust tests run the
two non-browser suites automatically when `node` is available):

```powershell
# Theme parsing, generated CSS, .tmTheme, [tui] editor, OpenCode cli.json patch and orchestration
node --test plugins/harness-themer/themer.test.mjs

# Codex Desktop TOML editor + adapter, OpenCode Desktop GUI plugin and target aliases
node --test plugins/harness-themer/themer.gui.test.mjs

# Optional headless-Chromium check of the Claude Desktop live injector, watcher, reload and reset
node --test plugins/harness-themer/themer.live.test.mjs
```

Set `CHROME_BIN` if Chromium is not in a standard location; the live suite
skips itself when no Chromium-based browser is found.
