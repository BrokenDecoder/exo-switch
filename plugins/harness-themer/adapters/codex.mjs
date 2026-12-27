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

// ---------------------------------------------------------------------------
// Minimal, format-preserving TOML table editor for the `[tui]` table.
// Handles only scalar keys and dotted keys inside a regular `[tui]` table.
// Inline `tui = { ... }` tables or top-level `tui.*` dotted keys are refused
// instead of risking a corrupt config.
// ---------------------------------------------------------------------------

export function tableHeaderName(line) {
  const match = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(?:#.*)?$/.exec(line);
  return match ? match[1].replace(/\s+/g, '') : null;
}

export function tuiTableRange(lines) {
  let header = -1;
  let inMultiline = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const tripleDouble = (line.match(/"""/g) || []).length;
    const tripleSingle = (line.match(/'''/g) || []).length;
    if (!inMultiline && header < 0 && tableHeaderName(line) === 'tui') {
      header = i;
      if (tripleDouble % 2 === 1 || tripleSingle % 2 === 1) inMultiline = !inMultiline;
      continue;
    }
    if (header >= 0 && !inMultiline && tableHeaderName(line) !== null) {
      return { header, end: i };
    }
    if (tripleDouble % 2 === 1 || tripleSingle % 2 === 1) inMultiline = !inMultiline;
  }
  if (header >= 0) return { header, end: lines.length };
  return null;
}

function escapeKey(key) {
  return key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function keyLineRegex(key) {
  return new RegExp(`^(\\s*)${escapeKey(key)}\\s*=\\s*(.*)$`);
}

function splitValueAndComment(rest) {
  let quote = null;
  let escape = false;
  for (let i = 0; i < rest.length; i += 1) {
    const ch = rest[i];
    if (quote) {
      if (escape) escape = false;
      else if (ch === '\\' && quote === '"') escape = true;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#') {
      return { value: rest.slice(0, i).trim(), comment: rest.slice(i) };
    }
  }
  return { value: rest.trim(), comment: '' };
}

function isMultilineValue(value) {
  return value.startsWith('"""') || value.startsWith("'''") || /^\[(?!.*\]\s*$)/.test(value) || /^\{(?!.*\}\s*$)/.test(value);
}

function refuseUnsupportedShapes(lines) {
  let inMultiline = false;
  for (const line of lines) {
    const tripleDouble = (line.match(/"""/g) || []).length;
    const tripleSingle = (line.match(/'''/g) || []).length;
    if (!inMultiline) {
      if (/^\s*tui\s*=\s*\{/.test(line)) {
        return 'The Codex config uses an inline `tui = { ... }` table. Expand it to a `[tui]` table before using the themer.';
      }
      if (/^\s*tui\.[A-Za-z0-9_.-]+\s*=/.test(line) && tableHeaderName(line) === null) {
        return 'The Codex config uses top-level dotted `tui.*` keys. Move them into a `[tui]` table before using the themer.';
      }
    }
    if (tripleDouble % 2 === 1 || tripleSingle % 2 === 1) inMultiline = !inMultiline;
  }
  return null;
}

function splitText(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const normalized = text.replace(/\r\n/g, '\n');
  const trailingNewline = normalized.endsWith('\n');
  const body = trailingNewline ? normalized.slice(0, -1) : normalized;
  return { eol, trailingNewline, lines: body === '' ? [] : body.split('\n') };
}

function joinText(parts) {
  const text = parts.lines.join(parts.eol);
  return parts.trailingNewline || parts.lines.length ? `${text}${parts.eol}` : text;
}

/** Insert/replace scalar keys inside `[tui]`, preserving unrelated text and comments. */
export function applyTuiKeys(text, entries) {
  const parts = splitText(text);
  const refused = refuseUnsupportedShapes(parts.lines);
  if (refused) return { ok: false, error: refused };
  const range = tuiTableRange(parts.lines);
  const previous = {};
  if (!range) {
    const lines = parts.lines.slice();
    if (lines.length && lines[lines.length - 1].trim() !== '') lines.push('');
    lines.push('[tui]');
    for (const [key, value] of entries) {
      lines.push(`${key} = ${value}`);
      previous[key] = null;
    }
    parts.lines = lines;
    return { ok: true, text: joinText(parts), changes: { tableCreated: true, previous } };
  }
  const lines = parts.lines.slice();
  let insertAt = range.end;
  while (insertAt > range.header + 1 && lines[insertAt - 1].trim() === '') insertAt -= 1;
  const missing = [];
  for (const [key, value] of entries) {
    const regex = keyLineRegex(key);
    let foundIndex = -1;
    for (let i = range.header + 1; i < range.end; i += 1) {
      if (regex.test(lines[i])) { foundIndex = i; break; }
    }
    if (foundIndex >= 0) {
      const match = regex.exec(lines[foundIndex]);
      const indent = match[1];
      const { value: existingValue, comment } = splitValueAndComment(match[2]);
      if (isMultilineValue(existingValue)) {
        return { ok: false, error: `[tui] ${key} uses a multi-line value; edit it manually before using the themer.` };
      }
      previous[key] = lines[foundIndex];
      lines[foundIndex] = `${indent}${key} = ${value}${comment ? ` ${comment}` : ''}`;
    } else {
      missing.push(`${key} = ${value}`);
      previous[key] = null;
    }
  }
  if (missing.length) lines.splice(insertAt, 0, ...missing);
  parts.lines = lines;
  return { ok: true, text: joinText(parts), changes: { tableCreated: false, previous } };
}

/** Undo an `applyTuiKeys` change recorded in state (`previous[key]` is a raw line or null). */
export function restoreTuiKeys(text, changes) {
  if (!changes || !changes.previous) return { ok: true, text, restored: 0 };
  const parts = splitText(text);
  const range = tuiTableRange(parts.lines);
  const lines = parts.lines.slice();
  let restored = 0;
  if (!range) {
    const linesToInsert = Object.entries(changes.previous).filter(([, raw]) => typeof raw === 'string').map(([, raw]) => raw);
    if (!linesToInsert.length) return { ok: true, text, restored: 0 };
    if (lines.length && lines[lines.length - 1].trim() !== '') lines.push('');
    lines.push('[tui]', ...linesToInsert);
    parts.lines = lines;
    return { ok: true, text: joinText(parts), restored: linesToInsert.length };
  }
  const insertAt = range.end;
  const inserts = [];
  for (const [key, previousLine] of Object.entries(changes.previous)) {
    const regex = keyLineRegex(key);
    let found = -1;
    for (let i = range.header + 1; i < range.end; i += 1) {
      if (regex.test(lines[i])) { found = i; break; }
    }
    if (previousLine === null || previousLine === undefined) {
      if (found >= 0) { lines.splice(found, 1); restored += 1; }
    } else if (found >= 0) {
      lines[found] = previousLine;
      restored += 1;
    } else {
      inserts.push(previousLine);
      restored += 1;
    }
  }
  if (inserts.length) lines.splice(insertAt, 0, ...inserts);
  if (changes.tableCreated) {
    const nextRange = tuiTableRange(lines);
    if (nextRange) {
      const hasContent = lines.slice(nextRange.header + 1, nextRange.end).some((line) => {
        const trimmed = line.trim();
        return trimmed !== '' && !trimmed.startsWith('#');
      });
      if (!hasContent) {
        const removeCount = nextRange.end - nextRange.header;
        lines.splice(nextRange.header, removeCount);
        while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
      }
    }
  }
  parts.lines = lines;
  return { ok: true, text: joinText(parts), restored };
}

/** Read a scalar `[tui]` key for status reporting. */
export function readTuiValue(text, key) {
  const parts = splitText(text);
  const range = tuiTableRange(parts.lines);
  if (!range) return null;
  const regex = keyLineRegex(key);
  for (let i = range.header + 1; i < range.end; i += 1) {
    const match = regex.exec(parts.lines[i]);
    if (match) return splitValueAndComment(match[2]).value;
  }
  return null;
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