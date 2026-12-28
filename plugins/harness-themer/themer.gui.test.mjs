import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as codexGui from './adapters/codex-gui.mjs';
import * as opencodeGui from './adapters/opencode-gui.mjs';
import * as toml from './toml-table.mjs';
import { normalizeLayout, selectTargets } from './themer.mjs';

const require = createRequire(import.meta.url);
const themeLib = require('./theme.cjs');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function applyAll(text, tables) {
  const changes = [];
  let current = text;
  for (const { table, entries } of tables) {
    const result = toml.applyTableEntries(current, table, entries);
    assert.equal(result.ok, true, result.error);
    current = result.text;
    changes.push({ table, changes: result.changes });
  }
  return { text: current, changes };
}

function restoreAll(text, changes) {
  let current = text;
  for (const item of [...changes].reverse()) {
    const result = toml.restoreTableEntries(current, item.table, item.changes);
    assert.equal(result.ok, true);
    current = result.text;
  }
  return current;
}

test('normalizes Codex GUI layout fields, validates ranges and resolves target aliases', () => {
  const normalized = normalizeLayout({
    layout: {
      contrast: 150, sansFontSize: 14, codeFontSize: 30, diffMarkerStyle: 'dots',
      usePointerCursors: 'yes', opaqueWindows: false, animations: true
    }
  });
  assert.equal(normalized.layout.sansFontSize, 14);
  assert.equal(normalized.layout.opaqueWindows, false);
  assert.equal(normalized.layout.animations, true);
  assert.equal(normalized.layout.contrast, undefined);
  assert.equal(normalized.layout.codeFontSize, undefined);
  assert.equal(normalized.layout.diffMarkerStyle, undefined);
  assert.equal(normalized.layout.usePointerCursors, undefined);
  assert.ok(normalized.warnings.length >= 4);

  const valid = normalizeLayout({ layout: { contrast: 0, codeFontSize: 24, diffMarkerStyle: 'symbols', useFontSmoothing: true } });
  assert.equal(valid.layout.contrast, 0);
  assert.equal(valid.layout.codeFontSize, 24);
  assert.equal(valid.layout.diffMarkerStyle, 'symbols');
  assert.equal(valid.layout.useFontSmoothing, true);

  assert.deepEqual(selectTargets({ harness: 'codex-desktop,opencode-desktop' }).targets, ['codex-gui', 'opencode-gui']);
  assert.deepEqual(selectTargets({ harness: 'opencode-gui' }).targets, ['opencode-gui']);
  assert.deepEqual(selectTargets({ harness: 'all' }).targets, ['codex', 'codex-gui', 'opencode', 'opencode-gui', 'claude-desktop']);
  assert.deepEqual(selectTargets({}).targets, ['codex', 'codex-gui', 'opencode', 'opencode-gui']);
  assert.equal(selectTargets({ harness: 'codex-desktop' }).explicit('codex-gui'), true);
});

