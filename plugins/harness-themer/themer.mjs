#!/usr/bin/env node
// Exo Switch harness themer demo plugin.
//
// Uses native configuration whenever a harness exposes it:
//   - Codex:    [tui] keys in $CODEX_HOME/config.toml + a custom .tmTheme
//   - OpenCode: cli.json keys + a custom theme in <configDir>/themes/*.json
//   - Claude Desktop: no native appearance config, so style injection (live
//     loopback DevTools port) or the patched-instance runtime hook is used.
//
// One normalized theme + layout request fans out to the selected harnesses.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as codex from './adapters/codex.mjs';
import * as opencode from './adapters/opencode.mjs';
import * as claude from './claude-desktop.mjs';

const require = createRequire(import.meta.url);
const { DEFAULT_THEME, THEME_FIELDS, buildThemeCss, describeTheme, themeSummary } = require('./theme.cjs');

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const SCRIPT_DIR = path.dirname(SCRIPT_PATH);
const ALL_HARNESSES = ['codex', 'opencode', 'claude-desktop'];
const DEFAULT_NATIVE_TARGETS = ['codex', 'opencode'];
const DEFAULT_STATE_DIR = path.join(SCRIPT_DIR, '.state');

export const LAYOUT_FIELDS = Object.freeze({
  contentMaxWidth: 'Conversation / prompt max width in terminal columns (20-65535). Codex: tui.max_conversation_width. OpenCode: prompt.max_width when 20-500.',
  sidebarWidthPercent: 'Docked sidebar width as a percentage of the terminal (1-99). Codex: tui.sidebar_width_percent.',
  promptMaxWidth: 'OpenCode prompt max width: integer 20-500 or "auto" (cli.json prompt.max_width).',
  promptMaxHeight: 'OpenCode prompt max height: integer 0-200 (cli.json prompt.max_height).',
  animations: 'Enable/disable native Codex TUI animations (tui.animations).',
  effects: 'Codex TUI effect toggles, any of starfield, shimmer, welcome, effort, progress, title (tui.effects.*).',
  statusLineColors: 'Color Codex status line items from the active theme (tui.status_line_use_colors).',
  diffStyle: 'OpenCode diff rendering style: "auto" or "stacked" (cli.json diff_style).',
  scrollSpeed: 'OpenCode TUI scroll speed multiplier (0.25-20, cli.json scroll_speed).',
  scrollAcceleration: 'Enable/disable OpenCode scroll acceleration (cli.json scroll_acceleration.enabled).',
  mouse: 'Enable/disable OpenCode mouse capture (cli.json mouse).'
});

const LAYOUT_KEYS = Object.keys(LAYOUT_FIELDS);
const THEME_KEYS = [
  'foreground', 'background', 'sidebarBackground', 'panelBackground', 'popoverBackground',
  'userMessageBackground', 'accent', 'accentForeground', 'borderColor', 'borderThickness',
  'cornerRadius', 'borderRadius', 'selectionColor', 'mode'
];
const EFFECT_KEYS = ['starfield', 'shimmer', 'welcome', 'effort', 'progress', 'title'];

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i];
    if (value === '--watch-claude') args.watchClaude = true;
    else if (value === '--port' && argv[i + 1]) args.port = Number(argv[++i]);
    else if (value === '--state-dir' && argv[i + 1]) args.stateDir = argv[++i];
  }
  return args;
}

function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function pickThemeInput(input) {
  const source = input && typeof input === 'object' ? input : {};
  const picked = {};
  for (const key of THEME_KEYS) {
    if (source[key] !== undefined) picked[key] = source[key];
  }
  if (source.theme && typeof source.theme === 'object') {
    for (const key of THEME_KEYS) {
      if (source.theme[key] !== undefined) picked[key] = source.theme[key];
    }
  }
  return picked;
}

function pickLayoutInput(input) {
  const source = input && typeof input === 'object' ? input : {};
  const picked = {};
  for (const key of LAYOUT_KEYS) {
    if (source[key] !== undefined && source[key] !== null) picked[key] = source[key];
  }
  if (source.layout && typeof source.layout === 'object') {
    for (const key of LAYOUT_KEYS) {
      if (source.layout[key] !== undefined && source.layout[key] !== null) picked[key] = source.layout[key];
    }
  }
  return picked;
}

