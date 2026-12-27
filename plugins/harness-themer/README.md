# Harness Themer (demo plugin)

One theme + layout request for every supported harness. The plugin uses each
harness's **native configuration wherever one exists** and only falls back to
CSS injection (or a patched-instance config) for Claude Desktop, whose desktop
app exposes no user-facing colour or shape settings.

| Harness | Method | What is written |
| --- | --- | --- |
| **Codex CLI / TUI** | `native-config` | `$CODEX_HOME/themes/<name>.tmTheme` (Sublime Text theme XML) and `[tui]` keys in `$CODEX_HOME/config.toml` |
| **OpenCode TUI** | `native-config` | `<configDir>/themes/<name>.json` (OpenCode `theme.json` schema) and `theme` / layout keys in `cli.json` |
| **Claude Desktop** | `style-injection` (live) or `patched-config` | Loopback DevTools `<style>` injection into renderer windows, or `resources/claude-desktop-patch.json` + runtime hook in an ASAR-patched copy |

The plugin ships as a directory of dependency-free Node.js scripts. Copy it to
`~/ExoProxy/plugins/harness-themer/`, enable **Plugins** in the Exo Switch
dashboard, open the **Plugins** dialog and use the `apply`, `preview`, `status`,
`reset` or `explain` actions (the action input is JSON).

- **Node.js 22+** is required for Claude Desktop live mode (built-in `fetch`
  and `WebSocket`).
- **Node.js 18+** is sufficient for `preview`, `explain`, Codex and OpenCode
  native adapters, and Claude Desktop patched mode.

Nothing in this plugin is required for Exo Switch to run; it is a reference
implementation for the local plugin host.

## Quick start

Select the harnesses with `harness` (or `targets`): `"codex"`, `"opencode"`,
`"claude-desktop"`, `"all"`, or an array. Without a selector, `apply` and
`reset` target **Codex and OpenCode** (the native adapters). Claude Desktop is
opt-in because its live mode needs a loopback control port (and yours may be
open).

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
| `foreground` | `#E7EDF7` | all | Primary text; base for muted text, washes and default borders. |
| `background` | `#0C1320` | all | Main window / non-sidebar background. |
| `sidebarBackground` | derived (2.5% foreground mix) | Claude Desktop; approximated | `--cds-surface-sidebar`; OpenCode maps panel/element surfaces only; Codex TUI has one background. |
| `panelBackground` | derived (5%) | all | Claude `--cds-surface-panel`; Codex tmTheme `lineHighlight`/gutter; OpenCode `backgroundPanel`. |
| `popoverBackground` | derived (9.5%) | Claude Desktop | `--cds-surface-popover`. |
| `userMessageBackground` | derived (5.8%) | Claude Desktop | `--cds-bg-user-message`. |
| `accent` | `#D97757` | all | Anthropic clay orange by default. Claude: brand/fill/role-accent/orange ramp; Codex: caret, keywords, tags, headings; OpenCode: primary/accent/syntax/markdown tokens. |
| `accentForeground` | computed for contrast | all | Text/icons on accent. |
| `borderColor` | derived (16% foreground) | Claude Desktop, OpenCode | Claude: border/composer/ring tints; OpenCode: `border`/`borderSubtle`. Codex has no border colour token. |
| `borderThickness` | `1px` (0-4 px) | Claude Desktop only | `--cds-ring-hairline/inner/outer` and `.border` width. Terminal UIs own cell borders. |
| `cornerRadius` | `14px` (0-40 px or `px/rem/em/%`) | Claude Desktop only | `--cds-radius*` and legacy `--radius*`. `borderRadius` is accepted as an alias. |
| `selectionColor` | accent at 30% alpha | Claude Desktop, Codex | Claude `::selection`; Codex tmTheme `selection` (opaque mix). |
| `mode` | `auto` | Claude Desktop, computed for all | `dark`, `light` or `auto` (background luminance). Claude sets `color-scheme`; Codex/OpenCode theme tokens use the computed effective mode. |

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
| `animations` | Codex `tui.animations` | boolean |
| `effects` | Codex `tui.effects.<name>` | object of booleans: `starfield`, `shimmer`, `welcome`, `effort`, `progress`, `title` |
| `statusLineColors` | Codex `tui.status_line_use_colors` | boolean |
| `diffStyle` | OpenCode `diff_style` | `"auto"` or `"stacked"` |
| `scrollSpeed` | OpenCode `scroll_speed` | number 0.25-20 |
| `scrollAcceleration` | OpenCode `scroll_acceleration.enabled` | boolean |
| `mouse` | OpenCode `mouse` | boolean |