test('Codex GUI TOML editor rewrites [desktop] and chrome theme tables, keeps comments and restores exactly', () => {
  const original = [
    'model = "gpt-5"',
    '',
    '# user section',
    '[desktop]',
    'followUpQueueMode = "queue"',
    'sansFontSize = 14 # keep this',
    'appearanceDiffMarkerStyle = "color"',
    '',
    '[desktop.appearanceDarkChromeTheme]',
    'accent = "#afafaf"',
    'accentSource = "custom"',
    'contrast = 60',
    'ink = "#dfdfdf"',
    'opaqueWindows = false',
    'surface = "#000000"',
    '',
    '[desktop.appearanceDarkChromeTheme.fonts]',
    '',
    '[desktop.appearanceDarkChromeTheme.semanticColors]',
    'diffAdded = "#40c977"',
    'diffRemoved = "#fa423e"',
    'skill = "#ad7bf9"',
    '',
    '[mcp_servers.foo]',
    'command = "node"',
    ''
  ].join('\n');
  const tables = codexGui.buildDesktopTables(
    { foreground: '#E7EDF7', background: '#0C1320', accent: '#D97756' },
    { animations: true, opaqueWindows: false, sansFontSize: 15, codeFontSize: 13, contrast: 62, diffMarkerStyle: 'symbols', useFontSmoothing: false, usePointerCursors: true }
  );
  assert.deepEqual(tables.map((item) => item.table), [
    'desktop',
    'desktop.appearanceDarkChromeTheme',
    'desktop.appearanceDarkChromeTheme.fonts',
    'desktop.appearanceDarkChromeTheme.semanticColors'
  ]);
  const applied = applyAll(original, tables);
  const text = applied.text;
  assert.ok(text.includes('appearanceTheme = "dark"'));
  assert.ok(text.includes('sansFontSize = 15 # keep this'));
  assert.ok(text.includes('codeFontSize = 13'));
  assert.ok(text.includes('appearanceDiffMarkerStyle = "symbols"'));
  assert.ok(text.includes('useFontSmoothing = false'));
  assert.ok(text.includes('usePointerCursors = true'));
  assert.ok(text.includes('reduced-motion-preference = "off"'));
  assert.ok(text.includes('accent = "#d97756"'));
  assert.ok(text.includes('surface = "#0c1320"'));
  assert.ok(text.includes('ink = "#e7edf7"'));
  assert.ok(text.includes('contrast = 62'));
  assert.ok(text.includes('opaqueWindows = false'));
  assert.ok(text.includes('followUpQueueMode = "queue"'));
  assert.ok(text.includes('[mcp_servers.foo]\ncommand = "node"'));
  assert.equal(text.includes('appearanceLightChromeTheme'), false);
  assert.equal(toml.readTableValue(text, 'desktop.appearanceDarkChromeTheme', 'accent'), '"#d97756"');
  assert.match(toml.readTableValue(text, 'desktop.appearanceDarkChromeTheme.semanticColors', 'diffAdded'), /^"#[0-9a-f]{6}"$/);
  assert.equal(restoreAll(text, applied.changes), original);

  const minimal = 'model = "gpt-5"\n';
  const created = applyAll(minimal, codexGui.buildDesktopTables({}, {}));
  assert.ok(created.text.includes('[desktop]\nappearanceTheme = "dark"'));
  assert.ok(created.text.includes('[desktop.appearanceDarkChromeTheme]\n'));
  assert.ok(created.text.includes('[desktop.appearanceDarkChromeTheme.fonts]\n'));
  assert.ok(created.text.includes('[desktop.appearanceDarkChromeTheme.semanticColors]\n'));
  assert.equal(restoreAll(created.text, created.changes), minimal);

  const light = codexGui.buildDesktopTables({ foreground: '#101010', background: '#FFFFFF', accent: '#1E6BFF' }, {});
  assert.equal(light[0].entries.find(([key]) => key === 'appearanceTheme')[1], '"light"');
  assert.equal(light[1].table, 'desktop.appearanceLightChromeTheme');
  assert.equal(light[1].entries.find(([key]) => key === 'contrast')[1], '45');
});

test('Codex GUI TOML editor refuses inline tables, arrays of tables and conflicting dotted keys', () => {
  const entry = [['accent', '"#000000"']];
  assert.equal(toml.applyTableEntries('[desktop]\nappearanceDarkChromeTheme = { accent = "#fff" }\n', 'desktop.appearanceDarkChromeTheme', entry).ok, false);
  assert.equal(toml.applyTableEntries('[desktop]\nappearanceDarkChromeTheme.accent = "#fff"\n', 'desktop.appearanceDarkChromeTheme', entry).ok, false);
  assert.equal(toml.applyTableEntries('desktop.appearanceDarkChromeTheme.accent = "#fff"\n', 'desktop.appearanceDarkChromeTheme', entry).ok, false);
  assert.equal(toml.applyTableEntries('desktop = { appearanceTheme = "system" }\n', 'desktop', [['appearanceTheme', '"dark"']]).ok, false);
  assert.equal(toml.applyTableEntries('[[desktop]]\nname = "x"\n', 'desktop', [['appearanceTheme', '"dark"']]).ok, false);
  assert.equal(toml.applyTableEntries('[[desktop]]\n', 'desktop.appearanceDarkChromeTheme', entry).ok, false);

  const quoted = '[desktop."appearanceDarkChromeTheme"]\naccent = "#111111"\n';
  const updated = toml.applyTableEntries(quoted, 'desktop.appearanceDarkChromeTheme', entry);
  assert.equal(updated.ok, true);
  assert.ok(updated.text.includes('accent = "#000000"'));
  assert.equal(toml.restoreTableEntries(updated.text, 'desktop.appearanceDarkChromeTheme', updated.changes).text, quoted);
});

