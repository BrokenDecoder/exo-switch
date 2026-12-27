// Native OpenCode adapter for the Exo Switch harness themer demo.
//
// OpenCode loads custom TUI themes from `<configDir>/themes/<name>.json`
// (the shape below matches its built-in themes) and selects one with the
// `theme` key of its CLI config (`cli.json`, schema
// https://opencode.ai/v2/cli.json, migrated from tui.json). Prompt size,
// diff style, scroll and mouse behaviour are native CLI config keys.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import themeLib from '../theme.cjs';

const { describeTheme, ensureContrast, mix, parseHex } = themeLib;

export const HARNESS = 'opencode';
export const METHOD = 'native-config';

const DEFAULT_THEME_NAME = 'exo-switch';

export function capabilities() {
  return {
    harness: HARNESS,
    label: 'OpenCode TUI',
    method: METHOD,
    native: [
      'foreground', 'background', 'accent', 'accentForeground', 'panelBackground', 'borderColor',
      'contentMaxWidth', 'promptMaxWidth', 'promptMaxHeight', 'diffStyle', 'scrollSpeed',
      'scrollAcceleration', 'mouse'
    ],
    approximated: [
      'backgroundPanel uses panelBackground; backgroundElement uses the derived surface 2',
      'borderActive uses accent; borderSubtle uses the derived border tint',
      'sidebarBackground/popoverBackground/userMessageBackground do not exist as separate OpenCode tokens'
    ],
    unsupported: [
      'borderThickness', 'cornerRadius', 'sidebarBackground', 'popoverBackground', 'userMessageBackground',
      'selectionColor', 'animations', 'effects', 'sidebarWidthPercent', 'statusLineColors'
    ],
    notes: [
      'OpenCode is a terminal UI: window borders, outer margins and corner radius are owned by the terminal emulator.',
      'Custom themes are read from <configDir>/themes/*.json; the file name is the theme name.'
    ]
  };
}

