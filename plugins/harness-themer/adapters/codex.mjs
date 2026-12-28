// Native Codex adapter for the Exo Switch harness themer demo.
//
// Codex reads a custom `.tmTheme` (Sublime Text theme XML) from
// `$CODEX_HOME/themes/<name>.tmTheme` and selects it with `[tui] theme = "<name>"`
// in `$CODEX_HOME/config.toml`. Layout-like preferences such as conversation
// width, sidebar width, animations and status-line colors are native `[tui]`
// keys, so this adapter edits them in place instead of injecting anything.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import themeLib from '../theme.cjs';
import { applyTableEntries, restoreTableEntries, readTableValue, findTableRange, parseTableHeader } from '../toml-table.mjs';

const { describeTheme, ensureContrast, mix, parseHex } = themeLib;

export const HARNESS = 'codex';
export const METHOD = 'native-config';

const DEFAULT_THEME_NAME = 'exo-switch';
const EFFECT_KEYS = ['starfield', 'shimmer', 'welcome', 'effort', 'progress', 'title'];

export function capabilities() {
  return {
    harness: HARNESS,
    label: 'Codex CLI / TUI',
    method: METHOD,
    native: [
      'foreground', 'background', 'accent', 'accentForeground', 'selectionColor', 'panelBackground',
      'contentMaxWidth', 'sidebarWidthPercent', 'animations', 'effects.*', 'statusLineColors'
    ],
    approximated: [
      'accent drives keyword/caret/active styling inside the generated .tmTheme',
      'panelBackground maps to tmTheme lineHighlight and gutter backgrounds'
    ],
    unsupported: [
      'borderColor', 'borderThickness', 'cornerRadius', 'sidebarBackground', 'popoverBackground',
      'userMessageBackground', 'promptMaxWidth', 'promptMaxHeight', 'diffStyle', 'scrollSpeed',
      'scrollAcceleration', 'mouse'
    ],
    notes: [
      'Codex is a terminal UI: window borders, outer margins and corner radius belong to the terminal emulator.',
      'Custom .tmTheme files are loaded from $CODEX_HOME/themes/<name>.tmTheme.'
    ]
  };
}