export function normalizeLayout(input) {
  const raw = pickLayoutInput(input);
  const warnings = [];
  const layout = {};
  const intField = (key, min, max) => {
    if (raw[key] === undefined) return;
    const value = Number(raw[key]);
    if (!Number.isInteger(value) || value < min || value > max) {
      warnings.push(`layout.${key} must be an integer ${min}-${max}; ignoring it`);
      return;
    }
    layout[key] = value;
  };
  intField('contentMaxWidth', 20, 65535);
  intField('sidebarWidthPercent', 1, 99);
  intField('promptMaxHeight', 0, 200);
  if (raw.promptMaxWidth !== undefined) {
    if (raw.promptMaxWidth === 'auto') layout.promptMaxWidth = 'auto';
    else {
      const value = Number(raw.promptMaxWidth);
      if (Number.isInteger(value) && value >= 20 && value <= 500) layout.promptMaxWidth = value;
      else warnings.push('layout.promptMaxWidth must be "auto" or an integer 20-500; ignoring it');
    }
  }
  for (const key of ['animations', 'statusLineColors', 'scrollAcceleration', 'mouse']) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] !== 'boolean') { warnings.push(`layout.${key} must be true or false; ignoring it`); continue; }
    layout[key] = raw[key];
  }
  if (raw.effects !== undefined) {
    if (!raw.effects || typeof raw.effects !== 'object' || Array.isArray(raw.effects)) {
      warnings.push('layout.effects must be an object of boolean effect toggles; ignoring it');
    } else {
      const effects = {};
      for (const [key, value] of Object.entries(raw.effects)) {
        if (!EFFECT_KEYS.includes(key)) { warnings.push(`layout.effects.${key} is not a known Codex effect; ignoring it`); continue; }
        if (typeof value !== 'boolean') { warnings.push(`layout.effects.${key} must be true or false; ignoring it`); continue; }
        effects[key] = value;
      }
      if (Object.keys(effects).length) layout.effects = effects;
    }
  }
  if (raw.diffStyle !== undefined) {
    const value = String(raw.diffStyle).trim().toLowerCase();
    if (value === 'auto' || value === 'stacked') layout.diffStyle = value;
    else warnings.push('layout.diffStyle must be "auto" or "stacked"; ignoring it');
  }
  if (raw.scrollSpeed !== undefined) {
    const value = Number(raw.scrollSpeed);
    if (!Number.isFinite(value) || value <= 0) {
      warnings.push('layout.scrollSpeed must be a positive number 0.25-20; ignoring it');
    } else {
      const clamped = Math.min(20, Math.max(0.25, value));
      if (clamped !== value) warnings.push(`layout.scrollSpeed was clamped to ${clamped}`);
      layout.scrollSpeed = Number(clamped.toFixed(2));
    }
  }
  return { layout, warnings };
}

export function selectTargets(input, defaults = DEFAULT_NATIVE_TARGETS) {
  const raw = input && typeof input === 'object'
    ? (input.harness ?? input.targets ?? (input.harnessOptions && input.harnessOptions.targets))
    : undefined;
  const list = raw === undefined ? defaults : (Array.isArray(raw) ? raw : String(raw).split(','));
  const names = list.map((value) => String(value).trim().toLowerCase()).filter(Boolean);
  const selected = new Set();
  for (const name of names) {
    if (name === 'all' || name === '*') ALL_HARNESSES.forEach((item) => selected.add(item));
    else if (name === 'codex') selected.add('codex');
    else if (name === 'opencode') selected.add('opencode');
    else if (name === 'claude' || name === 'claude-desktop') selected.add('claude-desktop');
  }
  if (!selected.size) defaults.forEach((item) => selected.add(item));
  const explicit = (name) => names.some((value) =>
    value === name || value === 'all' || value === '*' || (name === 'claude-desktop' && value === 'claude'));
  return { targets: ALL_HARNESSES.filter((item) => selected.has(item)), explicit };
}

