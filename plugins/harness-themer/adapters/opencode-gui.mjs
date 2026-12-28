// Native OpenCode Desktop (GUI) adapter for the Exo Switch harness themer.
//
// OpenCode Desktop loads GUI plugins from local plugin folders. A GUI plugin is
// a folder with a `plugin.toml` manifest (id, name, version, contract, entry)
// and an entry module that registers contributions on the window context. The
// current GUI plugin contract exposes `ctx.AddTheme(...)`, which lists a theme
// in Settings > Appearance as `<plugin id>:<theme id>`.
//
// This adapter writes a small generated plugin folder:
//
//   <opencode config dir>/plugins/exo-switch-theme/
//     plugin.toml   # manifest: id "exo-switch-theme", contract "1.15"
//     init.js       # ctx.AddTheme({ id: "exo-switch", name: "Exo Switch", light, dark })
//
// The desktop's selected theme lives in the renderer's localStorage
// (`opencode-theme-id`), which is not a file-backed config surface, so the
// adapter registers the theme but does not (and cannot safely) switch to it.
// Select "exo-switch-theme:exo-switch" once in Settings > Appearance.
//
// The OpenCode TUI theme + cli.json keys remain the `opencode` target.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import themeLib from '../theme.cjs';

const { describeTheme, ensureContrast, parseHex } = themeLib;

export const HARNESS = 'opencode-gui';
export const METHOD = 'native-theme-plugin';
export const PLUGIN_ID = 'exo-switch-theme';
export const PLUGIN_NAME = 'Exo Switch Theme';
export const PLUGIN_VERSION = '1.0.0';
export const PLUGIN_CONTRACT = '1.15';
export const THEME_ID = 'exo-switch';
export const THEME_NAME = 'Exo Switch';
export const THEME_REF = `${PLUGIN_ID}:${THEME_ID}`;

const GENERATED_FILES = ['plugin.toml', 'init.js'];

export function capabilities() {
  return {
    harness: HARNESS,
    label: 'OpenCode Desktop (GUI)',
    method: METHOD,
    native: ['foreground', 'background', 'accent', 'mode', 'diffAdded', 'diffRemoved', 'skill'],
    approximated: [
      'accentForeground is chosen by the host from the palette contrast',
      'panelBackground/popoverBackground/sidebarBackground/borderColor/selectionColor are derived by the desktop from the neutral/ink/accent scales'
    ],
    unsupported: [
      'borderThickness', 'cornerRadius', 'userMessageBackground', 'animations', 'effects',
      'contentMaxWidth', 'sidebarWidthPercent', 'statusLineColors', 'promptMaxWidth', 'promptMaxHeight',
      'diffStyle', 'scrollSpeed', 'scrollAcceleration', 'mouse', 'contrast', 'opaqueWindows',
      'sansFontSize', 'codeFontSize', 'diffMarkerStyle', 'useFontSmoothing', 'usePointerCursors'
    ],
    notes: [
      'Writes a local OpenCode Desktop GUI plugin folder with plugin.toml + init.js that calls ctx.AddTheme(...).',
      `The theme is listed in Settings > Appearance as "${THEME_REF}"; select it once there. The selected theme is stored in the desktop renderer localStorage, not in a config file, so the themer cannot pick it for you.`,
      'Requires an OpenCode Desktop build with the plugin.toml GUI plugin API (contract 1.15+); desktop 2.4.1 and older use the legacy Electron GUI bundle API instead.',
      'The OpenCode TUI theme and cli.json keys are managed by the "opencode" target.'
    ]
  };
}

function configBaseDir(opts, env) {
  if (opts.configDir) return path.resolve(String(opts.configDir));
  if (env.OPENCODE_CONFIG_DIR) return path.resolve(env.OPENCODE_CONFIG_DIR);
  if (process.platform === 'win32' || process.platform === 'darwin') {
    return path.join(os.homedir(), '.config', 'opencode');
  }
  const xdg = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME)
    ? env.XDG_CONFIG_HOME
    : path.join(os.homedir(), '.config');
  return path.join(xdg, 'opencode');
}