export function sanitizeThemeName(raw) {
  const value = String(raw ?? '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-._]+|[-._]+$/g, '');
  return (value || DEFAULT_THEME_NAME).slice(0, 48);
}

export function resolvePaths(input = {}, env = process.env) {
  const opts = input && typeof input === 'object' ? input : {};
  let base;
  if (opts.configDir) {
    base = path.resolve(String(opts.configDir));
  } else if (env.OPENCODE_CONFIG_DIR) {
    base = path.resolve(env.OPENCODE_CONFIG_DIR);
  } else if (process.platform === 'win32' || process.platform === 'darwin') {
    base = path.join(os.homedir(), '.config', 'opencode');
  } else {
    const xdg = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(os.homedir(), '.config');
    base = path.join(xdg, 'opencode');
  }
  const legacy = path.join(base, 'tui.json');
  const preferred = path.join(base, 'cli.json');
  const configPath = opts.configPath
    ? path.resolve(String(opts.configPath))
    : (fs.existsSync(preferred) ? preferred : (fs.existsSync(legacy) ? legacy : preferred));
  const themesDir = opts.themesDir ? path.resolve(String(opts.themesDir)) : path.join(base, 'themes');
  const themeName = sanitizeThemeName(opts.themeName);
  return {
    configDir: base,
    configPath,
    legacyConfigPath: legacy,
    opencodeJson: path.join(base, 'opencode.json'),
    themesDir,
    themeName,
    themeFile: path.join(themesDir, `${themeName}.json`)
  };
}

export function detect(input = {}, env = process.env) {
  const paths = resolvePaths(input, env);
  const found = fs.existsSync(paths.configDir) || fs.existsSync(paths.configPath) || fs.existsSync(paths.opencodeJson);
  return { harness: HARNESS, found, paths };
}

/** Build the native OpenCode theme JSON (all tokens resolved to hex strings). */
export function buildOpenCodeTheme(themeInput) {
  const theme = describeTheme(themeInput).theme;
  const background = parseHex(theme.background);
  const foreground = parseHex(theme.foreground);
  const accent = parseHex(theme.accent);
  const accentForeground = parseHex(theme.accentForeground);
  const panel = parseHex(theme.panelBackground);
  const border = theme.borderColor ? parseHex(theme.borderColor) : mix(background, foreground, 0.16);
  const borderSubtle = theme.borderColor ? mix(border, background, 0.35) : mix(background, foreground, 0.09);
  const surface2 = mix(background, foreground, 0.058);
  const muted = mix(background, foreground, 0.66);
  const faint = mix(background, foreground, 0.72);
  const strong = mix(background, foreground, 0.82);
  const light = theme.effectiveMode === 'light';
  const error = ensureContrast(parseHex(light ? '#B42318' : '#FF7B72'), background, 4.5);
  const warning = ensureContrast(parseHex(light ? '#8A5A00' : '#E3B341'), background, 4.5);
  const success = ensureContrast(parseHex(light ? '#1A7F37' : '#3FB950'), background, 4.5);
  const info = ensureContrast(parseHex(light ? '#0969DA' : '#58A6FF'), background, 4.5);
  const primary = ensureContrast(accent, background, 4.5);
  const secondary = ensureContrast(mix(accent, foreground, 0.35), background, 4.5);
  const keywordColor = ensureContrast(accent, background, 4.5);
  const functionColor = ensureContrast(mix(accent, foreground, 0.35), background, 4.5);
  const typeColor = ensureContrast(mix(accent, foreground, 0.55), background, 4.5);

  return {
    $schema: 'https://opencode.ai/theme.json',
    defs: {},
    theme: {
      primary: primary.hex,
      secondary: secondary.hex,
      accent: accent.hex,
      error: error.hex,
      warning: warning.hex,
      success: success.hex,
      info: info.hex,
      text: foreground.hex,
      textMuted: muted.hex,
      background: background.hex,
      backgroundPanel: panel.hex,
      backgroundElement: surface2.hex,
      border: border.hex,
      borderActive: accent.hex,
      borderSubtle: borderSubtle.hex,
      diffAdded: success.hex,
      diffRemoved: error.hex,
      diffContext: muted.hex,
      diffHunkHeader: info.hex,
      diffHighlightAdded: ensureContrast(mix(success, foreground, 0.35), background, 4.5).hex,
      diffHighlightRemoved: ensureContrast(mix(error, foreground, 0.35), background, 4.5).hex,
      diffAddedBg: mix(background, success, 0.18).hex,
      diffRemovedBg: mix(background, error, 0.18).hex,
      diffContextBg: panel.hex,
      diffLineNumber: muted.hex,
      diffAddedLineNumberBg: mix(background, success, 0.12).hex,
      diffRemovedLineNumberBg: mix(background, error, 0.12).hex,
      markdownText: foreground.hex,
      markdownHeading: primary.hex,
      markdownLink: info.hex,
      markdownLinkText: secondary.hex,
      markdownCode: success.hex,
      markdownBlockQuote: muted.hex,
      markdownEmph: accent.hex,
      markdownStrong: foreground.hex,
      markdownHorizontalRule: border.hex,
      markdownListItem: info.hex,
      markdownListEnumeration: info.hex,
      markdownImage: info.hex,
      markdownImageText: info.hex,
      markdownCodeBlock: strong.hex,
      syntaxComment: muted.hex,
      syntaxKeyword: keywordColor.hex,
      syntaxFunction: functionColor.hex,
      syntaxVariable: foreground.hex,
      syntaxString: success.hex,
      syntaxNumber: accent.hex,
      syntaxType: typeColor.hex,
      syntaxOperator: faint.hex,
      syntaxPunctuation: foreground.hex
    }
  };
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function pathKey(segments) {
  return segments.join('.');
}

function getAt(obj, segments) {
  let cursor = obj;
  for (const segment of segments) {
    if (cursor === null || typeof cursor !== 'object') return { exists: false, value: undefined };
    if (!Object.prototype.hasOwnProperty.call(cursor, segment)) return { exists: false, value: undefined };
    cursor = cursor[segment];
  }
  return { exists: true, value: cursor };
}

function setAt(obj, segments, value) {
  let cursor = obj;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const segment = segments[i];
    if (!cursor[segment] || typeof cursor[segment] !== 'object' || Array.isArray(cursor[segment])) cursor[segment] = {};
    cursor = cursor[segment];
  }
  cursor[segments[segments.length - 1]] = value;
}

function deleteAt(obj, segments) {
  let cursor = obj;
  for (let i = 0; i < segments.length - 1; i += 1) {
    if (!cursor || typeof cursor !== 'object') return;
    cursor = cursor[segments[i]];
    if (!cursor) return;
  }
  if (cursor && typeof cursor === 'object') delete cursor[segments[segments.length - 1]];
}

/** Compute the CLI config update and the previous values needed to revert it. */
export function buildCliPatch(existing, themeName, layout = {}) {
  const next = existing && typeof existing === 'object' && !Array.isArray(existing) ? cloneJson(existing) : {};
  const changes = new Map();
  const set = (segments, value) => {
    const key = pathKey(segments);
    if (!changes.has(key)) {
      const before = getAt(next, segments);
      changes.set(key, { path: segments, had: before.exists, ...(before.exists ? { value: before.value } : {}) });
    }
    setAt(next, segments, value);
  };

  if (!('$schema' in next)) set(['$schema'], 'https://opencode.ai/v2/cli.json');
  set(['theme'], sanitizeThemeName(themeName));

  if (Number.isInteger(layout.promptMaxHeight) && layout.promptMaxHeight >= 0 && layout.promptMaxHeight <= 200) {
    set(['prompt', 'max_height'], layout.promptMaxHeight);
  }
  if (layout.promptMaxWidth === 'auto' || (Number.isInteger(layout.promptMaxWidth) && layout.promptMaxWidth >= 20 && layout.promptMaxWidth <= 500)) {
    set(['prompt', 'max_width'], layout.promptMaxWidth);
  } else if (Number.isInteger(layout.contentMaxWidth) && layout.contentMaxWidth >= 20 && layout.contentMaxWidth <= 500) {
    set(['prompt', 'max_width'], layout.contentMaxWidth);
  }
  if (layout.diffStyle === 'auto' || layout.diffStyle === 'stacked') set(['diff_style'], layout.diffStyle);
  if (typeof layout.scrollSpeed === 'number' && Number.isFinite(layout.scrollSpeed)) {
    set(['scroll_speed'], Math.min(20, Math.max(0.25, Number(layout.scrollSpeed.toFixed(2)))));
  }
  if (typeof layout.scrollAcceleration === 'boolean') set(['scroll_acceleration', 'enabled'], layout.scrollAcceleration);
  if (typeof layout.mouse === 'boolean') set(['mouse'], layout.mouse);

  return { next, changes: [...changes.values()] };
}

function restoreCliConfig(existing, changes) {
  const next = existing && typeof existing === 'object' && !Array.isArray(existing) ? cloneJson(existing) : {};
  for (const change of [...changes].reverse()) {
    if (change.had) setAt(next, change.path, change.value);
    else deleteAt(next, change.path);
  }
  for (const objectKey of ['prompt', 'scroll_acceleration']) {
    if (next[objectKey] && typeof next[objectKey] === 'object' && Object.keys(next[objectKey]).length === 0) delete next[objectKey];
  }
  return next;
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return fallback; }
}

