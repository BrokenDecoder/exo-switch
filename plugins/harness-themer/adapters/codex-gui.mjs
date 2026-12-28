// Native Codex Desktop (GUI) adapter for the Exo Switch harness themer.
//
// The Codex app stores its appearance settings in the same `$CODEX_HOME/config.toml`
// as the CLI, under the `[desktop]` table:
//
//   [desktop]
//   appearanceTheme = "dark"                      # system | light | dark
//   sansFontSize = 14                             # 11..16
//   codeFontSize = 12                             # 8..24
//   appearanceDiffMarkerStyle = "color"           # color | symbols
//   useFontSmoothing = true
//   usePointerCursors = true
//   reduced-motion-preference = "off"             # system | on | off
//
//   [desktop.appearanceDarkChromeTheme]
//   accent = "#d97757"
//   accentSource = "custom"
//   contrast = 60                                 # 0..100
//   ink = "#e7edf7"
//   opaqueWindows = true
//   surface = "#0c1320"
//
//   [desktop.appearanceDarkChromeTheme.fonts]
//
//   [desktop.appearanceDarkChromeTheme.semanticColors]
//   diffAdded = "#3fb950"
//   diffRemoved = "#ff7b72"
//   skill = "#ad7bf9"
//
// Everything here is edited in place with the shared TOML table editor; no
// patching or style injection is used. Window corner radius, borders and font
// faces are not part of the native chrome theme and stay unsupported.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import themeLib from '../theme.cjs';
import { applyTableEntries, restoreTableEntries, readTableValue, hasTable } from '../toml-table.mjs';

const { describeTheme, ensureContrast, mix, parseHex } = themeLib;

export const HARNESS = 'codex-gui';
export const METHOD = 'native-config';

const CHROME_TABLES = {
  dark: { table: 'desktop.appearanceDarkChromeTheme', defaultContrast: 60 },
  light: { table: 'desktop.appearanceLightChromeTheme', defaultContrast: 45 }
};

export function capabilities() {
  return {
    harness: HARNESS,
    label: 'Codex Desktop (GUI)',
    method: METHOD,
    native: [
      'foreground', 'background', 'accent', 'mode',
      'contrast', 'opaqueWindows', 'sansFontSize', 'codeFontSize',
      'animations', 'diffMarkerStyle', 'useFontSmoothing', 'usePointerCursors'
    ],
    approximated: [
      'diffAdded/diffRemoved/skill semantic colors are derived from the palette because the theme model has no semantic-color fields',
      'foreground fills the chrome ink token; muted/weak text and elevated surfaces are derived by the app from ink/surface/contrast'
    ],
    unsupported: [
      'sidebarBackground', 'panelBackground', 'popoverBackground', 'userMessageBackground',
      'accentForeground', 'borderColor', 'borderThickness', 'cornerRadius', 'selectionColor',
      'effects', 'contentMaxWidth', 'sidebarWidthPercent', 'statusLineColors',
      'promptMaxWidth', 'promptMaxHeight', 'diffStyle', 'scrollSpeed', 'scrollAcceleration', 'mouse'
    ],
    notes: [
      'The Codex app reads [desktop] from the same $CODEX_HOME/config.toml as the CLI.',
      'Chrome themes expose surface, ink, accent, contrast, opaqueWindows and semanticColors; window radius, borders and font faces are owned by the app.',
      'mode is written to desktop.appearanceTheme: auto resolves to the palette effective mode, because the app derives different tint alphas for light and dark variants.',
      'Only the chrome theme for the effective mode is managed; the other variant is left untouched.',
      'Restart the Codex app (or reload its window) to pick up config changes.'
    ]
  };
}

export function resolvePaths(input = {}, env = process.env) {
  const opts = input && typeof input === 'object' ? input : {};
  const codexHome = opts.home || opts.codexHome || env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const home = path.resolve(String(codexHome));
  const configPath = opts.configPath ? path.resolve(String(opts.configPath)) : path.join(home, 'config.toml');
  return { codexHome: home, configPath };
}

