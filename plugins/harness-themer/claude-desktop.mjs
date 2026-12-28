#!/usr/bin/env node
// Exo Switch harness demo: theme Claude Desktop.
//
// Two ways to apply a theme, both driven by the same generator (theme.cjs):
//
//   live     Launch (or attach to) the stock Claude Desktop with
//            --remote-debugging-port=<loopback port> and inject a <style>
//            element into every renderer page through the Electron DevTools
//            protocol. A detached watcher keeps re-applying the style to new
//            windows and after reloads. No Claude Desktop files are modified.
//
//   patched  Write resources/claude-desktop-patch.json plus the runtime hook
//            into a portable ASAR-patched Claude Desktop copy (the approach
//            built in D:\newharness). Restart the patched instance to apply.
//
// Tokens are not involved; the only secret-free state written is the theme
// JSON, a live port record and the watcher PID under the plugin's .state/ dir.

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { DEFAULT_THEME, THEME_FIELDS, buildThemeCss, describeTheme, normalizeTheme, themeSummary } = require('./theme.cjs');

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const SCRIPT_DIR = path.dirname(SCRIPT_PATH);
const STYLE_ID = 'exo-claude-desktop-theme';
const DEFAULT_PORT = 9333;
const WATCH_POLL_MS = 1500;
const WATCH_UNREACHABLE_LIMIT_MS = 120000;
const THEME_KEYS = [
  'foreground', 'background', 'sidebarBackground', 'panelBackground', 'popoverBackground',
  'userMessageBackground', 'accent', 'accentForeground', 'borderColor', 'borderThickness',
  'cornerRadius', 'borderRadius', 'selectionColor', 'mode'
];

let stateDir = '';
let themeFile = '';
let liveFile = '';
let watcherFile = '';

function setStateDir(directory) {
  stateDir = path.resolve(directory || path.join(SCRIPT_DIR, '.state', 'claude-desktop'));
  themeFile = path.join(stateDir, 'theme.json');
  liveFile = path.join(stateDir, 'live.json');
  watcherFile = path.join(stateDir, 'watcher.json');
}

setStateDir(path.join(SCRIPT_DIR, '.state', 'claude-desktop'));

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    return true;
  } catch {
    return false;
  }
}

function removeFile(file) {
  try { fs.unlinkSync(file); } catch {}
}

function isFile(file) {
  try { return fs.statSync(file).isFile(); } catch { return false; }
}

function pidAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (error) {
    return Boolean(error && error.code === 'EPERM');
  }
}