function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

function backupFile(file, backupDir, prefix) {
  if (!fs.existsSync(file)) return null;
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(backupDir, `${prefix}-${stamp}.json`);
  fs.copyFileSync(file, backup);
  return backup;
}

function unsupportedFor(themeInput, layoutInput) {
  const requested = new Set(Object.keys(themeInput || {}).filter((key) => themeInput[key] !== undefined && themeInput[key] !== null));
  for (const key of Object.keys(layoutInput || {})) {
    if (layoutInput[key] !== undefined && layoutInput[key] !== null) requested.add(key);
  }
  return capabilities().unsupported.filter((field) => requested.has(field));
}

function appliedFields(themeInput, layoutInput) {
  const colors = ['foreground', 'background', 'accent', 'accentForeground', 'panelBackground', 'borderColor']
    .filter((key) => themeInput && themeInput[key] !== undefined && themeInput[key] !== null);
  const layout = [];
  if (layoutInput) {
    if (Number.isInteger(layoutInput.promptMaxHeight)) layout.push('promptMaxHeight');
    if (layoutInput.promptMaxWidth === 'auto' || Number.isInteger(layoutInput.promptMaxWidth) || Number.isInteger(layoutInput.contentMaxWidth)) {
      layout.push(layoutInput.promptMaxWidth === undefined ? 'contentMaxWidth' : 'promptMaxWidth');
    }
    if (layoutInput.diffStyle === 'auto' || layoutInput.diffStyle === 'stacked') layout.push('diffStyle');
    if (typeof layoutInput.scrollSpeed === 'number' && Number.isFinite(layoutInput.scrollSpeed)) layout.push('scrollSpeed');
    if (typeof layoutInput.scrollAcceleration === 'boolean') layout.push('scrollAcceleration');
    if (typeof layoutInput.mouse === 'boolean') layout.push('mouse');
  }
  return { colors, layout };
}

