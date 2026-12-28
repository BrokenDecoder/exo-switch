// The Settings page: its side menu, and which fields still have to be saved.
const SettingsPage = {
  changed: new Set(),
  fields: ['setBlockedModels', 'setCooldown', 'setRetries', 'setTurnMax', 'setTurnKeep', 'setSfMode', 'setSessionRotate', 'setBreakerThreshold', 'setBreakerCooldown', 'setDecacherMode', 'setCacheDir', 'setCacheTtl', 'setCacheMax'],

  attach() {
    // A field you are changing keeps your value while the page refreshes around it.
    const note = (e) => {
      if (!this.fields.includes(e.target.id)) return;
      this.changed.add(e.target.id);
      this.showSave();
    };
    const page = byId('view-settings');
    page.addEventListener('input', note);
    page.addEventListener('change', note);
    page.querySelector('.set-nav').addEventListener('click', (e) => {
      const button = e.target.closest('[data-go]');
      if (button) this.go(button.dataset.go);
    });
    byId('setScroll').addEventListener('scroll', () => this.follow(), { passive: true });
    this.mark('failover');
  },

  parts() { return [...document.querySelectorAll('#view-settings [data-part]')]; },

  go(name) {
    this.parts().find((p) => p.dataset.part === name)?.scrollIntoView({ block: 'start', behavior: 'instant' });
    this.mark(name);
  },

  // Marks the part at the top of the window, or the last one when the page is at its end.
  follow() {
    const box = byId('setScroll'), parts = this.parts();
    const top = box.getBoundingClientRect().top + 80;
    const passed = parts.filter((p) => p.getBoundingClientRect().top <= top);
    const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
    // A part picked in the menu that can't reach the top stays marked at the end.
    if (atEnd && parts.indexOf(parts.find((p) => p.dataset.part === this.current)) >= passed.length) return;
    this.mark((passed.at(-1) || parts[0]).dataset.part);
  },

  mark(name) {
    this.current = name;
    document.querySelectorAll('.set-nav [data-go]').forEach((b) => {
      if (b.dataset.go === name) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
  },

  showSave() {
    byId('setSave').disabled = !this.changed.size;
    setText(byId('setHint'), this.changed.size ? 'You have unsaved changes.' : 'Switches save right away.');
  },

  saved() {
    this.changed.clear();
    this.showSave();
  },
};