/** Accept either `{ theme: {...} }` or theme fields at the top level. */
function extractThemeInput(input) {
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

function executableCandidates(env = process.env) {
  const home = os.homedir();
  const list = [];
  if (process.platform === 'win32') {
    const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const pf = env.ProgramFiles || 'C:\\Program Files';
    list.push(
      path.join(local, 'Programs', 'Claude', 'Claude.exe'),
      path.join(local, 'Programs', 'claude', 'Claude.exe'),
      path.join(local, 'AnthropicClaude', 'claude.exe'),
      path.join(local, 'Claude', 'claude.exe'),
      path.join(pf, 'Claude', 'Claude.exe'),
      path.join(pf, 'AnthropicClaude', 'claude.exe'),
      path.join(local, 'Microsoft', 'WindowsApps', 'claude.exe')
    );
    for (const root of [env.ProgramFiles, env['ProgramFiles(x86)']].filter(Boolean)) {
      const apps = path.join(root, 'WindowsApps');
      try {
        for (const name of fs.readdirSync(apps).filter((n) => /^Claude_/i.test(n)).sort().reverse()) {
          list.push(path.join(apps, name, 'app', 'claude.exe'));
        }
      } catch {}
    }
  } else if (process.platform === 'darwin') {
    list.push('/Applications/Claude.app/Contents/MacOS/Claude', path.join(home, 'Applications', 'Claude.app', 'Contents', 'MacOS', 'Claude'));
  } else {
    list.push('/usr/bin/claude-desktop', '/usr/local/bin/claude-desktop', '/opt/claude-desktop/claude-desktop', path.join(home, '.local', 'bin', 'claude-desktop'));
  }
  return list;
}

function detectExecutable(input = {}, env = process.env) {
  const explicit = [input.executable, env.CLAUDE_DESKTOP_EXECUTABLE].filter((v) => typeof v === 'string' && v.trim());
  for (const candidate of explicit) {
    const resolved = path.resolve(candidate.trim());
    return { path: resolved, source: 'configured', exists: isFile(resolved) };
  }
  if (typeof input.instanceDir === 'string' && input.instanceDir.trim()) {
    const candidate = path.join(path.resolve(input.instanceDir.trim()), process.platform === 'win32' ? 'claude.exe' : 'claude');
    if (isFile(candidate)) return { path: candidate, source: 'patched-instance', exists: true };
  }
  for (const candidate of executableCandidates(env)) {
    if (isFile(candidate)) return { path: candidate, source: 'auto-detected', exists: true };
  }
  return null;
}

function resolvePatchedDir(input = {}, env = process.env) {
  const given = [input.instanceDir, env.CLAUDE_DESKTOP_PATCH_DIR].find((v) => typeof v === 'string' && v.trim());
  if (!given) return null;
  const dir = path.resolve(given.trim());
  return { dir, valid: fs.existsSync(path.join(dir, 'resources')) };
}

// ---------------------------------------------------------------------------
// DevTools protocol (live mode)
// ---------------------------------------------------------------------------

function uiError(message) {
  return message instanceof Error ? message : new Error(String(message));
}

function evaluateCdp(webSocketUrl, expression, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    if (typeof WebSocket !== 'function') {
      reject(new Error('This Node.js runtime has no built-in WebSocket (Node.js 22+ is required for live mode).'));
      return;
    }
    let settled = false;
    const ws = new WebSocket(webSocketUrl);
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      if (error) reject(uiError(error)); else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error(`DevTools evaluation timed out after ${timeoutMs} ms.`)), timeoutMs);
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression, returnByValue: true, awaitPromise: true }
      }));
    });
    ws.addEventListener('message', (event) => {
      let message;
      try {
        message = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data));
      } catch {
        return;
      }
      if (message.id !== 1) return;
      if (message.error) return finish(new Error(message.error.message || 'DevTools error.'));
      if (message.result && message.result.exceptionDetails) {
        const details = message.result.exceptionDetails;
        return finish(new Error(details.exception && details.exception.description ? details.exception.description : details.text || 'Renderer exception.'));
      }
      finish(null, message.result && message.result.result ? message.result.result.value : undefined);
    });
    ws.addEventListener('error', () => finish(new Error('DevTools WebSocket connection failed.')));
    ws.addEventListener('close', () => finish(new Error('DevTools connection closed before a response arrived.')));
  });
}

async function listTargets(port, timeoutMs = 1000) {
  if (typeof fetch !== 'function') throw new Error('This Node.js runtime has no built-in fetch (Node.js 18+ is required).');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: controller.signal, redirect: 'error' });
    if (!response.ok) throw new Error(`DevTools endpoint replied HTTP ${response.status}.`);
    const payload = await response.json();
    return Array.isArray(payload) ? payload : [];
  } finally {
    clearTimeout(timer);
  }
}

async function probeListening(port, timeoutMs = 700) {
  try {
    await listTargets(port, timeoutMs);
    return true;
  } catch {
    return false;
  }
}

function pageTargets(targets) {
  return (Array.isArray(targets) ? targets : []).filter((target) =>
    target && target.type === 'page' && typeof target.webSocketDebuggerUrl === 'string' &&
    !String(target.url || '').startsWith('devtools://'));
}

function injectExpression(css, mode) {
  return `(() => {
    const css = ${JSON.stringify(css)};
    const id = ${JSON.stringify(STYLE_ID)};
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement('style');
      el.id = id;
      el.dataset.exoTheme = 'claude-desktop-theme';
      (document.head || document.documentElement).appendChild(el);
    }
    el.textContent = css;
    if (document.documentElement) {
      document.documentElement.dataset.exoTheme = 'active';
      document.documentElement.style.colorScheme = ${JSON.stringify(mode)};
    }
    return { title: document.title, url: location.href, hasTheme: true, cssLength: css.length };
  })()`;
}