export function apply({ theme, layout = {}, input = {}, env = process.env, stateDir, dryRun = false }) {
  const paths = resolvePaths(input, env);
  const described = describeTheme(theme);
  const normalizedTheme = described.theme;
  const themeJson = buildOpenCodeTheme(normalizedTheme);
  const themeText = `${JSON.stringify(themeJson, null, 2)}\n`;
  const configExists = fs.existsSync(paths.configPath);
  let existingConfig = {};
  if (configExists) {
    try {
      existingConfig = JSON.parse(fs.readFileSync(paths.configPath, 'utf8').replace(/^\uFEFF/, ''));
    } catch (error) {
      return { ok: false, harness: HARNESS, method: METHOD, message: `OpenCode CLI config at ${paths.configPath} is not strict JSON (${error.message}); no files were changed.` };
    }
    if (!existingConfig || typeof existingConfig !== 'object' || Array.isArray(existingConfig)) existingConfig = {};
  }
  const plan = buildCliPatch(existingConfig, paths.themeName, layout);
  const stateFile = path.join(stateDir, 'opencode.json');
  const prev = readJson(stateFile, null);
  const sameTarget = prev && prev.configPath === paths.configPath && prev.themeFile === paths.themeFile;
  const mergedChanges = new Map();
  for (const change of plan.changes) mergedChanges.set(pathKey(change.path), change);
  if (sameTarget && Array.isArray(prev.changes)) {
    for (const old of prev.changes) mergedChanges.set(pathKey(old.path), old);
  }
  const state = {
    harness: HARNESS,
    configDir: paths.configDir,
    configPath: paths.configPath,
    themeFile: paths.themeFile,
    themeName: paths.themeName,
    created: sameTarget ? prev.created : !configExists,
    changes: [...mergedChanges.values()],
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
        { path: paths.configPath, action: configExists ? 'would-update' : 'would-create', keys: plan.changes.map((c) => pathKey(c.path)) },
        { path: paths.themeFile, action: 'would-write', bytes: Buffer.byteLength(themeText) }
      ],
      notes: [
        'Dry run: nothing was written.',
        'Custom themes belong in <configDir>/themes/*.json; cli.json selects the theme and native prompt/diff/scroll options.'
      ]
    };
  }
  try {
    const backupDir = path.join(stateDir, 'backups');
    if (!state.configBackup && configExists) state.configBackup = backupFile(paths.configPath, backupDir, 'opencode-cli');
    if (!state.themeFileBackup && fs.existsSync(paths.themeFile)) state.themeFileBackup = backupFile(paths.themeFile, backupDir, `opencode-theme-${paths.themeName}`);
    fs.mkdirSync(paths.themesDir, { recursive: true });
    writeText(paths.themeFile, themeText);
    writeText(paths.configPath, `${JSON.stringify(plan.next, null, 2)}\n`);
    writeText(stateFile, `${JSON.stringify(state, null, 2)}\n`);
  } catch (error) {
    return { ok: false, harness: HARNESS, method: METHOD, message: `Could not write OpenCode theme files: ${error.message}` };
  }
  return {
    ok: true,
    harness: HARNESS,
    method: METHOD,
    applied,
    unsupported,
    warnings: described.warnings,
    files: [
      { path: paths.configPath, action: configExists ? 'updated' : 'created', keys: plan.changes.map((c) => pathKey(c.path)) },
      { path: paths.themeFile, action: 'written', bytes: Buffer.byteLength(themeText) }
    ],
    notes: [
      `Restart OpenCode (or reopen its TUI) to load the "${paths.themeName}" theme.`,
      'Window borders, outer margins and corner radius are owned by the terminal emulator.'
    ]
  };
}