export function detect(input = {}, env = process.env) {
  const paths = resolvePaths(input, env);
  let found = false;
  try {
    if (fs.existsSync(paths.configPath)) {
      found = hasTable(fs.readFileSync(paths.configPath, 'utf8'), 'desktop');
    }
  } catch {
    found = false;
  }
  return { harness: HARNESS, found, paths };
}

function json(value) {
  return JSON.stringify(String(value));
}

function lowerHex(value) {
  return String(value).toLowerCase();
}

/** Build the [desktop] + chrome theme table entries for the normalized theme and layout. */
export function buildDesktopTables(themeInput, layout = {}) {
  const theme = describeTheme(themeInput).theme;
  const scheme = theme.effectiveMode === 'light' ? 'light' : 'dark';
  const chrome = CHROME_TABLES[scheme];
  const background = parseHex(theme.background);
  const foreground = parseHex(theme.foreground);
  const accent = parseHex(theme.accent);
  const isLight = scheme === 'light';

  const contrast = Number.isInteger(layout.contrast) && layout.contrast >= 0 && layout.contrast <= 100
    ? layout.contrast
    : chrome.defaultContrast;
  const opaqueWindows = typeof layout.opaqueWindows === 'boolean' ? layout.opaqueWindows : true;

  const diffAdded = ensureContrast(parseHex(isLight ? '#1A7F37' : '#3FB950'), background, 4.5);
  const diffRemoved = ensureContrast(parseHex(isLight ? '#B42318' : '#FF7B72'), background, 4.5);
  const skill = ensureContrast(mix(accent, foreground, 0.25), background, 4.5);

  const desktopEntries = [['appearanceTheme', json(scheme)]];
  if (Number.isInteger(layout.sansFontSize)) desktopEntries.push(['sansFontSize', String(layout.sansFontSize)]);
  if (Number.isInteger(layout.codeFontSize)) desktopEntries.push(['codeFontSize', String(layout.codeFontSize)]);
  if (layout.diffMarkerStyle === 'color' || layout.diffMarkerStyle === 'symbols') {
    desktopEntries.push(['appearanceDiffMarkerStyle', json(layout.diffMarkerStyle)]);
  }
  if (typeof layout.useFontSmoothing === 'boolean') desktopEntries.push(['useFontSmoothing', String(layout.useFontSmoothing)]);
  if (typeof layout.usePointerCursors === 'boolean') desktopEntries.push(['usePointerCursors', String(layout.usePointerCursors)]);
  if (typeof layout.animations === 'boolean') {
    desktopEntries.push(['reduced-motion-preference', json(layout.animations ? 'off' : 'on')]);
  }

  return [
    { table: 'desktop', entries: desktopEntries },
    {
      table: chrome.table,
      entries: [
        ['accent', json(lowerHex(theme.accent))],
        ['accentSource', '"custom"'],
        ['contrast', String(contrast)],
        ['ink', json(lowerHex(theme.foreground))],
        ['opaqueWindows', String(opaqueWindows)],
        ['surface', json(lowerHex(theme.background))]
      ]
    },
    { table: `${chrome.table}.fonts`, entries: [] },
    {
      table: `${chrome.table}.semanticColors`,
      entries: [
        ['diffAdded', json(lowerHex(diffAdded.hex))],
        ['diffRemoved', json(lowerHex(diffRemoved.hex))],
        ['skill', json(lowerHex(skill.hex))]
      ]
    }
  ];
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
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

function parseScalar(raw) {
  if (raw === null || raw === undefined) return null;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  const number = Number(raw);
  if (raw !== '' && Number.isFinite(number)) return number;
  const quoted = /^"(.*)"$/.exec(raw);
  if (quoted) {
    try { return JSON.parse(raw); } catch { return quoted[1]; }
  }
  const single = /^'(.*)'$/.exec(raw);
  if (single) return single[1];
  return raw;
}

function mergeTableChanges(previousTables, nextTables) {
  const old = new Map((Array.isArray(previousTables) ? previousTables : []).map((item) => [item.table, item]));
  const merged = nextTables.map((item) => {
    const prev = old.get(item.table);
    if (!prev || !prev.changes) return item;
    const previous = { ...(prev.changes.previous || {}) };
    for (const [key, value] of Object.entries(item.changes.previous || {})) {
      if (!Object.prototype.hasOwnProperty.call(previous, key)) previous[key] = value;
    }
    return {
      table: item.table,
      changes: {
        created: Boolean(prev.changes.created || item.changes.created),
        previous
      }
    };
  });
  for (const [table, prev] of old) {
    if (!merged.some((item) => item.table === table)) merged.push(prev);
  }
  return merged;
}

function requestedLayoutKeys(layoutInput) {
  const keys = [];
  if (!layoutInput || typeof layoutInput !== 'object') return keys;
  for (const key of ['contrast', 'opaqueWindows', 'sansFontSize', 'codeFontSize', 'diffMarkerStyle', 'useFontSmoothing', 'usePointerCursors', 'animations']) {
    if (layoutInput[key] !== undefined && layoutInput[key] !== null) keys.push(key);
  }
  return keys;
}

function unsupportedFor(themeInput, layoutInput) {
  const caps = capabilities();
  const requested = new Set(Object.keys(themeInput || {}).filter((key) => themeInput[key] !== undefined && themeInput[key] !== null));
  for (const key of Object.keys(layoutInput || {})) {
    if (layoutInput[key] !== undefined && layoutInput[key] !== null) requested.add(key);
  }
  return caps.unsupported.filter((field) => requested.has(field));
}

function appliedFields(themeInput, layoutInput) {
  const colors = ['foreground', 'background', 'accent', 'mode']
    .filter((key) => themeInput && themeInput[key] !== undefined && themeInput[key] !== null);
  return { colors, layout: requestedLayoutKeys(layoutInput) };
}

function chromeStatus(text, scheme) {
  const table = CHROME_TABLES[scheme].table;
  return {
    table,
    present: hasTable(text, table),
    accent: parseScalar(readTableValue(text, table, 'accent')),
    accentSource: parseScalar(readTableValue(text, table, 'accentSource')),
    contrast: parseScalar(readTableValue(text, table, 'contrast')),
    ink: parseScalar(readTableValue(text, table, 'ink')),
    opaqueWindows: parseScalar(readTableValue(text, table, 'opaqueWindows')),
    surface: parseScalar(readTableValue(text, table, 'surface')),
    fontsTable: hasTable(text, `${table}.fonts`),
    semanticColors: {
      diffAdded: parseScalar(readTableValue(text, `${table}.semanticColors`, 'diffAdded')),
      diffRemoved: parseScalar(readTableValue(text, `${table}.semanticColors`, 'diffRemoved')),
      skill: parseScalar(readTableValue(text, `${table}.semanticColors`, 'skill'))
    }
  };
}

export function apply({ theme, layout = {}, input = {}, env = process.env, stateDir, dryRun = false }) {
  const paths = resolvePaths(input, env);
  const described = describeTheme(theme);
  const normalizedTheme = described.theme;
  const tables = buildDesktopTables(normalizedTheme, layout);
  const existingText = fs.existsSync(paths.configPath) ? fs.readFileSync(paths.configPath, 'utf8') : '';

  let plannedText = existingText;
  const plannedTables = [];
  for (const { table, entries } of tables) {
    const plan = applyTableEntries(plannedText, table, entries);
    if (!plan.ok) return { ok: false, harness: HARNESS, method: METHOD, message: plan.error };
    plannedText = plan.text;
    plannedTables.push({ table, changes: plan.changes });
  }

  const stateFile = path.join(stateDir, 'codex-gui.json');
  const prev = readJson(stateFile, null);
  const sameTarget = Boolean(prev && prev.configPath === paths.configPath);
  const state = {
    harness: HARNESS,
    configPath: paths.configPath,
    tables: mergeTableChanges(sameTarget ? prev.tables : [], plannedTables),
    configBackup: sameTarget ? prev.configBackup : null,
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
        {
          path: paths.configPath,
          action: existingText ? 'would-update' : 'would-create',
          tables: tables.map((item) => item.table),
          keys: tables.flatMap((item) => item.entries.map(([key]) => `${item.table}.${key}`))
        }
      ],
      notes: ['Dry run: nothing was written.']
    };
  }

  try {
    const backupDir = path.join(stateDir, 'backups');
    if (!state.configBackup && fs.existsSync(paths.configPath)) {
      state.configBackup = backupFile(paths.configPath, backupDir, 'codex-gui-config');
    }
    writeText(paths.configPath, plannedText);
    writeText(stateFile, `${JSON.stringify(state, null, 2)}\n`);
  } catch (error) {
    return { ok: false, harness: HARNESS, method: METHOD, message: `Could not write Codex GUI theme settings: ${error.message}` };
  }

  return {
    ok: true,
    harness: HARNESS,
    method: METHOD,
    applied,
    unsupported,
    warnings: described.warnings,
    files: [
      {
        path: paths.configPath,
        action: existingText ? 'updated' : 'created',
        tables: tables.map((item) => item.table),
        keys: tables.flatMap((item) => item.entries.map(([key]) => `${item.table}.${key}`))
      }
    ],
    notes: [
      `Wrote the ${normalizedTheme.effectiveMode} chrome theme and [desktop] appearance keys to ${paths.configPath}.`,
      'Restart the Codex app (or reload its window) to pick up the change.',
      'Corner radius, borders and font faces are not exposed by the Codex chrome theme and stay untouched.'
    ]
  };
}