const STATUS_EXPRESSION = `(() => {
  const el = document.getElementById(${JSON.stringify(STYLE_ID)});
  return {
    title: document.title,
    url: location.href,
    hasTheme: !!el,
    cssLength: el ? (el.textContent || '').length : 0,
    active: document.documentElement ? document.documentElement.dataset.exoTheme === 'active' : false
  };
})()`;

const RESET_EXPRESSION = `(() => {
  const el = document.getElementById(${JSON.stringify(STYLE_ID)});
  const removed = !!el;
  if (el) el.remove();
  if (document.documentElement) {
    delete document.documentElement.dataset.exoTheme;
    document.documentElement.style.removeProperty('color-scheme');
  }
  return { title: document.title, url: location.href, removed };
})()`;

async function runOnPages(port, expression, timeoutMs = 2500) {
  const targets = pageTargets(await listTargets(port, 1500));
  return Promise.all(targets.map(async (target) => {
    try {
      const value = await evaluateCdp(target.webSocketDebuggerUrl, expression, timeoutMs);
      return { id: target.id, ok: true, ...(value && typeof value === 'object' ? value : { value }) };
    } catch (error) {
      return { id: target.id, ok: false, title: target.title, url: target.url, error: error.message || String(error) };
    }
  }));
}

async function injectIntoPages(port, css, mode) {
  return runOnPages(port, injectExpression(css, mode));
}

async function statusPages(port) {
  return runOnPages(port, STATUS_EXPRESSION, 1500);
}

async function resetPages(port) {
  return runOnPages(port, RESET_EXPRESSION, 1500);
}

function findFreePort() {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(DEFAULT_PORT));
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : DEFAULT_PORT;
      server.close(() => resolve(port));
    });
  });
}

function launchClaude(executable, port, userDataDir) {
  const childArgs = [`--remote-debugging-port=${port}`];
  if (typeof userDataDir === 'string' && userDataDir.trim()) childArgs.push(`--user-data-dir=${path.resolve(userDataDir.trim())}`);
  const child = spawn(executable, childArgs, { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
  return child.pid;
}

async function waitForPort(port, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await probeListening(port, 500)) return true;
    await delay(250);
  }
  return false;
}

function stopWatcher() {
  const state = readJson(watcherFile, null);
  if (!state) return { stopped: false };
  const pid = Number(state.pid);
  const alive = pidAlive(pid);
  if (alive) {
    try { process.kill(pid); } catch {}
  }
  removeFile(watcherFile);
  return { stopped: alive, pid: Number.isInteger(pid) ? pid : undefined, port: Number(state.port) || undefined };
}

function watcherState() {
  const state = readJson(watcherFile, null);
  if (!state) return { running: false };
  const alive = pidAlive(state.pid);
  if (!alive) {
    removeFile(watcherFile);
    return { running: false, stale: true, port: Number(state.port) || undefined };
  }
  return { running: true, pid: Number(state.pid), port: Number(state.port), updatedAt: state.updatedAt };
}

async function choosePort(input) {
  if (input.port !== undefined && input.port !== null && input.port !== '') {
    const port = clamp(input.port, 1024, 65535, 0);
    if (port >= 1024) return { port, note: null };
    return { port: await findFreePort(), note: `port must be 1024-65535; using ${DEFAULT_PORT} or a free port instead.` };
  }
  const live = readJson(liveFile, null);
  if (live && Number.isInteger(Number(live.port))) {
    const previous = Number(live.port);
    if (previous >= 1024 && previous <= 65535 && (pidAlive((readJson(watcherFile, {}) || {}).pid) || await probeListening(previous, 500))) {
      return { port: previous, note: null };
    }
  }
  return { port: await findFreePort(), note: null };
}

// ---------------------------------------------------------------------------
// Patched-instance mode
// ---------------------------------------------------------------------------