export function resolvePaths(input = {}, env = process.env) {
  const opts = input && typeof input === 'object' ? input : {};
  const configDir = configBaseDir(opts, env);
  const pluginDir = opts.pluginDir ? path.resolve(String(opts.pluginDir)) : path.join(configDir, 'plugins', PLUGIN_ID);
  return {
    configDir,
    pluginDir,
    manifestPath: path.join(pluginDir, 'plugin.toml'),
    entryPath: path.join(pluginDir, 'init.js'),
    configFile: path.join(configDir, 'opencode.json')
  };
}

function desktopStateDir(env) {
  if (process.platform === 'win32') {
    const appData = env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'ai.opencode.desktop');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'ai.opencode.desktop');
  }
  const configHome = env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(configHome, 'ai.opencode.desktop');
}

function desktopAsarCandidates(opts, env) {
  const candidates = [];
  if (opts.appAsar) candidates.push(path.resolve(String(opts.appAsar)));
  if (opts.desktopPath) candidates.push(path.join(path.resolve(String(opts.desktopPath)), 'resources', 'app.asar'));
  if (env.OPENCODE_DESKTOP_APP_ASAR) candidates.push(env.OPENCODE_DESKTOP_APP_ASAR);
  if (process.platform === 'win32' && env.LOCALAPPDATA) {
    candidates.push(path.join(env.LOCALAPPDATA, 'Programs', 'ai.opencode.desktop', 'resources', 'app.asar'));
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/OpenCode.app/Contents/Resources/app.asar');
  } else {
    candidates.push('/opt/OpenCode/resources/app.asar');
    candidates.push(path.join(os.homedir(), '.local', 'share', 'opencode-desktop', 'resources', 'app.asar'));
  }
  return candidates;
}