### Capability matrix

| Field group | Codex | OpenCode | Claude Desktop |
| --- | --- | --- | --- |
| foreground, background, accent, accentForeground | native | native | injected/patched |
| panelBackground, selectionColor | native | panel only | injected/patched |
| sidebarBackground, popoverBackground, userMessageBackground | - | - (panel approximation) | injected/patched |
| borderColor | - | native | injected/patched |
| borderThickness, cornerRadius | - (terminal emulator) | - (terminal emulator) | injected/patched |
| contentMaxWidth, sidebarWidthPercent | native | prompt width (20-500) | - |
| promptMaxWidth, promptMaxHeight | - | native | - |
| animations, effects.*, statusLineColors | native | - | - |
| diffStyle, scrollSpeed, scrollAcceleration, mouse | - | native | - |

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

### Claude Desktop (`claude-desktop.mjs` + `claude-desktop-patch.js`)

Claude Desktop (Electron) ships an internal `--cds-*` design-token system but
no user setting for arbitrary colors or shapes. This adapter therefore is the
only one that injects or patches:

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
| `status` | harness | Report detection, config paths, selected theme, managed theme file, layout values, Claude watcher/pages/patched config. Defaults to all three harnesses (read-only). |
| `reset` | harness | Restore previous native keys/theme files (Codex/OpenCode), disable the patched theme, or stop the watcher and remove the live style. |
| `preview` | app | Dry run of `apply`; never writes files, launches Claude, or starts a watcher. `includeCss: true` returns the Claude Desktop CSS. |
| `explain` | app | Field reference, capability matrix, targeting rules, examples, executable candidates, patched state. |

### Targeting and options

| Input field | Meaning |
| --- | --- |
| `harness` / `targets` | `"codex"`, `"opencode"`, `"claude-desktop"` (or `"claude"`), `"all"`, or an array. Default for `apply`/`reset`: `["codex","opencode"]`. |
| `theme` | Theme fields object (or pass them at the top level). |
| `layout` | Layout fields object (or pass them at the top level). |
| `dryRun` | `true` behaves like `preview`. |
| `includeCss` | With `preview`, include `claudeDesktopCss` and `claudeDesktopCssBytes`. |
| `harnessOptions.codex` | `{ "home": "...", "configPath": "...", "themeName": "exo-switch" }` |
| `harnessOptions.opencode` | `{ "configDir": "...", "configPath": "...", "themesDir": "...", "themeName": "exo-switch" }` |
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

Apply native Codex/OpenCode settings only (the default target set):

```json
{ "theme": { "foreground": "#E7EDF7", "background": "#0C1320", "accent": "#D97756", "selectionColor": "#3B2A2E" }, "layout": { "animations": true, "diffStyle": "stacked", "scrollSpeed": 1.5 } }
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
- The OpenCode/Codex adapters intentionally use a small, format-preserving
  line editor for `[tui]` and strict JSON for `cli.json`; exotic TOML shapes
  are refused rather than rewritten.
- This is a demo plugin, not a promise of upstream API stability: Codex
  `.tmTheme` discovery, OpenCode theme tokens and Claude Desktop CSS variable
  names can change between releases.

## Self-tests

The plugin ships its own `node:test` suites (Exo Switch's Rust tests run the
two non-browser suites automatically when `node` is available):

```powershell
# Theme parsing, generated CSS, .tmTheme, [tui] editor, OpenCode cli.json patch and orchestration
node --test plugins/harness-themer/themer.test.mjs

# Optional headless-Chromium check of the Claude Desktop live injector, watcher, reload and reset
node --test plugins/harness-themer/themer.live.test.mjs
```

Set `CHROME_BIN` if Chromium is not in a standard location; the live suite
skips itself when no Chromium-based browser is found.