test('Codex GUI adapter applies native desktop appearance, reports status and restores', () => {
  const temp = tempDir('exo-codex-gui-');
  const codexHome = path.join(temp, 'codex');
  const stateDir = path.join(temp, 'state');
  fs.mkdirSync(codexHome, { recursive: true });
  const configPath = path.join(codexHome, 'config.toml');
  const original = '[desktop]\nfollowUpQueueMode = "queue"\n\n[desktop.appearanceDarkChromeTheme]\naccent = "#afafaf"\nsurface = "#000000"\n';
  fs.writeFileSync(configPath, original);
  try {
    assert.equal(codexGui.detect({ home: codexHome }, {}).found, true);
    assert.equal(codexGui.detect({ home: path.join(temp, 'missing') }, {}).found, false);
    const dry = codexGui.apply({
      theme: { foreground: '#E7EDF7', background: '#0C1320', accent: '#D97756' },
      layout: { animations: true },
      input: { home: codexHome }, env: {}, stateDir, dryRun: true
    });
    assert.equal(dry.ok, true);
    assert.equal(dry.dryRun, true);
    assert.equal(fs.readFileSync(configPath, 'utf8'), original, 'dry run must not write config.toml');

    const applied = codexGui.apply({
      theme: { foreground: '#E7EDF7', background: '#0C1320', accent: '#D97756' },
      layout: { animations: true, sansFontSize: 14, codeFontSize: 13, contrast: 60, diffMarkerStyle: 'symbols', useFontSmoothing: false, usePointerCursors: true, cornerRadius: 12 },
      input: { home: codexHome }, env: {}, stateDir
    });
    assert.equal(applied.ok, true);
    assert.equal(applied.method, 'native-config');
    assert.ok(applied.unsupported.includes('cornerRadius'));
    const text = fs.readFileSync(configPath, 'utf8');
    assert.ok(text.includes('appearanceTheme = "dark"'));
    assert.ok(text.includes('accent = "#d97756"'));
    assert.ok(text.includes('surface = "#0c1320"'));
    assert.ok(text.includes('reduced-motion-preference = "off"'));

    const status = codexGui.status({ input: { home: codexHome }, env: {}, stateDir });
    assert.equal(status.detected, true);
    assert.equal(status.appearanceTheme, 'dark');
    assert.equal(status.chromeThemes.dark.surface, '#0c1320');
    assert.equal(status.chromeThemes.dark.ink, '#e7edf7');
    assert.equal(status.chromeThemes.dark.contrast, 60);
    assert.equal(status.chromeThemes.dark.opaqueWindows, true);
    assert.equal(status.chromeThemes.dark.fontsTable, true);
    assert.equal(status.chromeThemes.light.present, false);
    assert.equal(status.layout.sansFontSize, 14);
    assert.equal(status.layout.reducedMotion, 'off');
    assert.equal(status.stateManaged, true);

    const again = codexGui.apply({
      theme: { foreground: '#E7EDF7', background: '#0C1320', accent: '#1E6BFF' },
      layout: { animations: false },
      input: { home: codexHome }, env: {}, stateDir
    });
    assert.equal(again.ok, true);
    assert.ok(fs.readFileSync(configPath, 'utf8').includes('accent = "#1e6bff"'));
    assert.ok(fs.readFileSync(configPath, 'utf8').includes('reduced-motion-preference = "on"'));

    const reset = codexGui.reset({ input: { home: codexHome }, env: {}, stateDir });
    assert.equal(reset.restored, true);
    assert.equal(fs.readFileSync(configPath, 'utf8'), original);
    assert.equal(fs.existsSync(path.join(stateDir, 'codex-gui.json')), false);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('OpenCode Desktop GUI plugin declares a palette theme with the documented plugin.toml contract', () => {
  const variant = opencodeGui.buildThemeVariant({ foreground: '#E7EDF7', background: '#0C1320', accent: '#D97756' });
  for (const key of ['neutral', 'ink', 'primary', 'success', 'warning', 'error', 'info', 'accent', 'interactive', 'diffAdd', 'diffDelete']) {
    assert.match(variant.palette[key], /^#[0-9A-F]{6}$/i, `palette.${key}`);
  }
  for (const key of ['neutral', 'primary', 'success', 'warning', 'error', 'info', 'interactive', 'diffAdd', 'diffDelete']) {
    assert.match(variant.seeds[key], /^#[0-9A-F]{6}$/i, `seeds.${key}`);
  }
  assert.equal(variant.palette.neutral, '#0C1320');
  assert.equal(variant.palette.ink, '#E7EDF7');
  assert.ok(themeLib.contrastRatio(themeLib.parseHex(variant.palette.primary), themeLib.parseHex(variant.palette.neutral)) >= 4.5);

  const init = opencodeGui.buildInitSource({ foreground: '#E7EDF7', background: '#0C1320', accent: '#D97756' });
  assert.ok(init.includes('require("@opencode/plugin")'));
  assert.ok(init.includes('plugin.defineWindow'));
  assert.ok(init.includes('ctx.AddTheme({'));
  assert.ok(init.includes('id: "exo-switch"'));
  assert.ok(init.includes('name: "Exo Switch"'));
  assert.ok(init.includes('light: variant'));
  assert.ok(init.includes('dark: variant'));
  assert.ok(init.includes('exo-switch-theme:exo-switch'));

  const manifest = opencodeGui.buildManifestSource();
  assert.ok(manifest.includes('id = "exo-switch-theme"'));
  assert.ok(manifest.includes('contract = "1.15"'));
  assert.ok(manifest.includes('entry = "init.js"'));
  assert.equal(opencodeGui.THEME_REF, 'exo-switch-theme:exo-switch');
});

test('OpenCode Desktop GUI adapter installs, backs up and resets the theme plugin', () => {
  const temp = tempDir('exo-opencode-gui-');
  const configDir = path.join(temp, 'opencode');
  const stateDir = path.join(temp, 'state');
  fs.mkdirSync(configDir, { recursive: true });
  const env = { APPDATA: path.join(temp, 'appdata'), LOCALAPPDATA: path.join(temp, 'localappdata') };
  const pluginDir = path.join(configDir, 'plugins', 'exo-switch-theme');
  try {
    assert.equal(opencodeGui.detect({ configDir }, env).found, true);
    const dry = opencodeGui.apply({
      theme: { foreground: '#E7EDF7', background: '#0C1320', accent: '#D97756' },
      layout: {}, input: { configDir }, env, stateDir, dryRun: true
    });
    assert.equal(dry.ok, true);
    assert.equal(dry.dryRun, true);
    assert.equal(fs.existsSync(pluginDir), false, 'dry run must not create the plugin folder');

    const applied = opencodeGui.apply({
      theme: { foreground: '#E7EDF7', background: '#0C1320', accent: '#D97756', cornerRadius: 14 },
      layout: { contrast: 70 }, input: { configDir }, env, stateDir
    });
    assert.equal(applied.ok, true);
    assert.equal(applied.method, 'native-theme-plugin');
    assert.ok(applied.unsupported.includes('cornerRadius'));
    assert.ok(applied.unsupported.includes('contrast'));
    assert.ok(fs.existsSync(path.join(pluginDir, 'plugin.toml')));
    assert.ok(fs.existsSync(path.join(pluginDir, 'init.js')));
    const status = opencodeGui.status({ input: { configDir }, env, stateDir });
    assert.equal(status.installed, true);
    assert.equal(status.manifestValid, true);
    assert.equal(status.themeRegisteredInSource, true);
    assert.equal(status.themeRef, 'exo-switch-theme:exo-switch');
    assert.equal(status.desktop.installed, false);
    assert.equal(status.desktop.legacyBundleApi, false);
    assert.equal(status.stateManaged, true);

    const reset = opencodeGui.reset({ input: { configDir }, env, stateDir });
    assert.equal(reset.restored, true);
    assert.equal(fs.existsSync(pluginDir), false, 'created plugin folder is removed on reset');
    assert.equal(fs.existsSync(path.join(stateDir, 'opencode-gui.json')), false);

    // An existing user plugin file is backed up, overwritten and restored.
    fs.mkdirSync(pluginDir, { recursive: true });
    const existingInit = '// user-customised plugin\nmodule.exports = {}\n';
    fs.writeFileSync(path.join(pluginDir, 'init.js'), existingInit);
    const second = opencodeGui.apply({
      theme: { foreground: '#E7EDF7', background: '#0C1320', accent: '#D97756' },
      layout: {}, input: { configDir }, env, stateDir
    });
    assert.equal(second.ok, true);
    assert.ok(fs.readFileSync(path.join(pluginDir, 'init.js'), 'utf8').includes('AddTheme'));
    assert.equal(opencodeGui.reset({ input: { configDir }, env, stateDir }).restored, true);
    assert.equal(fs.readFileSync(path.join(pluginDir, 'init.js'), 'utf8'), existingInit);
    assert.equal(fs.existsSync(path.join(pluginDir, 'plugin.toml')), false);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('OpenCode Desktop app.asar version probe recognizes the installed legacy bundle API', (t) => {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return t.skip('LOCALAPPDATA is not set');
  const appAsar = path.join(localAppData, 'Programs', 'ai.opencode.desktop', 'resources', 'app.asar');
  if (!fs.existsSync(appAsar)) return t.skip('OpenCode Desktop is not installed on this machine');
  const version = opencodeGui.readAsarPackageVersion(appAsar);
  assert.match(version, /^\d+\.\d+\.\d+/);
  const probe = opencodeGui.probeDesktop({ appAsar }, { APPDATA: process.env.APPDATA || '', LOCALAPPDATA: localAppData });
  assert.equal(probe.appAsar, appAsar);
  assert.equal(probe.version, version);
  const [major, minor, patch] = version.split('.').map(Number);
  const expectedLegacy = major < 2 || (major === 2 && (minor < 4 || (minor === 4 && patch <= 1)));
  assert.equal(probe.legacyBundleApi, expectedLegacy);
});