export function sanitizeThemeName(raw) {
  const value = String(raw ?? '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-._]+|[-._]+$/g, '');
  return (value || DEFAULT_THEME_NAME).slice(0, 48);
}

export function resolvePaths(input = {}, env = process.env) {
  const opts = input && typeof input === 'object' ? input : {};
  const codexHome = opts.home || opts.codexHome || env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const home = path.resolve(String(codexHome));
  const configPath = opts.configPath ? path.resolve(String(opts.configPath)) : path.join(home, 'config.toml');
  const themesDir = path.join(home, 'themes');
  const themeName = sanitizeThemeName(opts.themeName);
  return {
    codexHome: home,
    configPath,
    themesDir,
    themeName,
    themeFile: path.join(themesDir, `${themeName}.tmTheme`)
  };
}

export function detect(input = {}, env = process.env) {
  const paths = resolvePaths(input, env);
  const found = fs.existsSync(paths.configPath) || fs.existsSync(paths.codexHome);
  return { harness: HARNESS, found, paths };
}

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function plistSetting(foreground, fontStyle) {
  const lines = [];
  if (foreground) lines.push(`          <key>foreground</key><string>${xmlEscape(foreground)}</string>`);
  if (fontStyle) lines.push(`          <key>fontStyle</key><string>${xmlEscape(fontStyle)}</string>`);
  return lines.join('\n');
}

function scopeRule(name, scopes, foreground, fontStyle) {
  return `      <dict>
        <key>name</key><string>${xmlEscape(name)}</string>
        <key>scope</key><string>${xmlEscape(scopes)}</string>
        <key>settings</key>
        <dict>
${plistSetting(foreground, fontStyle)}
        </dict>
      </dict>`;
}

/** Build a Sublime Text `.tmTheme` XML document from normalized theme colors. */
export function buildTmTheme(themeInput) {
  const theme = describeTheme(themeInput).theme;
  const background = parseHex(theme.background);
  const foreground = parseHex(theme.foreground);
  const accent = parseHex(theme.accent);
  const accentForeground = parseHex(theme.accentForeground);
  const panel = parseHex(theme.panelBackground);
  const selection = mix(background, accent, 0.30);
  const lineHighlight = panel;
  const gutter = background;
  const gutterForeground = mix(background, foreground, 0.55);
  const invisibles = mix(background, foreground, 0.30);

  const comment = mix(background, foreground, 0.58);
  const keyword = ensureContrast(accent, background, 4.5);
  const stringColor = ensureContrast(mix(accent, { r: 158, g: 206, b: 106 }, 0.55), background, 4.5);
  const numberColor = ensureContrast(mix(accent, foreground, 0.25), background, 4.5);
  const functionColor = ensureContrast(mix(accent, foreground, 0.35), background, 4.5);
  const typeColor = ensureContrast(mix(accent, foreground, 0.55), background, 4.5);
  const operatorColor = mix(background, foreground, 0.72);
  const errorColor = ensureContrast(parseHex(theme.effectiveMode === 'light' ? '#B42318' : '#FF7B72'), background, 4.5);
  const addedColor = ensureContrast(parseHex(theme.effectiveMode === 'light' ? '#1A7F37' : '#3FB950'), background, 4.5);
  const removedColor = ensureContrast(parseHex(theme.effectiveMode === 'light' ? '#B42318' : '#FF7B72'), background, 4.5);

  const rules = [
    scopeRule('Comment', 'comment, punctuation.definition.comment', comment.hex, 'italic'),
    scopeRule('String', 'string, constant.other.symbol', stringColor.hex, ''),
    scopeRule('Number and constant', 'constant.numeric, constant.language, support.constant', numberColor.hex, ''),
    scopeRule('Keyword', 'keyword, storage.type, storage.modifier', keyword.hex, 'bold'),
    scopeRule('Function', 'entity.name.function, support.function, meta.function-call', functionColor.hex, ''),
    scopeRule('Type and class', 'entity.name.type, entity.name.class, entity.other.inherited-class, support.type, support.class', typeColor.hex, ''),
    scopeRule('Variable', 'variable, variable.parameter, meta.function.parameter', foreground.hex, ''),
    scopeRule('Operator', 'keyword.operator', operatorColor.hex, ''),
    scopeRule('Punctuation', 'punctuation, meta.brace', foreground.hex, ''),
    scopeRule('Tag', 'entity.name.tag', accent.hex, ''),
    scopeRule('Attribute', 'entity.other.attribute-name', accentForeground.hex, ''),
    scopeRule('Markup heading', 'markup.heading, entity.name.section', keyword.hex, 'bold'),
    scopeRule('Markup link', 'markup.underline.link', functionColor.hex, 'underline'),
    scopeRule('Markup inline code', 'markup.inline.raw, markup.raw', stringColor.hex, ''),
    scopeRule('Markup quote', 'markup.quote', comment.hex, 'italic'),
    scopeRule('Inserted', 'markup.inserted, meta.diff.header.to-file', addedColor.hex, ''),
    scopeRule('Deleted', 'markup.deleted, meta.diff.header.from-file', removedColor.hex, ''),
    scopeRule('Invalid', 'invalid', errorColor.hex, '')
  ];

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>name</key><string>${xmlEscape(theme.themeName || 'Exo Switch')}</string>
  <key>semanticClass</key><string>theme.exo-switch</string>
  <key>settings</key>
  <array>
    <dict>
      <key>settings</key>
      <dict>
        <key>background</key><string>${background.hex}</string>
        <key>foreground</key><string>${foreground.hex}</string>
        <key>caret</key><string>${accent.hex}</string>
        <key>selection</key><string>${selection.hex}</string>
        <key>selectionForeground</key><string>${foreground.hex}</string>
        <key>lineHighlight</key><string>${lineHighlight.hex}</string>
        <key>gutter</key><string>${gutter.hex}</string>
        <key>gutterForeground</key><string>${gutterForeground.hex}</string>
        <key>invisibles</key><string>${invisibles.hex}</string>
      </dict>
    </dict>
${rules.join('\n')}
  </array>
</dict>
</plist>
`;
}

function formatValue(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  return JSON.stringify(value);
}

/** Native `[tui]` keys that reproduce the requested options in Codex. */
export function buildTuiKeys(themeInput, layout = {}, themeName = DEFAULT_THEME_NAME) {
  const entries = [];
  entries.push(['theme', formatValue(sanitizeThemeName(themeName))]);
  if (Number.isInteger(layout.contentMaxWidth)) {
    entries.push(['max_conversation_width', String(Math.min(65535, Math.max(20, layout.contentMaxWidth)))]);
  }
  if (Number.isInteger(layout.sidebarWidthPercent)) {
    entries.push(['sidebar_width_percent', String(Math.min(99, Math.max(1, layout.sidebarWidthPercent)))]);
  }
  if (typeof layout.animations === 'boolean') entries.push(['animations', String(layout.animations)]);
  if (typeof layout.statusLineColors === 'boolean') entries.push(['status_line_use_colors', String(layout.statusLineColors)]);
  if (layout.effects && typeof layout.effects === 'object') {
    for (const key of EFFECT_KEYS) {
      if (typeof layout.effects[key] === 'boolean') entries.push([`effects.${key}`, String(layout.effects[key])]);
    }
  }
  return entries;
}

// The [tui] editor is the shared format-preserving TOML table editor from
// ../toml-table.mjs. These wrappers keep the adapter's historical API where
// changes are recorded as { tableCreated, previous: { key: rawLine | null } }.
export function tableHeaderName(line) {
  const parsed = parseTableHeader(line);
  return parsed ? parsed.name : null;
}

export function tuiTableRange(lines) {
  return findTableRange(lines, 'tui');
}

/** Insert/replace scalar or dotted keys inside [tui], preserving unrelated text and comments. */
export function applyTuiKeys(text, entries) {
  const result = applyTableEntries(text, 'tui', entries);
  if (!result.ok) return result;
  return {
    ok: true,
    text: result.text,
    changes: { tableCreated: result.changes.created, previous: result.changes.previous }
  };
}

/** Undo an applyTuiKeys change recorded in state (previous[key] is a raw line or null). */
export function restoreTuiKeys(text, changes) {
  if (!changes || !changes.previous) return { ok: true, text, restored: 0 };
  return restoreTableEntries(text, 'tui', {
    created: Boolean(changes.tableCreated),
    previous: changes.previous
  });
}

/** Read a scalar [tui] key for status reporting. */
export function readTuiValue(text, key) {
  return readTableValue(text, 'tui', key);
}

function parseScalar(raw) {
  if (raw === null || raw === undefined) return null;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  const number = Number(raw);
  if (raw !== '' && Number.isFinite(number)) return number;
  const quoted = /^"(.*)"$/.exec(raw);
  if (quoted) { try { return JSON.parse(raw); } catch { return quoted[1]; } }
  const single = /^'(.*)'$/.exec(raw);
  if (single) return single[1];
  return raw;
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

function backupFile(file, backupDir, prefix) {
  if (!fs.existsSync(file)) return null;
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(backupDir, `${prefix}-${stamp}${path.extname(file) || '.bak'}`);
  fs.copyFileSync(file, backup);
  return backup;
}

function unsupportedFor(themeInput, layoutInput) {
  const caps = capabilities();
  const requested = new Set(Object.keys(themeInput || {}).filter((k) => themeInput[k] !== undefined && themeInput[k] !== null));
  for (const key of Object.keys(layoutInput || {})) {
    if (layoutInput[key] !== undefined && layoutInput[key] !== null) {
      if (key === 'effects') {
        for (const effect of Object.keys(layoutInput.effects || {})) requested.add(`effects.${effect}`);
      } else requested.add(key);
    }
  }
  return caps.unsupported.filter((field) => requested.has(field) || field.startsWith('effects.'));
}

function appliedFields(themeInput, layoutInput) {
  const colors = ['foreground', 'background', 'accent', 'accentForeground', 'selectionColor', 'panelBackground']
    .filter((key) => themeInput && themeInput[key] !== undefined && themeInput[key] !== null);
  const layout = [];
  if (layoutInput) {
    if (Number.isInteger(layoutInput.contentMaxWidth)) layout.push('contentMaxWidth');
    if (Number.isInteger(layoutInput.sidebarWidthPercent)) layout.push('sidebarWidthPercent');
    if (typeof layoutInput.animations === 'boolean') layout.push('animations');
    if (typeof layoutInput.statusLineColors === 'boolean') layout.push('statusLineColors');
    if (layoutInput.effects && typeof layoutInput.effects === 'object') {
      for (const key of EFFECT_KEYS) if (typeof layoutInput.effects[key] === 'boolean') layout.push(`effects.${key}`);
    }
  }
  return { colors, layout };
}

export function apply({ theme, layout = {}, input = {}, env = process.env, stateDir, dryRun = false }) {
  const paths = resolvePaths(input, env);
  const described = describeTheme(theme);
  const normalizedTheme = described.theme;
  const entries = buildTuiKeys(normalizedTheme, layout, paths.themeName);
  const tmTheme = buildTmTheme({ ...normalizedTheme, themeName: paths.themeName });
  const existingText = fs.existsSync(paths.configPath) ? fs.readFileSync(paths.configPath, 'utf8') : '';
  const plan = applyTuiKeys(existingText, entries);
  if (!plan.ok) return { ok: false, harness: HARNESS, method: METHOD, message: plan.error };
  const stateFile = path.join(stateDir, 'codex.json');
  const prev = readJson(stateFile, null);
  const sameTarget = prev && prev.configPath === paths.configPath && prev.themeFile === paths.themeFile;
  const previous = { ...plan.changes.previous, ...(sameTarget ? prev.previous : {}) };
  const tableCreated = Boolean((sameTarget && prev.tableCreated) || plan.changes.tableCreated);
  const state = {
    harness: HARNESS,
    configPath: paths.configPath,
    themeFile: paths.themeFile,
    themeName: paths.themeName,
    previous,
    tableCreated,
    configBackup: sameTarget ? prev.configBackup : null,
    themeFileBackup: sameTarget ? prev.themeFileBackup : null,
    appliedAt: new Date().toISOString()
  };
  const applied = appliedFields(normalizedTheme, layout);
  const unsupported = unsupportedFor(normalizedTheme, layout);
  if (dryRun) {
    return {
      ok: true,
      harness: HARNESS,
      method: METHOD,
      dryRun: true,
      applied,
      unsupported,
      warnings: described.warnings,
      files: [
        { path: paths.configPath, action: existingText ? 'would-update' : 'would-create', keys: entries.map(([key]) => key) },
        { path: paths.themeFile, action: 'would-write', bytes: Buffer.byteLength(tmTheme) }
      ],
      notes: ['Dry run: nothing was written.']
    };
  }
  try {
    const backupDir = path.join(stateDir, 'backups');
    if (!state.configBackup && fs.existsSync(paths.configPath)) state.configBackup = backupFile(paths.configPath, backupDir, 'codex-config');
    if (!state.themeFileBackup && fs.existsSync(paths.themeFile)) state.themeFileBackup = backupFile(paths.themeFile, backupDir, `codex-theme-${paths.themeName}`);
    fs.mkdirSync(paths.themesDir, { recursive: true });
    writeText(paths.themeFile, tmTheme);
    writeText(paths.configPath, plan.text);
    writeText(stateFile, `${JSON.stringify(state, null, 2)}\n`);
  } catch (error) {
    return { ok: false, harness: HARNESS, method: METHOD, message: `Could not write Codex theme files: ${error.message}` };
  }
  return {
    ok: true,
    harness: HARNESS,
    method: METHOD,
    applied,
    unsupported,
    warnings: described.warnings,
    files: [
      { path: paths.configPath, action: 'updated', keys: entries.map(([key]) => key) },
      { path: paths.themeFile, action: 'written', bytes: Buffer.byteLength(tmTheme) }
    ],
    notes: [
      `Restart Codex or reopen its TUI to load the "${paths.themeName}" theme (also available in /theme).`,
      'Window borders, outer margins and corner radius are owned by the terminal emulator.'
    ]
  };
}

export function status({ input = {}, env = process.env, stateDir } = {}) {
  const paths = resolvePaths(input, env);
  const configExists = fs.existsSync(paths.configPath);
  const text = configExists ? fs.readFileSync(paths.configPath, 'utf8') : '';
  const selectedThemeRaw = readTuiValue(text, 'theme');
  const selectedTheme = selectedThemeRaw ? parseScalar(selectedThemeRaw) : null;
  const state = readJson(path.join(stateDir, 'codex.json'), null);
  return {
    ok: true,
    harness: HARNESS,
    method: METHOD,
    detected: detect(input, env).found,
    configPath: paths.configPath,
    configExists,
    themeFile: paths.themeFile,
    themeFileExists: fs.existsSync(paths.themeFile),
    themeName: paths.themeName,
    selectedTheme,
    managedTheme: selectedTheme === paths.themeName,
    layout: {
      maxConversationWidth: parseScalar(readTuiValue(text, 'max_conversation_width')),
      sidebarWidthPercent: parseScalar(readTuiValue(text, 'sidebar_width_percent')),
      animations: parseScalar(readTuiValue(text, 'animations')),
      statusLineColors: parseScalar(readTuiValue(text, 'status_line_use_colors')),
      effects: Object.fromEntries(EFFECT_KEYS.map((key) => [key, parseScalar(readTuiValue(text, `effects.${key}`))]))
    },
    stateManaged: Boolean(state)
  };
}

export function reset({ input = {}, env = process.env, stateDir } = {}) {
  const stateFile = path.join(stateDir, 'codex.json');
  const state = readJson(stateFile, null);
  if (!state) {
    return { ok: true, harness: HARNESS, method: METHOD, restored: false, notes: ['No saved Codex themer state; nothing to restore.'] };
  }
  const configPath = fs.existsSync(state.configPath) ? state.configPath : resolvePaths(input, env).configPath;
  try {
    if (fs.existsSync(configPath)) {
      const text = fs.readFileSync(configPath, 'utf8');
      const restored = restoreTuiKeys(text, { previous: state.previous, tableCreated: state.tableCreated });
      if (restored.ok) writeText(configPath, restored.text);
    }
    if (state.themeFileBackup && fs.existsSync(state.themeFileBackup)) {
      fs.mkdirSync(path.dirname(state.themeFile), { recursive: true });
      fs.copyFileSync(state.themeFileBackup, state.themeFile);
    } else if (state.themeFile && fs.existsSync(state.themeFile)) {
      fs.unlinkSync(state.themeFile);
    }
    if (fs.existsSync(stateFile)) fs.unlinkSync(stateFile);
  } catch (error) {
    return { ok: false, harness: HARNESS, method: METHOD, message: `Could not reset Codex theme: ${error.message}` };
  }
  return {
    ok: true,
    harness: HARNESS,
    method: METHOD,
    restored: true,
    files: [{ path: configPath, action: 'restored' }, { path: state.themeFile, action: state.themeFileBackup ? 'restored-backup' : 'removed' }],
    notes: ['Previous [tui] keys and theme file were restored. Restart Codex to apply the change.']
  };
}