function patchedDescription(instanceDir) {
  if (!instanceDir) return { configured: false };
  const resources = path.join(instanceDir.dir, 'resources');
  const configPath = path.join(resources, 'claude-desktop-patch.json');
  const existing = readJson(configPath, null);
  return {
    configured: true,
    valid: instanceDir.valid,
    instanceDir: instanceDir.dir,
    configPath,
    configExists: existing !== null,
    themeEnabled: existing && existing.theme ? existing.theme.enabled !== false : null,
    theme: existing && existing.theme ? existing.theme : null,
    runtimePresent: isFile(path.join(resources, 'claude-desktop-patch.js')),
    themeLibPresent: isFile(path.join(resources, 'claude-desktop-theme.cjs')),
    backupPath: isFile(`${configPath}.exo-backup.json`) ? `${configPath}.exo-backup.json` : null
  };
}

export const HARNESS = 'claude-desktop';
export const METHOD_LIVE = 'style-injection';
export const METHOD_PATCHED = 'patched-config';

export function capabilities() {
  return {
    harness: HARNESS,
    label: 'Claude Desktop (Electron)',
    method: 'style-injection (live) / patched-config (ASAR-patched copy)',
    native: [],
    injected: [
      'foreground', 'background', 'sidebarBackground', 'panelBackground', 'popoverBackground',
      'userMessageBackground', 'accent', 'accentForeground', 'borderColor', 'borderThickness',
      'cornerRadius', 'selectionColor', 'mode'
    ],
    unsupported: [
      'contentMaxWidth', 'sidebarWidthPercent', 'promptMaxWidth', 'promptMaxHeight', 'animations',
      'effects', 'statusLineColors', 'diffStyle', 'scrollSpeed', 'scrollAcceleration', 'mouse'
    ],
    notes: [
      'Claude Desktop has no user-facing color/layout configuration, so this is the one harness that uses style injection (live DevTools port) or the patched-instance runtime hook.',
      'Live mode never edits Claude Desktop files; quitting Claude Desktop removes the theme. A detached watcher re-applies it to new windows and reloads.',
      'Patched mode writes resources/claude-desktop-patch.json and two runtime files into an already-patched Claude Desktop copy (the D:\\newharness build-instance.py layout).'
    ]
  };
}

function themeAppliedFields(theme) {
  const colors = [
    'foreground', 'background', 'sidebarBackground', 'panelBackground', 'popoverBackground',
    'userMessageBackground', 'accent', 'accentForeground', 'borderColor', 'selectionColor', 'mode'
  ].filter((key) => theme && theme[key] !== undefined && theme[key] !== null);
  return { colors, shape: ['borderThickness', 'cornerRadius'] };
}

function applyPatched(instanceDir, options, themeInput) {
  if (!instanceDir || !instanceDir.valid) {
    return { ok: false, harness: HARNESS, method: METHOD_PATCHED, message: 'Patched mode needs instanceDir (or CLAUDE_DESKTOP_PATCH_DIR) pointing at a Claude Desktop copy with a resources/ folder.' };
  }
  const resources = path.join(instanceDir.dir, 'resources');
  const configPath = path.join(resources, 'claude-desktop-patch.json');
  const backupPath = `${configPath}.exo-backup.json`;
  const existing = readJson(configPath, {});
  if (isFile(configPath) && !isFile(backupPath)) {
    try { fs.copyFileSync(configPath, backupPath); } catch {}
  }
  const existingTheme = existing.theme && typeof existing.theme === 'object' ? existing.theme : {};
  const described = describeTheme(themeInput);
  const theme = { ...described.theme, enabled: options.enabled !== false };
  const next = { ...existing, theme: { ...existingTheme, ...theme, borderRadius: theme.cornerRadius } };
  if (!writeJson(configPath, next)) return { ok: false, harness: HARNESS, method: METHOD_PATCHED, message: `Could not write ${configPath}.` };
  try {
    fs.copyFileSync(path.join(SCRIPT_DIR, 'theme.cjs'), path.join(resources, 'claude-desktop-theme.cjs'));
    fs.copyFileSync(path.join(SCRIPT_DIR, 'claude-desktop-patch.js'), path.join(resources, 'claude-desktop-patch.js'));
  } catch (error) {
    return { ok: false, harness: HARNESS, method: METHOD_PATCHED, message: `Theme config was written, but the runtime hook could not be installed: ${error.message}` };
  }
  return {
    ok: true,
    harness: HARNESS,
    method: METHOD_PATCHED,
    target: 'patched',
    applied: themeAppliedFields(theme),
    instanceDir: instanceDir.dir,
    configPath,
    backupPath: isFile(backupPath) ? backupPath : null,
    runtimeWritten: true,
    restartRequired: true,
    warnings: described.warnings,
    notes: [
      'Quit and relaunch this Claude Desktop copy with your patched launcher to apply the theme.',
      'The patch hook is loaded by the launcher.js bootstrap in the patched app.asar (the D:\\newharness build-instance.py approach).'
    ]
  };
}