/** Read the package.json version out of an Electron app.asar header without extracting the archive. */
export function readAsarPackageVersion(asarPath) {
  let fd = -1;
  try {
    fd = fs.openSync(asarPath, 'r');
    const head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0);
    const headerPickleSize = head.readUInt32LE(4);
    const jsonLength = head.readUInt32LE(12);
    if (!Number.isFinite(jsonLength) || jsonLength <= 0 || jsonLength > 64 * 1024 * 1024) return null;
    const jsonBuffer = Buffer.alloc(jsonLength);
    fs.readSync(fd, jsonBuffer, 0, jsonLength, 16);
    const tree = JSON.parse(jsonBuffer.toString('utf8'));
    const entry = tree && tree.files ? tree.files['package.json'] : null;
    if (!entry || entry.files || typeof entry.size !== 'number' || entry.size > 4 * 1024 * 1024) return null;
    const offset = 8 + headerPickleSize + Number(entry.offset);
    const buffer = Buffer.alloc(entry.size);
    fs.readSync(fd, buffer, 0, entry.size, offset);
    const pkg = JSON.parse(buffer.toString('utf8'));
    return typeof pkg.version === 'string' ? pkg.version : null;
  } catch {
    return null;
  } finally {
    if (fd >= 0) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

function compareVersions(a, b) {
  const pa = String(a).split(/[.+-]/).map((part) => Number.parseInt(part, 10));
  const pb = String(b).split(/[.+-]/).map((part) => Number.parseInt(part, 10));
  for (let i = 0; i < 3; i += 1) {
    const av = Number.isFinite(pa[i]) ? pa[i] : 0;
    const bv = Number.isFinite(pb[i]) ? pb[i] : 0;
    if (av !== bv) return av < bv ? -1 : 1;
  }
  return 0;
}

/** Best-effort probe of the installed OpenCode Desktop app. */
export function probeDesktop(input = {}, env = process.env) {
  const opts = input && typeof input === 'object' ? input : {};
  const state = desktopStateDir(env);
  let appAsar = null;
  for (const candidate of desktopAsarCandidates(opts, env)) {
    try {
      if (fs.existsSync(candidate)) {
        appAsar = candidate;
        break;
      }
    } catch {}
  }
  const version = appAsar ? readAsarPackageVersion(appAsar) : null;
  const legacy = Boolean(version && compareVersions(version, '2.4.1') <= 0);
  return {
    installed: Boolean(appAsar) || fs.existsSync(state),
    stateDir: state,
    stateExists: fs.existsSync(state),
    appAsar,
    version,
    pluginTomlSupported: version ? (legacy ? false : null) : null,
    legacyBundleApi: legacy
  };
}

export function detect(input = {}, env = process.env) {
  const paths = resolvePaths(input, env);
  const desktop = probeDesktop(input, env);
  const found = fs.existsSync(paths.configDir) || desktop.installed || fs.existsSync(paths.pluginDir);
  return { harness: HARNESS, found, paths, desktop };
}

function hex(value) {
  return String(value).toUpperCase();
}

/** Build the palette + seeds pair used for both OpenCode Desktop scheme variants. */
export function buildThemeVariant(themeInput) {
  const theme = describeTheme(themeInput).theme;
  const background = parseHex(theme.background);
  const foreground = parseHex(theme.foreground);
  const accent = parseHex(theme.accent);
  const light = theme.effectiveMode === 'light';
  const primary = ensureContrast(accent, background, 4.5);
  const success = ensureContrast(parseHex(light ? '#1A7F37' : '#3FB950'), background, 4.5);
  const warning = ensureContrast(parseHex(light ? '#8A5A00' : '#E3B341'), background, 4.5);
  const error = ensureContrast(parseHex(light ? '#B42318' : '#FF7B72'), background, 4.5);
  const info = ensureContrast(parseHex(light ? '#0969DA' : '#58A6FF'), background, 4.5);
  return {
    seeds: {
      neutral: hex(theme.background),
      primary: hex(theme.accent),
      success: hex(success.hex),
      warning: hex(warning.hex),
      error: hex(error.hex),
      info: hex(info.hex),
      interactive: hex(primary.hex),
      diffAdd: hex(success.hex),
      diffDelete: hex(error.hex)
    },
    palette: {
      neutral: hex(theme.background),
      ink: hex(theme.foreground),
      primary: hex(primary.hex),
      success: hex(success.hex),
      warning: hex(warning.hex),
      error: hex(error.hex),
      info: hex(info.hex),
      accent: hex(primary.hex),
      interactive: hex(primary.hex),
      diffAdd: hex(success.hex),
      diffDelete: hex(error.hex)
    }
  };
}

/** Generate the GUI plugin entry module (CommonJS, loaded by OpenCode Desktop). */
export function buildInitSource(themeInput) {
  const variant = buildThemeVariant(themeInput);
  const text = JSON.stringify(variant, null, 2);
  return [
    '// Generated by the Exo Switch harness-themer plugin. Do not edit by hand;',
    '// run the themer "reset" action to restore or remove this generated folder.',
    `// OpenCode Desktop GUI plugin contract ${PLUGIN_CONTRACT}: registers the Exo Switch palette.`,
    `// Select "${THEME_REF}" in Settings > Appearance after the plugin loads.`,
    'const plugin = require("@opencode/plugin")',
    '',
    `const variant = ${text}`,
    '',
    'module.exports = plugin.defineWindow((ctx) => {',
    '  ctx.AddTheme({',
    `    id: ${JSON.stringify(THEME_ID)},`,
    `    name: ${JSON.stringify(THEME_NAME)},`,
    '    light: variant,',
    '    dark: variant',
    '  })',
    '})',
    ''
  ].join('\n');
}

/** Generate the GUI plugin manifest. */
export function buildManifestSource() {
  return [
    '# Generated by the Exo Switch harness-themer plugin. Do not edit by hand;',
    '# run the themer "reset" action to restore or remove this generated folder.',
    `id = ${JSON.stringify(PLUGIN_ID)}`,
    `name = ${JSON.stringify(PLUGIN_NAME)}`,
    `version = ${JSON.stringify(PLUGIN_VERSION)}`,
    `contract = ${JSON.stringify(PLUGIN_CONTRACT)}`,
    'entry = "init.js"',
    'description = "Exo Switch palette for OpenCode Desktop"',
    'homepage = "https://github.com/Exortal/exo-switch"',
    'license = "MIT"',
    ''
  ].join('\n');
}

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function backupFile(file, backupDir, prefix) {
  if (!fs.existsSync(file)) return null;
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(backupDir, `${prefix}-${stamp}.bak`);
  fs.copyFileSync(file, backup);
  return backup;
}

function requestedKeys(themeInput, layoutInput) {
  const requested = new Set(Object.keys(themeInput || {}).filter((key) => themeInput[key] !== undefined && themeInput[key] !== null));
  for (const key of Object.keys(layoutInput || {})) {
    if (layoutInput[key] !== undefined && layoutInput[key] !== null) requested.add(key);
  }
  return requested;
}

function unsupportedFor(themeInput, layoutInput) {
  const requested = requestedKeys(themeInput, layoutInput);
  return capabilities().unsupported.filter((field) => requested.has(field));
}

function appliedFields(themeInput, layoutInput) {
  const colors = ['foreground', 'background', 'accent', 'mode']
    .filter((key) => themeInput && themeInput[key] !== undefined && themeInput[key] !== null);
  return { colors, layout: [] };
}

export function apply({ theme, layout = {}, input = {}, env = process.env, stateDir, dryRun = false }) {
  const paths = resolvePaths(input, env);
  const described = describeTheme(theme);
  const normalizedTheme = described.theme;
  const manifestText = buildManifestSource();
  const initText = buildInitSource(normalizedTheme);
  const desktop = probeDesktop(input, env);
  const stateFile = path.join(stateDir, 'opencode-gui.json');
  const prev = readJson(stateFile, null);
  const sameTarget = Boolean(prev && prev.pluginDir === paths.pluginDir);
  const dirExists = fs.existsSync(paths.pluginDir);
  const existed = {
    'plugin.toml': fs.existsSync(paths.manifestPath),
    'init.js': fs.existsSync(paths.entryPath)
  };
  const state = {
    harness: HARNESS,
    configDir: paths.configDir,
    pluginDir: paths.pluginDir,
    createdDir: sameTarget ? Boolean(prev.createdDir) : !dirExists,
    existed: sameTarget && prev.existed ? prev.existed : existed,
    backups: sameTarget && prev.backups ? prev.backups : {},
    appliedAt: new Date().toISOString()
  };
  const warnings = [...described.warnings];
  if (desktop.legacyBundleApi) {
    warnings.push(
      `Installed OpenCode Desktop${desktop.version ? ` ${desktop.version}` : ''} uses the legacy Electron GUI plugin bundle API. ` +
      'The plugin.toml theme written here requires an OpenCode Desktop build with the current GUI plugin contract ' +
      '(documented for the 2.6.x desktop line); update OpenCode Desktop if the theme does not appear in Settings > Appearance.'
    );
  }
  const applied = appliedFields(normalizedTheme, layout);
  const unsupported = unsupportedFor(normalizedTheme, layout);
  const files = [
    { path: paths.manifestPath, action: existed['plugin.toml'] ? 'updated' : 'created', bytes: Buffer.byteLength(manifestText) },
    { path: paths.entryPath, action: existed['init.js'] ? 'updated' : 'created', bytes: Buffer.byteLength(initText) }
  ];
  const notes = [
    `OpenCode Desktop lists the theme in Settings > Appearance as "${THEME_REF}". Select it there once; the desktop stores the selection in renderer localStorage, so the themer cannot switch it for you.`,
    'Restart OpenCode Desktop, or use Settings > Extensions > Plugins > Reload, if the theme does not appear.',
    'The OpenCode TUI theme stays managed by the "opencode" target (themes/<name>.json + cli.json).'
  ];
  if (desktop.version && !desktop.legacyBundleApi) notes.push(`Detected OpenCode Desktop ${desktop.version}.`);

  if (dryRun) {
    return {
      ok: true,
      harness: HARNESS,
      method: METHOD,
      dryRun: true,
      applied,
      unsupported,
      warnings,
      files: files.map((file) => ({ ...file, action: `would-${file.action === 'updated' ? 'update' : 'create'}` })),
      notes: ['Dry run: nothing was written.', ...notes.slice(0, 1)]
    };
  }

  try {
    const backupDir = path.join(stateDir, 'backups');
    for (const [name, file] of [['plugin.toml', paths.manifestPath], ['init.js', paths.entryPath]]) {
      if (!state.backups[name] && fs.existsSync(file)) {
        state.backups[name] = backupFile(file, backupDir, `opencode-gui-${name.replace('.', '-')}`);
      }
    }
    writeText(paths.manifestPath, manifestText);
    writeText(paths.entryPath, initText);
    writeText(stateFile, `${JSON.stringify(state, null, 2)}\n`);
  } catch (error) {
    return { ok: false, harness: HARNESS, method: METHOD, message: `Could not write OpenCode Desktop theme plugin: ${error.message}` };
  }

  return {
    ok: true,
    harness: HARNESS,
    method: METHOD,
    applied,
    unsupported,
    warnings,
    files,
    notes
  };
}

export function status({ input = {}, env = process.env, stateDir } = {}) {
  const paths = resolvePaths(input, env);
  const desktop = probeDesktop(input, env);
  const manifestText = readText(paths.manifestPath);
  const initText = readText(paths.entryPath);
  const state = readJson(path.join(stateDir, 'opencode-gui.json'), null);
  const manifestOk = Boolean(manifestText && /^\s*id\s*=\s*"exo-switch-theme"/m.test(manifestText) && /^\s*contract\s*=\s*"/m.test(manifestText));
  return {
    ok: true,
    harness: HARNESS,
    method: METHOD,
    detected: detect(input, env).found,
    configDir: paths.configDir,
    pluginDir: paths.pluginDir,
    manifestPath: paths.manifestPath,
    entryPath: paths.entryPath,
    installed: Boolean(manifestText && initText),
    manifestValid: manifestOk,
    themeRef: THEME_REF,
    themeRegisteredInSource: Boolean(initText && initText.includes('AddTheme') && initText.includes(`"${THEME_ID}"`)),
    desktop,
    stateManaged: Boolean(state)
  };
}

export function reset({ input = {}, env = process.env, stateDir } = {}) {
  const stateFile = path.join(stateDir, 'opencode-gui.json');
  const state = readJson(stateFile, null);
  if (!state) {
    return { ok: true, harness: HARNESS, method: METHOD, restored: false, notes: ['No saved OpenCode Desktop themer state; nothing to restore.'] };
  }
  const paths = state.pluginDir
    ? { pluginDir: state.pluginDir, manifestPath: path.join(state.pluginDir, 'plugin.toml'), entryPath: path.join(state.pluginDir, 'init.js') }
    : resolvePaths(input, env);
  const restoredFiles = [];
  try {
    for (const [name, file] of [['plugin.toml', paths.manifestPath], ['init.js', paths.entryPath]]) {
      const backup = state.backups ? state.backups[name] : null;
      if (backup && fs.existsSync(backup)) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.copyFileSync(backup, file);
        restoredFiles.push({ path: file, action: 'restored-backup' });
      } else if (fs.existsSync(file)) {
        fs.unlinkSync(file);
        restoredFiles.push({ path: file, action: 'removed' });
      }
    }
    if (state.createdDir && fs.existsSync(paths.pluginDir)) {
      try {
        const remaining = fs.readdirSync(paths.pluginDir);
        if (!remaining.length) fs.rmdirSync(paths.pluginDir);
      } catch {}
    }
    if (fs.existsSync(stateFile)) fs.unlinkSync(stateFile);
  } catch (error) {
    return { ok: false, harness: HARNESS, method: METHOD, message: `Could not reset OpenCode Desktop theme plugin: ${error.message}` };
  }
  return {
    ok: true,
    harness: HARNESS,
    method: METHOD,
    restored: true,
    files: restoredFiles,
    notes: ['Generated OpenCode Desktop theme plugin files were restored or removed. Restart OpenCode Desktop to unload the theme.']
  };
}