export function status({ input = {}, env = process.env, stateDir } = {}) {
  const paths = resolvePaths(input, env);
  const configExists = fs.existsSync(paths.configPath);
  const text = configExists ? fs.readFileSync(paths.configPath, 'utf8') : '';
  const state = readJson(path.join(stateDir, 'codex-gui.json'), null);
  return {
    ok: true,
    harness: HARNESS,
    method: METHOD,
    detected: detect(input, env).found,
    configPath: paths.configPath,
    configExists,
    desktopTable: hasTable(text, 'desktop'),
    appearanceTheme: parseScalar(readTableValue(text, 'desktop', 'appearanceTheme')),
    layout: {
      sansFontSize: parseScalar(readTableValue(text, 'desktop', 'sansFontSize')),
      codeFontSize: parseScalar(readTableValue(text, 'desktop', 'codeFontSize')),
      diffMarkerStyle: parseScalar(readTableValue(text, 'desktop', 'appearanceDiffMarkerStyle')),
      useFontSmoothing: parseScalar(readTableValue(text, 'desktop', 'useFontSmoothing')),
      usePointerCursors: parseScalar(readTableValue(text, 'desktop', 'usePointerCursors')),
      reducedMotion: parseScalar(readTableValue(text, 'desktop', 'reduced-motion-preference'))
    },
    chromeThemes: {
      dark: chromeStatus(text, 'dark'),
      light: chromeStatus(text, 'light')
    },
    stateManaged: Boolean(state)
  };
}