function harnessOptions(input) {
  const source = input && typeof input === 'object' ? input : {};
  const nested = source.harnessOptions && typeof source.harnessOptions === 'object' ? source.harnessOptions : {};
  const codexRaw = nested.codex && typeof nested.codex === 'object' ? nested.codex : {};
  const opencodeRaw = nested.opencode && typeof nested.opencode === 'object' ? nested.opencode : {};
  const claudeRaw = (nested['claude-desktop'] && typeof nested['claude-desktop'] === 'object' ? nested['claude-desktop'] : null)
    || (nested.claudeDesktop && typeof nested.claudeDesktop === 'object' ? nested.claudeDesktop : {});
  const codexOptions = {
    ...codexRaw,
    ...(source.codexHome ? { home: source.codexHome } : {}),
    ...(codexRaw.themeName || source.themeName ? { themeName: codexRaw.themeName || source.themeName } : {})
  };
  const opencodeOptions = {
    ...opencodeRaw,
    ...(source.opencodeConfigDir ? { configDir: source.opencodeConfigDir } : {}),
    ...(opencodeRaw.themeName || source.themeName ? { themeName: opencodeRaw.themeName || source.themeName } : {})
  };
  const claudeTop = {};
  for (const key of ['target', 'instanceDir', 'port', 'launch', 'watch', 'executable', 'userDataDir', 'waitMs', 'enabled']) {
    if (source[key] !== undefined && !(key === 'target' && !['live', 'patched'].includes(source[key]))) claudeTop[key] = source[key];
  }
  const claudeOptions = { ...claudeTop, ...claudeRaw };
  return { codex: codexOptions, opencode: opencodeOptions, claudeDesktop: claudeOptions };
}

function mergeThemeAndLayout(baseStateDir, input) {
  const providedTheme = pickThemeInput(input);
  const savedTheme = readJson(path.join(baseStateDir, 'theme.json'), null);
  const themeBase = savedTheme && typeof savedTheme === 'object' ? savedTheme : {};
  const described = describeTheme({ ...themeBase, ...providedTheme });
  const providedLayout = pickLayoutInput(input);
  const savedLayout = readJson(path.join(baseStateDir, 'layout.json'), null);
  const layoutBase = savedLayout && typeof savedLayout === 'object' ? savedLayout : {};
  const normalizedLayout = normalizeLayout({ layout: { ...layoutBase, ...providedLayout } });
  return {
    theme: described.theme,
    themeWarnings: described.warnings,
    layout: normalizedLayout.layout,
    layoutWarnings: normalizedLayout.warnings,
    hasThemeInput: Object.keys(providedTheme).length > 0,
    hasLayoutInput: Object.keys(providedLayout).length > 0
  };
}

