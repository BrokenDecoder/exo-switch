'use strict';

// Runtime hook for a Claude Desktop copy whose app.asar was built with the
// launcher hook (see D:\newharness-style build-instance.py):
//
//   .vite/build/launcher.js before require("./index.pre.js"):
//     try{require(require("node:path").join(process.resourcesPath,"claude-desktop-patch.js"))(require("electron"))}catch{}
//
// The hook reads resources/claude-desktop-patch.json at startup. Theme changes
// take effect after Claude Desktop restarts. The `theme` object supports the
// fields documented in plugins/harness-themer/README.md.

const fs = require('node:fs');
const path = require('node:path');
let themeLib;
try {
  themeLib = require('./claude-desktop-theme.cjs');
} catch {
  themeLib = require('./theme.cjs');
}
const { buildThemeCss, normalizeTheme } = themeLib;

const DEFAULT_CLI_NAMES = process.platform === 'win32' ? ['claude.exe', 'claude'] : ['claude'];

function isRegularFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function loadConfig(resourcesPath) {
  const candidates = [
    path.join(resourcesPath || process.resourcesPath || '', 'claude-desktop-patch.json'),
    path.join(path.dirname(process.execPath), 'claude-desktop-patch.json')
  ];
  for (const candidate of candidates) {
    try {
      if (isRegularFile(candidate)) {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8').replace(/^\uFEFF/, ''));
        return { config: parsed && typeof parsed === 'object' ? parsed : {}, path: candidate };
      }
    } catch {
      // Keep the patched app usable even if the theme file is malformed.
    }
  }
  return { config: {}, path: null };
}

function resolveClaudeBinary(resourcesPath) {
  const { config } = loadConfig(resourcesPath);
  const cli = config.cli && typeof config.cli === 'object' ? config.cli : {};
  if (cli.usePath === false) return null;

  const override = process.env.CLAUDE_DESKTOP_CLI_PATH;
  if (typeof override === 'string' && override.trim()) {
    const candidate = path.resolve(override.trim().replace(/^"|"$/g, ''));
    if (isRegularFile(candidate)) return candidate;
  }

  const names = Array.isArray(cli.executableNames) && cli.executableNames.length
    ? cli.executableNames.filter((name) => typeof name === 'string' && name.trim()).map((name) => name.trim())
    : DEFAULT_CLI_NAMES;
  const pathValue = process.env.PATH || process.env.Path || '';
  for (const entry of pathValue.split(path.delimiter)) {
    const dir = entry.trim().replace(/^"|"$/g, '');
    if (!dir) continue;
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (isRegularFile(candidate)) return path.resolve(candidate);
    }
  }
  return null;
}

function themeCss(config) {
  const theme = config && config.theme && typeof config.theme === 'object' ? config.theme : null;
  if (!theme || theme.enabled === false) return '';
  try {
    return buildThemeCss(theme);
  } catch {
    return '';
  }
}

function installTheme(electron, resourcesPath) {
  const { config } = loadConfig(resourcesPath);
  const css = themeCss(config);
  if (!css) return false;
  const theme = normalizeTheme(config.theme);
  if (electron && electron.nativeTheme) {
    try {
      electron.nativeTheme.themeSource = theme.effectiveMode === 'light' ? 'light' : 'dark';
    } catch {}
  }
  if (!electron || !electron.app) return true;
  const seen = new WeakSet();
  const inject = (contents) => {
    try {
      if (!contents || contents.isDestroyed()) return;
      contents.insertCSS(css, { cssOrigin: 'author' }).catch(() => {});
    } catch {}
  };
  const attach = (contents) => {
    try {
      if (!contents || seen.has(contents)) return;
      seen.add(contents);
      contents.on('dom-ready', () => inject(contents));
      if (!contents.isLoading()) inject(contents);
    } catch {}
  };
  electron.app.on('web-contents-created', (_event, contents) => attach(contents));
  if (electron.webContents && typeof electron.webContents.getAllWebContents === 'function') {
    electron.app.whenReady().then(() => {
      for (const contents of electron.webContents.getAllWebContents()) attach(contents);
    }).catch(() => {});
  }
  return true;
}

function applyClaudeDesktopPatch(electron) {
  try {
    installTheme(electron, process.resourcesPath);
  } catch (error) {
    try { console.error('[exo-claude-desktop-theme] theme setup failed:', error); } catch {}
  }
}

applyClaudeDesktopPatch.resolveClaudeBinary = resolveClaudeBinary;
applyClaudeDesktopPatch.loadConfig = loadConfig;
applyClaudeDesktopPatch.themeCss = themeCss;
applyClaudeDesktopPatch.installTheme = installTheme;
applyClaudeDesktopPatch.normalizeTheme = normalizeTheme;
module.exports = applyClaudeDesktopPatch;