export function status({ input = {}, env = process.env, stateDir } = {}) {
  const paths = resolvePaths(input, env);
  const configExists = fs.existsSync(paths.configPath);
  let config = null;
  if (configExists) {
    try { config = JSON.parse(fs.readFileSync(paths.configPath, 'utf8').replace(/^\uFEFF/, '')); } catch { config = null; }
  }
  const state = readJson(path.join(stateDir, 'opencode.json'), null);
  const selectedTheme = config && typeof config.theme === 'string' ? config.theme : null;
  return {
    ok: true,
    harness: HARNESS,
    method: METHOD,
    detected: detect(input, env).found,
    configDir: paths.configDir,
    configPath: paths.configPath,
    configExists,
    configValid: !configExists || config !== null,
    themeFile: paths.themeFile,
    themeFileExists: fs.existsSync(paths.themeFile),
    themeName: paths.themeName,
    selectedTheme,
    managedTheme: selectedTheme === paths.themeName,
    layout: config ? {
      promptMaxHeight: config.prompt && config.prompt.max_height !== undefined ? config.prompt.max_height : null,
      promptMaxWidth: config.prompt && config.prompt.max_width !== undefined ? config.prompt.max_width : null,
      diffStyle: config.diff_style ?? null,
      scrollSpeed: config.scroll_speed ?? null,
      scrollAcceleration: config.scroll_acceleration && config.scroll_acceleration.enabled !== undefined ? config.scroll_acceleration.enabled : null,
      mouse: config.mouse ?? null
    } : {},
    stateManaged: Boolean(state)
  };
}

export function reset({ input = {}, env = process.env, stateDir } = {}) {
  const stateFile = path.join(stateDir, 'opencode.json');
  const state = readJson(stateFile, null);
  if (!state) {
    return { ok: true, harness: HARNESS, method: METHOD, restored: false, notes: ['No saved OpenCode themer state; nothing to restore.'] };
  }
  const configPath = state.configPath || resolvePaths(input, env).configPath;
  try {
    if (fs.existsSync(configPath)) {
      let current = {};
      try { current = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '')); } catch { current = {}; }
      const restored = restoreCliConfig(current, state.changes || []);
      if (state.created && Object.keys(restored).length === 0) {
        fs.unlinkSync(configPath);
      } else {
        writeText(configPath, `${JSON.stringify(restored, null, 2)}\n`);
      }
    }
    if (state.themeFileBackup && fs.existsSync(state.themeFileBackup)) {
      fs.mkdirSync(path.dirname(state.themeFile), { recursive: true });
      fs.copyFileSync(state.themeFileBackup, state.themeFile);
    } else if (state.themeFile && fs.existsSync(state.themeFile)) {
      fs.unlinkSync(state.themeFile);
    }
    if (fs.existsSync(stateFile)) fs.unlinkSync(stateFile);
  } catch (error) {
    return { ok: false, harness: HARNESS, method: METHOD, message: `Could not reset OpenCode theme: ${error.message}` };
  }
  return {
    ok: true,
    harness: HARNESS,
    method: METHOD,
    restored: true,
    files: [
      { path: configPath, action: state.created ? 'removed-created-file' : 'restored' },
      { path: state.themeFile, action: state.themeFileBackup ? 'restored-backup' : 'removed' }
    ],
    notes: ['Previous cli.json keys and theme file were restored. Restart OpenCode to apply the change.']
  };
}