function resetPatched(instanceDir) {
  if (!instanceDir || !instanceDir.valid) {
    return { ok: false, harness: HARNESS, method: METHOD_PATCHED, message: 'Patched mode needs instanceDir (or CLAUDE_DESKTOP_PATCH_DIR).' };
  }
  const resources = path.join(instanceDir.dir, 'resources');
  const configPath = path.join(resources, 'claude-desktop-patch.json');
  const existing = readJson(configPath, null);
  if (!existing) return { ok: false, harness: HARNESS, method: METHOD_PATCHED, message: `No patch config found at ${configPath}.` };
  const backupPath = `${configPath}.exo-backup.json`;
  if (isFile(configPath) && !isFile(backupPath)) {
    try { fs.copyFileSync(configPath, backupPath); } catch {}
  }
  const next = { ...existing, theme: { ...(existing.theme && typeof existing.theme === 'object' ? existing.theme : {}), enabled: false } };
  if (!writeJson(configPath, next)) return { ok: false, harness: HARNESS, method: METHOD_PATCHED, message: `Could not write ${configPath}.` };
  return {
    ok: true,
    harness: HARNESS,
    method: METHOD_PATCHED,
    target: 'patched',
    restored: true,
    instanceDir: instanceDir.dir,
    configPath,
    backupPath: isFile(backupPath) ? backupPath : null,
    restartRequired: true,
    notes: ['Theme overrides are disabled. Quit and relaunch the patched Claude Desktop to return to its default look.']
  };
}

// ---------------------------------------------------------------------------
// Live mode (loopback DevTools style injection) and watcher
// ---------------------------------------------------------------------------

function requireLiveRuntime() {
  if (typeof fetch !== 'function' || typeof WebSocket !== 'function') {
    return 'Live mode needs Node.js 22 or newer (built-in fetch and WebSocket). Use Node 22+ on PATH or choose target "patched".';
  }
  return null;
}

