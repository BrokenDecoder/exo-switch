import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Headless Chromium integration test for the Claude Desktop live path.
// Run with:  node --test plugins/harness-themer/themer.live.test.mjs
// (skipped automatically when no Chromium-based browser is installed).

const here = path.dirname(fileURLToPath(import.meta.url));
const THEMER = path.join(here, 'themer.mjs');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tempDir = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

function runThemer(stateDir, payload) {
  const result = spawnSync(process.execPath, [THEMER, '--state-dir', stateDir], {
    input: JSON.stringify(payload), encoding: 'utf8', timeout: 14000
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}
function findChrome() {
  const candidates = [
    process.env.CHROME_BIN,
    process.platform === 'win32' ? path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe') : null,
    process.platform === 'win32' ? path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe') : null,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
  ].filter(Boolean);
  return candidates.find((candidate) => { try { return fs.statSync(candidate).isFile(); } catch { return false; } }) || null;
}

function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); });
  });
}

test('Claude Desktop live mode injects, watches across a reload, reports status and resets', { timeout: 60000 }, async (t) => {
  if (typeof fetch !== 'function' || typeof WebSocket !== 'function') return t.skip('Node.js 22+ built-in fetch/WebSocket required');
  const chrome = findChrome();
  if (!chrome) return t.skip('No Chromium-based browser found for the live CDP test');
  const port = await freePort();
  const temp = tempDir('exo-themer-live-');
  const stateDir = path.join(temp, 'state');
  const profile = path.join(temp, 'profile');
  fs.mkdirSync(profile, { recursive: true });
  const browser = spawn(chrome, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1', 'about:blank'
  ], { stdio: 'ignore', windowsHide: true });
  try {
    let ready = false;
    for (let i = 0; i < 80 && !ready; i += 1) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        ready = Array.isArray(list) && list.some((target) => target.type === 'page');
      } catch { await wait(150); }
    }
    assert.ok(ready, 'headless browser exposes a page target');

    const applied = runThemer(stateDir, { action: 'apply', input: { harness: 'claude-desktop', port, launch: false, watch: true, theme: { sidebarBackground: '#101A2A', accent: '#D97756', borderThickness: 2, cornerRadius: 12 } } });
    assert.equal(applied.ok, true, JSON.stringify(applied));
    const result = applied.results[0];
    assert.equal(result.method, 'style-injection');
    assert.ok(result.injectedCount >= 1);
    assert.equal(result.watcher.running, true);

    await wait(1800);
    const status = runThemer(stateDir, { action: 'status', input: { harness: 'claude-desktop', port } });
    const live = status.harnesses['claude-desktop'].live;
    assert.equal(live.listening, true);
    assert.equal(live.watcher.running, true);
    assert.ok(live.pages.some((page) => page.ok && page.hasTheme));

    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = list.find((target) => target.type === 'page' && target.webSocketDebuggerUrl);
    await new Promise((resolve) => {
      const ws = new WebSocket(page.webSocketDebuggerUrl);
      ws.addEventListener('open', () => {
        ws.send(JSON.stringify({ id: 1, method: 'Page.reload', params: {} }));
        setTimeout(() => { try { ws.close(); } catch {} resolve(); }, 300);
      });
      ws.addEventListener('error', () => resolve());
      setTimeout(resolve, 2000);
    });
    await wait(3200);
    const afterReload = runThemer(stateDir, { action: 'status', input: { harness: 'claude-desktop', port } });
    assert.ok(afterReload.harnesses['claude-desktop'].live.pages.some((p) => p.ok && p.hasTheme));

    const reset = runThemer(stateDir, { action: 'reset', input: { harness: 'claude-desktop', port } });
    assert.equal(reset.ok, true);
    assert.equal(reset.results[0].watcherStopped, true);
    assert.ok(reset.results[0].removed.some((p) => p.removed));
    await wait(400);
    const after = runThemer(stateDir, { action: 'status', input: { harness: 'claude-desktop', port } });
    assert.equal(after.harnesses['claude-desktop'].live.watcher.running, false);
    assert.ok(after.harnesses['claude-desktop'].live.pages.every((p) => !p.hasTheme));
  } finally {
    try { browser.kill(); } catch {}
    await wait(300);
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