async function runApply(baseStateDir, input, forceDryRun = false) {
  const dryRun = forceDryRun || input.dryRun === true;
  const merged = mergeThemeAndLayout(baseStateDir, input);
  const { theme, layout } = merged;
  const warnings = [...merged.themeWarnings, ...merged.layoutWarnings];
  const selection = selectTargets(input);
  const options = harnessOptions(input);
  const results = [];
  const env = process.env;

  for (const name of selection.targets) {
    if (name === 'codex') {
      if (!dryRun && !selection.explicit('codex') && !codex.detect(options.codex, env).found) {
        results.push({ ok: true, harness: 'codex', method: codex.METHOD, skipped: true, notes: ['Codex was not detected ($CODEX_HOME or ~/.codex missing); skipped in the default target set.'] });
        continue;
      }
      results.push(codex.apply({ theme, layout, input: options.codex, env, stateDir: baseStateDir, dryRun }));
    } else if (name === 'opencode') {
      if (!dryRun && !selection.explicit('opencode') && !opencode.detect(options.opencode, env).found) {
        results.push({ ok: true, harness: 'opencode', method: opencode.METHOD, skipped: true, notes: ['OpenCode was not detected (~/.config/opencode missing); skipped in the default target set.'] });
        continue;
      }
      results.push(opencode.apply({ theme, layout, input: options.opencode, env, stateDir: baseStateDir, dryRun }));
    } else if (name === 'claude-desktop') {
      if (dryRun) {
        const claudeOptions = options.claudeDesktop || {};
        const patched = claudeOptions.target === 'patched' || (!claudeOptions.target && claudeOptions.instanceDir);
        if (patched) {
          const base = typeof claudeOptions.instanceDir === 'string' && claudeOptions.instanceDir.trim()
            ? path.join(path.resolve(claudeOptions.instanceDir.trim()), 'resources')
            : '<instanceDir>/resources';
          results.push({
            ok: true,
            harness: 'claude-desktop',
            method: 'patched-config',
            dryRun: true,
            applied: {
              colors: ['foreground', 'background', 'sidebarBackground', 'panelBackground', 'popoverBackground', 'userMessageBackground', 'accent', 'accentForeground', 'borderColor', 'selectionColor', 'mode'],
              shape: ['borderThickness', 'cornerRadius']
            },
            files: [
              { path: path.join(base, 'claude-desktop-patch.json'), action: 'would-update' },
              { path: path.join(base, 'claude-desktop-patch.js'), action: 'would-write' },
              { path: path.join(base, 'claude-desktop-theme.cjs'), action: 'would-write' }
            ],
            notes: ['Dry run: nothing was written. Patched mode requires restarting the instance after a real apply.']
          });
        } else {
          results.push({
            ok: true,
            harness: 'claude-desktop',
            method: 'style-injection',
            dryRun: true,
            skipped: true,
            applied: {
              colors: ['foreground', 'background', 'sidebarBackground', 'panelBackground', 'popoverBackground', 'userMessageBackground', 'accent', 'accentForeground', 'borderColor', 'selectionColor', 'mode'],
              shape: ['borderThickness', 'cornerRadius']
            },
            files: [],
            notes: ['Dry run: live mode would attach to (or launch with launch:true) Claude Desktop on a loopback DevTools port and inject CSS into renderer pages.']
          });
        }
      } else {
        results.push(await claude.apply({ theme, layout, options: options.claudeDesktop, stateDir: path.join(baseStateDir, 'claude-desktop') }));
      }
    }
  }

  if (!dryRun) {
    try {
      writeJson(path.join(baseStateDir, 'theme.json'), themeSummary(theme));
      writeJson(path.join(baseStateDir, 'layout.json'), layout);
    } catch (error) {
      warnings.push(`Could not save the last theme/layout state: ${error.message}`);
    }
  }
  const failed = results.filter((result) => !result.ok);
  return {
    ok: failed.length === 0,
    dryRun,
    theme: themeSummary(theme),
    layout,
    targets: selection.targets,
    warnings,
    partial: failed.length > 0 && results.some((result) => result.ok),
    results
  };
}

async function runReset(baseStateDir, input) {
  const selection = selectTargets(input);
  const options = harnessOptions(input);
  const results = [];
  for (const name of selection.targets) {
    if (name === 'codex') results.push(codex.reset({ input: options.codex, env: process.env, stateDir: baseStateDir }));
    else if (name === 'opencode') results.push(opencode.reset({ input: options.opencode, env: process.env, stateDir: baseStateDir }));
    else if (name === 'claude-desktop') results.push(await claude.reset({ options: options.claudeDesktop, stateDir: path.join(baseStateDir, 'claude-desktop') }));
  }
  const failed = results.filter((result) => !result.ok);
  if (!failed.length) {
    for (const file of ['theme.json', 'layout.json']) {
      try { fs.unlinkSync(path.join(baseStateDir, file)); } catch {}
    }
  }
  return {
    ok: failed.length === 0,
    restored: results.some((result) => result.restored === true),
    targets: selection.targets,
    partial: failed.length > 0 && results.some((result) => result.ok),
    results
  };
}

async function runStatus(baseStateDir, input) {
  const selection = selectTargets(input, ALL_HARNESSES);
  const options = harnessOptions(input);
  const harnesses = {};
  for (const name of selection.targets) {
    if (name === 'codex') harnesses.codex = codex.status({ input: options.codex, env: process.env, stateDir: baseStateDir });
    else if (name === 'opencode') harnesses.opencode = opencode.status({ input: options.opencode, env: process.env, stateDir: baseStateDir });
    else if (name === 'claude-desktop') harnesses['claude-desktop'] = await claude.status({ options: options.claudeDesktop, stateDir: path.join(baseStateDir, 'claude-desktop') });
  }
  return {
    ok: true,
    targets: selection.targets,
    stateDir: baseStateDir,
    savedTheme: readJson(path.join(baseStateDir, 'theme.json'), null),
    savedLayout: readJson(path.join(baseStateDir, 'layout.json'), null),
    harnesses
  };
}