export function reset({ input = {}, env = process.env, stateDir } = {}) {
  const stateFile = path.join(stateDir, 'codex-gui.json');
  const state = readJson(stateFile, null);
  if (!state) {
    return { ok: true, harness: HARNESS, method: METHOD, restored: false, notes: ['No saved Codex GUI themer state; nothing to restore.'] };
  }
  const configPath = fs.existsSync(state.configPath) ? state.configPath : resolvePaths(input, env).configPath;
  try {
    if (fs.existsSync(configPath)) {
      let text = fs.readFileSync(configPath, 'utf8');
      for (const item of [...(state.tables || [])].reverse()) {
        const restored = restoreTableEntries(text, item.table, item.changes);
        if (restored.ok) text = restored.text;
      }
      writeText(configPath, text);
    }
    if (fs.existsSync(stateFile)) fs.unlinkSync(stateFile);
  } catch (error) {
    return { ok: false, harness: HARNESS, method: METHOD, message: `Could not reset Codex GUI theme: ${error.message}` };
  }
  return {
    ok: true,
    harness: HARNESS,
    method: METHOD,
    restored: true,
    files: [{ path: configPath, action: 'restored' }],
    notes: ['Previous [desktop] appearance keys were restored. Restart the Codex app to apply the change.']
  };
}