async function applyLive(options, themeInput) {
  const runtimeProblem = requireLiveRuntime();
  if (runtimeProblem) return { ok: false, harness: HARNESS, method: METHOD_LIVE, message: runtimeProblem };
  const warnings = [];
  const chosen = await choosePort(options);
  if (chosen.note) warnings.push(chosen.note);
  const port = chosen.port;
  const described = describeTheme(themeInput);
  warnings.push(...described.warnings);
  const theme = described.theme;
  const css = buildThemeCss(theme);

  let listening = await probeListening(port, 700);
  let launched = false;
  let executable = null;
  if (!listening) {
    if (options.launch !== true) {
      return {
        ok: true,
        harness: HARNESS,
        method: METHOD_LIVE,
        target: 'live',
        skipped: true,
        port,
        warnings,
        notes: [
          `Claude Desktop is not listening for DevTools on 127.0.0.1:${port}.`,
          `Start Claude Desktop with --remote-debugging-port=${port} and rerun, or pass launch: true to let the themer launch it.`
        ]
      };
    }
    const detected = detectExecutable(options);
    if (!detected) {
      return { ok: false, harness: HARNESS, method: METHOD_LIVE, target: 'live', message: 'Could not find the Claude Desktop executable. Pass executable, or instanceDir pointing at a patched copy.' };
    }
    if (detected.exists === false) {
      return { ok: false, harness: HARNESS, method: METHOD_LIVE, target: 'live', message: `The configured Claude Desktop executable does not exist: ${detected.path}` };
    }
    executable = detected.path;
    try {
      launchClaude(executable, port, options.userDataDir);
      launched = true;
    } catch (error) {
      return { ok: false, harness: HARNESS, method: METHOD_LIVE, target: 'live', message: `Could not start ${executable}: ${error.message}` };
    }
    const waitMs = clamp(options.waitMs, 1000, 14000, 9000);
    listening = await waitForPort(port, waitMs);
    if (!listening) {
      return {
        ok: false,
        harness: HARNESS,
        method: METHOD_LIVE,
        target: 'live',
        port,
        launched,
        executable,
        message: `Started Claude Desktop with --remote-debugging-port=${port}, but the endpoint did not appear within ${waitMs} ms. Claude Desktop may already be running without that flag; quit it completely and retry.`
      };
    }
  }

  writeJson(themeFile, theme);
  stopWatcher();
  const injected = await injectIntoPages(port, css, theme.effectiveMode);
  const successful = injected.filter((p) => p.ok).length;
  let watcher = { running: false };
  if (options.watch !== false && successful > 0) {
    const child = spawn(process.execPath, [path.join(SCRIPT_DIR, 'themer.mjs'), '--watch-claude', '--port', String(port), '--state-dir', stateDir], {
      cwd: SCRIPT_DIR,
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    child.on('error', () => {});
    child.unref();
    watcher = { running: true, pid: child.pid, port };
    writeJson(watcherFile, { pid: child.pid, port, startedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), pages: successful, script: 'harness-themer/claude-desktop' });
  } else if (successful === 0) {
    warnings.push('No renderer page accepted the theme yet. Open a Claude window or reload it, then run apply again.');
  }
  writeJson(liveFile, { port, executable, launchedAt: new Date().toISOString(), watch: watcher.running });
  return {
    ok: true,
    harness: HARNESS,
    method: METHOD_LIVE,
    target: 'live',
    port,
    launched,
    executable,
    injected,
    injectedCount: successful,
    watcher,
    applied: themeAppliedFields(theme),
    warnings,
    notes: [
      'The theme is injected into the running renderer only; quit Claude Desktop or run reset to remove it.',
      watcher.running ? 'A background watcher keeps applying the theme to new windows and reloads; reset stops it.' : 'Watcher disabled for this run.'
    ]
  };
}

async function resetLive(options) {
  const live = readJson(liveFile, {}) || {};
  const requested = options.port !== undefined ? clamp(options.port, 1024, 65535, 0) : 0;
  const port = requested >= 1024 ? requested : (Number(live.port) >= 1024 ? Number(live.port) : DEFAULT_PORT);
  const stopped = stopWatcher();
  let listening = false;
  let pages = [];
  if (typeof fetch === 'function' && typeof WebSocket === 'function') {
    listening = await probeListening(port, 700);
    if (listening) pages = await resetPages(port);
  }
  removeFile(themeFile);
  removeFile(liveFile);
  return {
    ok: true,
    harness: HARNESS,
    method: METHOD_LIVE,
    target: 'live',
    restored: true,
    port,
    listening,
    removed: pages,
    watcherStopped: stopped.stopped,
    notes: [listening ? 'Theme style removed from open windows; the watcher was stopped.' : 'No Claude Desktop DevTools endpoint was reachable; the watcher was stopped.']
  };
}

async function statusAction(options) {
  const liveState = readJson(liveFile, {}) || {};
  const watcher = watcherState();
  const requested = options.port !== undefined ? clamp(options.port, 1024, 65535, 0) : 0;
  const port = requested >= 1024 ? requested : (Number(liveState.port) >= 1024 ? Number(liveState.port) : (watcher.port || DEFAULT_PORT));
  const patched = patchedDescription(resolvePatchedDir(options));
  let listening = false;
  let pages = [];
  if (typeof fetch === 'function' && typeof WebSocket === 'function') {
    listening = await probeListening(port, 700);
    if (listening) pages = await statusPages(port);
  }
  return {
    ok: true,
    harness: HARNESS,
    method: 'style-injection / patched-config',
    detected: Boolean((patched && patched.valid) || detectExecutable(options)),
    stateDir,
    live: { port, listening, pages, watcher },
    patched,
    savedTheme: readJson(themeFile, null)
  };
}

export function explain(options = {}) {
  const patched = resolvePatchedDir(options);
  return {
    ok: true,
    harness: HARNESS,
    node: process.version,
    runtime: { hasFetch: typeof fetch === 'function', hasWebSocket: typeof WebSocket === 'function' },
    defaults: DEFAULT_THEME,
    themeFields: THEME_FIELDS,
    actionInputs: {
      target: '"live" (default) or "patched".',
      instanceDir: 'Patched Claude Desktop folder (contains resources/). Or set CLAUDE_DESKTOP_PATCH_DIR.',
      port: 'Live DevTools port (1024-65535). Default: saved port or a free loopback port.',
      executable: 'Optional Claude Desktop executable for live mode.',
      userDataDir: 'Optional --user-data-dir passed when launching Claude Desktop.',
      launch: 'Live mode: true to launch Claude Desktop when no debugging endpoint is listening (default false: attach only).',
      watch: 'Live mode: start the detached re-injection watcher (default true).',
      waitMs: 'Live launch wait 1000-14000 ms (default 9000).'
    },
    executableCandidates: executableCandidates().map((candidate) => ({ path: candidate, exists: isFile(candidate) })),
    patched: patchedDescription(patched),
    notes: capabilities().notes
  };
}

export async function runWatcher(port, directory) {
  const themePath = path.join(directory, 'theme.json');
  const statePath = path.join(directory, 'watcher.json');
  fs.mkdirSync(directory, { recursive: true });
  const startedAt = new Date().toISOString();
  let stopping = false;
  let lastOk = null;
  let pages = 0;
  let ticks = 0;
  let unreachableSince = 0;
  const writeState = () => {
    const payload = { pid: process.pid, port, startedAt, updatedAt: new Date().toISOString(), lastOk, pages, script: 'harness-themer/claude-desktop' };
    try { fs.writeFileSync(statePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8'); } catch {}
  };
  const stop = () => { stopping = true; removeFile(statePath); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  writeState();
  while (!stopping) {
    try {
      const saved = readJson(themePath, null);
      if (!saved) break;
      const theme = normalizeTheme(saved);
      const css = buildThemeCss(theme);
      try {
        const results = await injectIntoPages(port, css, theme.effectiveMode);
        unreachableSince = 0;
        pages = results.length;
        lastOk = new Date().toISOString();
      } catch {
        if (!unreachableSince) unreachableSince = Date.now();
      }
    } catch {
      // Keep trying until theme.json is removed or Claude stays closed long enough to stop.
    }
    ticks += 1;
    if (ticks % 4 === 0) writeState();
    if (unreachableSince && Date.now() - unreachableSince > WATCH_UNREACHABLE_LIMIT_MS) break;
    await delay(WATCH_POLL_MS);
  }
  removeFile(statePath);
}

export function detect(options = {}) {
  const patched = resolvePatchedDir(options);
  const executable = detectExecutable(options);
  return {
    harness: HARNESS,
    found: Boolean((patched && patched.valid) || (executable && executable.exists)),
    executable,
    patched
  };
}

export async function apply({ theme, layout = {}, options = {}, stateDir: directory }) {
  setStateDir(directory);
  const target = options.target === 'patched' || (!options.target && options.instanceDir) ? 'patched' : 'live';
  return target === 'patched' ? applyPatched(resolvePatchedDir(options), options, theme) : applyLive(options, theme);
}

export async function reset({ options = {}, stateDir: directory }) {
  setStateDir(directory);
  const target = options.target === 'patched' || (!options.target && options.instanceDir) ? 'patched' : 'live';
  return target === 'patched' ? resetPatched(resolvePatchedDir(options)) : resetLive(options);
}

export async function status({ options = {}, stateDir: directory }) {
  setStateDir(directory);
  return statusAction(options);
}