function explainAction(baseStateDir, input) {
  const options = harnessOptions(input);
  return {
    ok: true,
    plugin: 'harness-themer',
    node: process.version,
    defaults: DEFAULT_THEME,
    themeFields: THEME_FIELDS,
    layoutFields: LAYOUT_FIELDS,
    harnesses: {
      codex: codex.capabilities(),
      opencode: opencode.capabilities(),
      'claude-desktop': { ...claude.capabilities(), details: claude.explain(options.claudeDesktop) }
    },
    targeting: {
      default: DEFAULT_NATIVE_TARGETS,
      all: ALL_HARNESSES,
      note: 'apply/reset default to the native adapters (codex, opencode) that are detected. Name harness or targets, e.g. "claude-desktop" or "all", to include Claude Desktop.'
    },
    examples: [
      { action: 'preview', input: { theme: { foreground: '#E7EDF7', background: '#0C1320', accent: '#D97756' }, includeCss: true } },
      { action: 'apply', input: { harness: 'all', theme: { sidebarBackground: '#101A2A', accent: '#D97756' }, layout: { contentMaxWidth: 110, promptMaxHeight: 12, diffStyle: 'stacked' } } },
      { action: 'apply', input: { harness: 'claude-desktop', launch: true, theme: { background: '#0C1320', foreground: '#E7EDF7', accent: '#D97756', borderThickness: 2, cornerRadius: 14 } } },
      { action: 'apply', input: { harness: 'claude-desktop', instanceDir: 'D:\\newharness\\dist\\Claude-Desktop-Patched-19.56994.1', theme: { sidebarBackground: '#101A2A' } } },
      { action: 'reset', input: { harness: 'all' } }
    ],
    stateDir: baseStateDir,
    notes: [
      'Native configuration is used wherever the harness exposes appearance settings; Claude Desktop is the only injected/patched fallback.',
      'Theme + layout input is merged over the last applied values saved under the plugin state dir. Pass "reset" to remove them.',
      'Preview/dryRun never writes files, launches Claude Desktop or starts a watcher.'
    ]
  };
}

async function readStdin() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  return raw;
}

function isMain() {
  if (!process.argv[1]) return false;
  const a = path.resolve(process.argv[1]).toLowerCase();
  const b = fileURLToPath(import.meta.url).toLowerCase();
  return a === b;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const baseStateDir = args.stateDir ? path.resolve(args.stateDir) : DEFAULT_STATE_DIR;
  if (args.watchClaude) {
    await claude.runWatcher(clamp(args.port, 1024, 65535, 9333) || 9333, args.stateDir ? path.resolve(args.stateDir) : path.join(baseStateDir, 'claude-desktop'));
    return;
  }
  let payload;
  try {
    const raw = await readStdin();
    payload = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    console.log(JSON.stringify({ ok: false, message: 'Invalid JSON input.' }, null, 2));
    return;
  }
  const action = typeof payload.action === 'string' ? payload.action : 'status';
  const input = payload.input && typeof payload.input === 'object' && payload.input !== null ? payload.input : {};
  let result;
  if (action === 'apply') {
    result = await runApply(baseStateDir, input, false);
  } else if (action === 'preview' || action === 'dry-run' || action === 'css') {
    result = await runApply(baseStateDir, input, true);
    if (input.includeCss === true || action === 'css') {
      const css = buildThemeCss(result.theme);
      result.claudeDesktopCss = css;
      result.claudeDesktopCssBytes = css.length;
    }
  } else if (action === 'reset') {
    result = await runReset(baseStateDir, input);
  } else if (action === 'status') {
    result = await runStatus(baseStateDir, input);
  } else if (action === 'explain') {
    result = explainAction(baseStateDir, input);
  } else {
    result = { ok: false, message: `Unknown action "${action}". Use apply, preview, reset, status or explain.` };
  }
  console.log(JSON.stringify(result, null, 2));
}

if (isMain()) {
  main().catch((error) => {
    console.log(JSON.stringify({ ok: false, message: error && error.message ? error.message : String(error) }, null, 2));
  });
}