// The Tools page: MCP servers, instructions and skills, kept once and shared with every app.
const Tools = {
  PAGE: 100,
  part: 'servers', data: null, skills: null, shown: 100, find: '', only: '', turn: 0, busy: false,
  HINTS: {
    on: 'Switched on. Click to switch off.',
    off: 'Click to switch on.',
    changed: 'Someone changed this in the app. Click to put Exo\'s version back.',
    missing: 'Someone removed this from the app. Click to add it again.',
    own: 'The app has its own with this name. Exo leaves it alone.',
    unknown: 'Exo can\'t read this app\'s file.',
  },

  open() {
    if (!byId('tlBody')) this.build();
    this.load();
  },

  build() {
    byId('view-tools').innerHTML = `<div class="shr">
      <header class="shr-top">
        <div><h2>Shared tools</h2><p>Set up once in Exo, then switch on in the apps you want.</p></div>
        <button class="btn btn-sm" id="tlUndo" data-act="undo" hidden></button>
      </header>
      <div class="shr-bar">
        <div class="shr-parts" role="group" aria-label="What to share">
          ${[['servers', 'MCP servers'], ['texts', 'Instructions'], ['skills', 'Skills']].map(([id, name]) =>
            `<button type="button" data-part="${id}">${name}</button>`).join('')}
        </div>
        <div class="shr-acts" id="tlActs"></div>
      </div>
      <p class="ch-note bad" id="tlProblem" role="alert"></p>
      <div class="shr-body" id="tlBody"></div>
      <dialog class="tool-dialog" id="tlDialog" aria-labelledby="tlTitle"></dialog>
    </div>`;
    const view = byId('view-tools');
    view.addEventListener('click', (e) => {
      const button = e.target.closest('button');
      if (!button || button.disabled) return;
      const { part, act } = button.dataset;
      if (part) { this.part = part; this.shown = this.PAGE; this.load(); }
      if (act) this[act](button.dataset, button);
    });
    view.addEventListener('input', (e) => {
      if (e.target.id !== 'tlFind') return;
      this.find = e.target.value;
      this.shown = this.PAGE;
      this.drawSkills();
    });
    view.addEventListener('change', (e) => {
      if (e.target.id === 'tlOnly') { this.only = e.target.value; this.shown = this.PAGE; this.drawSkills(); }
      if (e.target.id === 'tlKind') this.kind();
    });
    view.addEventListener('submit', (e) => { e.preventDefault(); this.submit(); });
  },

  async load() {
    const turn = ++this.turn;
    try {
      const [data, skills] = await Promise.all([
        Local.ask('shared/list'),
        this.part === 'skills' ? Local.ask('shared/skills') : null,
      ]);
      if (turn !== this.turn) return;
      this.data = data;
      if (skills) this.skills = skills.skills;
      setText(byId('tlProblem'), '');
      this.draw();
    } catch (error) {
      if (turn === this.turn) setText(byId('tlProblem'), error.message);
    }
  },

  /// Sends one change, then shows how things really are now.
  async send(change) {
    if (this.busy) return false;
    this.busy = true;
    let done = null, problem = null;
    try {
      done = (await Local.ask('shared/change', change)).message;
    } catch (error) {
      problem = error.message;
    }
    this.busy = false;
    toast(problem || done, problem ? 9000 : 4000);
    await this.load();
    return !problem;
  },

  apps() { return this.data.apps; },

  draw() {
    document.querySelectorAll('.shr-parts button').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.part === this.part)));
    const undo = byId('tlUndo'), last = this.data.undo;
    undo.hidden = !last || this.part === 'skills';
    undo.textContent = 'Undo last change';
    undo.title = last ? `${last.what} (${new Date(last.time).toLocaleString()})` : '';
    if (this.part === 'servers') this.drawServers();
    if (this.part === 'texts') this.drawTexts();
    if (this.part === 'skills') this.drawSkillBar();
  },

  /// One switch per app. Apps that aren't on this computer only show when something is on for them.
  chips(act, id, stateOf) {
    return `<div class="shr-chips">${this.apps().map((app) => {
      const state = stateOf(app.id) || 'off';
      if (!app.installed && state === 'off') return '';
      const fixed = ['own', 'unknown'].includes(state);
      const label = { changed: ' · changed', missing: ' · missing', own: ' · own', unknown: ' · unreadable' }[state] || '';
      return `<button type="button" class="shr-chip ${state}" data-act="${act}" data-id="${esc(id)}" data-app="${app.id}"
        data-state="${state}" aria-pressed="${state === 'on'}" title="${esc(this.HINTS[state])}"${fixed ? ' disabled' : ''}>${esc(app.name)}${label}</button>`;
    }).join('')}</div>`;
  },

  empty: (title, text) => `<div class="shr-empty"><strong>${title}</strong><p>${text}</p></div>`,

  drawServers() {
    const { servers, waiting } = this.data.servers;
    setHtml(byId('tlActs'), `
      ${waiting ? `<button class="btn btn-sm" data-act="importServers">Add ${waiting} from your apps</button>` : ''}
      <button class="btn btn-accent btn-sm" data-act="editServer">Add server</button>`);
    setHtml(byId('tlBody'), servers.map((s) => {
      const where = s.spec.type === 'stdio' ? [s.spec.command, ...s.spec.args].join(' ') : s.spec.url;
      return `<section class="shr-row panel">
        <div class="shr-name"><strong>${esc(s.name)}</strong><code title="${esc(where)}">${esc(where)}</code></div>
        ${this.rowActs('Server', s.name)}
        ${this.chips('toggleServer', s.name, (app) => s.states[app])}
      </section>`;
    }).join('') || this.empty('No shared MCP servers yet', 'MCP servers give the apps extra abilities, such as reading a database or a website.'));
  },

  rowActs: (what, id) => `<div class="shr-row-acts">
    <button class="btn btn-sm" data-act="edit${what}" data-id="${esc(id)}">Edit</button>
    <button class="btn btn-danger btn-sm" data-act="delete${what}" data-id="${esc(id)}">Remove</button></div>`,

  drawTexts() {
    const { instructions, states, waiting } = this.data.instructions;
    const name = (id) => this.apps().find((a) => a.id === id)?.name || id;
    setHtml(byId('tlActs'), `
      ${waiting.map((app) => `<button class="btn btn-sm" data-act="copyText" data-app="${app}">Add ${esc(name(app))}'s own</button>`).join('')}
      <button class="btn btn-accent btn-sm" data-act="editText">Write instructions</button>`);
    setHtml(byId('tlBody'), instructions.map((i) => `<section class="shr-row panel">
        <div class="shr-name"><strong>${esc(i.name)}</strong><p>${esc(i.text.trim().slice(0, 200))}</p></div>
        ${this.rowActs('Text', i.id)}
        ${this.chips('toggleText', i.id, (app) => (i.apps.includes(app) ? states[app] : 'off'))}
      </section>`).join('') || this.empty('No shared instructions yet',
      'Instructions are what an app reads before every chat, such as CLAUDE.md or AGENTS.md. An app reads one at a time.'));
  },

  drawSkillBar() {
    if (!byId('tlFind')) {
      setHtml(byId('tlActs'), `
        <div class="search-box"><input id="tlFind" type="search" placeholder="Find a skill" aria-label="Find a skill" value="${esc(this.find)}" /></div>
        <select class="limit-select" id="tlOnly" aria-label="Show"><option value="">All skills</option><option value="shared">Shared by Exo</option></select>
        <select class="limit-select" id="tlApp" aria-label="App for all skills shown"></select>
        <button class="btn btn-sm" data-act="allSkills" data-on="1" id="tlAllOn"></button>
        <button class="btn btn-sm" data-act="allSkills" id="tlAllOff"></button>`);
      byId('tlOnly').value = this.only;
    }
    const chosen = byId('tlApp').value;
    setHtml(byId('tlApp'), this.apps().filter((a) => a.installed).map((a) =>
      `<option value="${a.id}"${a.id === chosen ? ' selected' : ''}>${esc(a.name)}</option>`).join(''));
    byId('tlApp').onchange = () => this.drawSkills();
    this.drawSkills();
  },

  matching() {
    const words = this.find.toLowerCase().split(/\s+/).filter(Boolean);
    return this.skills.filter((s) => (!this.only || s.shared)
      && words.every((w) => (s.name + ' ' + s.about).toLowerCase().includes(w)));
  },

  /// The skills shown that a click on "all on" or "all off" would change.
  changeable(on) {
    const app = byId('tlApp').value;
    const wanted = on ? ['off', 'missing'] : ['on', 'missing'];
    return this.matching().filter((s) => wanted.includes(s.states[app] || 'off')).map((s) => s.name);
  },

  drawSkills() {
    const all = this.matching(), rows = all.slice(0, this.shown);
    for (const [id, on, word] of [['tlAllOn', true, 'on'], ['tlAllOff', false, 'off']]) {
      const n = this.changeable(on).length;
      byId(id).textContent = `Switch ${n} ${word}`;
      byId(id).disabled = !n;
    }
    setHtml(byId('tlBody'), rows.map((s) => `<section class="shr-row panel">
        <div class="shr-name"><strong>${esc(s.name)}</strong><p>${esc(s.about)}</p></div>
        ${s.shared ? `<div class="shr-row-acts"><button class="btn btn-danger btn-sm" data-act="deleteSkill" data-id="${esc(s.name)}">Remove</button></div>` : ''}
        ${this.chips('toggleSkill', s.name, (app) => s.states[app])}
      </section>`).join('') + (all.length > rows.length
      ? `<button class="btn ch-more" data-act="moreSkills">Show more (${all.length - rows.length} left)</button>` : '')
      || this.empty(this.find || this.only ? 'No skill matches' : 'No skills yet', 'Skills are folders with a SKILL.md that teach an app how to do something.'));
  },

  moreSkills() { this.shown += this.PAGE; this.drawSkills(); },
  allSkills({ on }) { return this.send({ do: 'set_skills', names: this.changeable(!!on), app: byId('tlApp').value, on: !!on }); },
  toggleSkill({ id, app, state }) { return this.send({ do: 'set_skills', names: [id], app, on: state !== 'on' }); },
  deleteSkill({ id }) { return this.send({ do: 'delete_skill', name: id }); },
  toggleServer({ id, app, state }) { return this.send({ do: 'toggle_server', name: id, app, on: state !== 'on' }); },
  deleteServer({ id }) { return this.send({ do: 'delete_server', name: id }); },
  importServers() { return this.send({ do: 'import_servers' }); },
  toggleText({ id, app, state }) { return this.send({ do: 'toggle_instructions', id, app, on: state !== 'on' }); },
  deleteText({ id }) { return this.send({ do: 'delete_instructions', id }); },
  copyText({ app }) { return this.send({ do: 'copy_instructions', app }); },
  undo() { return this.send({ do: 'undo' }); },

  dialog(title, body) {
    const dialog = byId('tlDialog');
    dialog.innerHTML = `<form><div class="modal-head"><h3 id="tlTitle">${esc(title)}</h3>
        <button type="button" class="btn btn-ghost" data-act="close">Close</button></div>
      <div class="modal-body">${body}<output id="tlError" class="problem" role="alert"></output></div>
      <div class="modal-foot"><button class="btn btn-accent">Save</button></div></form>`;
    dialog.showModal();
  },

  close() { byId('tlDialog').close(); },

  editText({ id }) {
    const old = this.data.instructions.instructions.find((i) => i.id === id);
    this.editing = { what: 'text', id: old?.id || null };
    this.dialog(old ? 'Edit instructions' : 'Write instructions', `
      <div class="field"><label for="tlName">Name</label><input id="tlName" required maxlength="80" /></div>
      <div class="field"><label for="tlText">What the apps should know</label><textarea id="tlText" required></textarea></div>`);
    byId('tlName').value = old?.name || '';
    byId('tlText').value = old?.text || '';
  },

  editServer({ id }) {
    const old = this.data.servers.servers.find((s) => s.name === id);
    this.editing = { what: 'server', old: old?.name || null };
    const field = (key, label, area) => `<div class="field"><label for="${key}">${label}</label>${area
      ? `<textarea id="${key}" rows="2" spellcheck="false"></textarea>` : `<input id="${key}" spellcheck="false" autocomplete="off" />`}</div>`;
    this.dialog(old ? 'Edit server' : 'Add server', `
      ${old ? '' : `<div class="field"><label for="tlPaste">Paste its settings (JSON), if you have them</label>
        <textarea id="tlPaste" rows="2" spellcheck="false" placeholder='{ "mcpServers": { … } }'></textarea></div>`}
      <div class="tool-bar">${field('tlName', 'Name')}
        <div class="field"><label for="tlKind">Kind</label><select id="tlKind">
          <option value="stdio">Program on this computer</option><option value="http">Web address (HTTP)</option><option value="sse">Web address (SSE, older)</option></select></div></div>
      <div data-kind="stdio">${field('tlCommand', 'Command')}${field('tlArgs', 'Arguments, one per line', true)}
        ${field('tlEnv', 'Environment variables, NAME=value on each line', true)}${field('tlCwd', 'Folder to start in (optional)')}</div>
      <div data-kind="web">${field('tlUrl', 'Address')}${field('tlHeaders', 'Headers, Name: value on each line', true)}</div>
      <fieldset class="shr-apps"><legend>Switch on for</legend>${this.apps().filter((a) => a.installed || old?.apps.includes(a.id)).map((a) =>
        `<label><input type="checkbox" value="${a.id}"${old?.apps.includes(a.id) ? ' checked' : ''} /> ${esc(a.name)}</label>`).join('')}</fieldset>`);
    this.fill(old?.name || '', old?.spec || { type: 'stdio' });
    byId('tlPaste')?.addEventListener('input', (e) => this.paste(e.target.value));
  },

  lines: (map, between) => Object.entries(map || {}).map(([k, v]) => k + between + v).join('\n'),

  fill(name, spec) {
    const values = { tlName: name, tlKind: spec.type, tlCommand: spec.command, tlArgs: (spec.args || []).join('\n'),
      tlEnv: this.lines(spec.env, '='), tlCwd: spec.cwd, tlUrl: spec.url, tlHeaders: this.lines(spec.headers, ': ') };
    Object.entries(values).forEach(([id, value]) => { byId(id).value = value ?? ''; });
    this.kind();
  },

  kind() {
    const program = byId('tlKind').value === 'stdio';
    document.querySelectorAll('#tlDialog [data-kind]').forEach((el) => { el.hidden = (el.dataset.kind === 'stdio') !== program; });
  },

  /// Takes the forms that instructions on the web use: with or without the outer
  /// "mcpServers", and a command as text or as a list.
  parsePaste(text) {
    let doc = JSON.parse(text), name = '';
    doc = doc.mcpServers || doc.servers || doc.mcp || doc;
    if (!doc.command && !doc.url && !doc.httpUrl) [name, doc] = Object.entries(doc)[0] || ['', {}];
    const [command, ...rest] = [].concat(doc.command || []);
    const url = doc.httpUrl || doc.url;
    if (!command && !url) throw new Error('nothing to use');
    const kind = doc.type || doc.transport;
    const type = command ? 'stdio' : kind === 'sse' ? 'sse' : 'http';
    return [name, { type, command, args: [...rest, ...(doc.args || [])], env: doc.env || doc.environment, cwd: doc.cwd, url, headers: doc.headers }];
  },

  paste(text) {
    try {
      this.fill(...this.parsePaste(text));
      setText(byId('tlError'), '');
    } catch {
      setText(byId('tlError'), text.trim() ? 'This isn\'t complete JSON for a server yet.' : '');
    }
  },

  pairs(id, between, what) {
    const lines = byId(id).value.split('\n').filter((l) => l.trim());
    return Object.fromEntries(lines.map((line) => {
      const at = line.indexOf(between);
      if (at < 1) throw new Error(`"${line.trim()}" isn't a ${what}. Write it as ${what === 'header' ? 'Name: value' : 'NAME=value'}.`);
      const value = line.slice(at + 1);
      return [line.slice(0, at).trim(), what === 'header' ? value.trim() : value];
    }));
  },

  spec() {
    const value = (id) => byId(id).value.trim(), type = byId('tlKind').value;
    if (type !== 'stdio') return { type, url: value('tlUrl'), headers: this.pairs('tlHeaders', ':', 'header') };
    const args = byId('tlArgs').value.split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.trim());
    const spec = { type, command: value('tlCommand'), args, env: this.pairs('tlEnv', '=', 'variable') };
    return value('tlCwd') ? { ...spec, cwd: value('tlCwd') } : spec;
  },

  async submit() {
    const { what, id, old } = this.editing;
    try {
      const change = what === 'text'
        ? { do: 'save_instructions', id, name: byId('tlName').value, text: byId('tlText').value }
        : { do: 'save_server', old, server: { name: byId('tlName').value.trim(), spec: this.spec(),
          apps: [...document.querySelectorAll('.shr-apps input:checked')].map((box) => box.value) } };
      const { message } = await Local.ask('shared/change', change);
      this.close();
      toast(message);
      await this.load();
    } catch (error) {
      setText(byId('tlError'), error.message);
    }
  },
};
