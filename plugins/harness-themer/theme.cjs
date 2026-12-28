'use strict';

// Shared theme model for the generalized harness themer demo.
//
// `describeTheme`/`buildThemeCss` feed the Claude Desktop injection and the
// patched-instance runtime hook; the Codex and OpenCode adapters use the color
// helpers to generate their native theme files (`.tmTheme` / theme JSON).
//
// Colors are #RRGGBB. Everything except the three required anchors (foreground,
// background, accent) is derived unless explicitly overridden.

const DEFAULT_THEME = Object.freeze({
  foreground: '#E7EDF7',
  background: '#0C1320',
  accent: '#D97757',
  borderThickness: '1px',
  cornerRadius: '14px',
  mode: 'auto'
});

const THEME_FIELDS = Object.freeze({
  foreground: 'Primary text color (#RRGGBB). Also the base for muted text, washes and default borders.',
  background: 'Main window / non-sidebar background color (#RRGGBB).',
  sidebarBackground: 'Sidebar background (#RRGGBB). Defaults to a slight foreground tint over background.',
  panelBackground: 'Panel background (#RRGGBB). Defaults to a slightly stronger mix than surface 1.',
  popoverBackground: 'Popover background (#RRGGBB). Defaults to a stronger mix for floating surfaces.',
  userMessageBackground: 'User message bubble background (#RRGGBB). Defaults to surface 2.',
  accent: 'Accent color (#RRGGBB) for brand capsules, links, focus and the Anthropic clay/orange variables. Default #D97757.',
  accentForeground: 'Text/icon color placed on the accent (#RRGGBB). Default is chosen for contrast against accent.',
  borderColor: 'Explicit border color (#RRGGBB). When omitted, borders use translucent foreground tints.',
  borderThickness: 'Ring/hairline thickness in px (0-4, number or "Npx"). Default "1px".',
  cornerRadius: 'Base corner radius (0-40 px number, or a "Npx"/"Nrem"/"Nem"/"N%" string). Default "14px".',
  selectionColor: 'Text selection background (#RRGGBB). Default is accent at 30% alpha.',
  mode: 'dark, light or auto (auto follows background luminance).'
});

const ORANGE_STOPS = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 150, 200, 250, 300, 350, 400, 450, 500, 550, 600, 650, 700, 750, 800, 810, 820, 830, 840, 850, 860, 870, 880, 890, 900];
const ROLE_STOPS = [50, 100, 250, 300, 400, 450, 600, 700, 800, 850];

function clamp01(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function parseHex(value) {
  if (typeof value !== 'string') return null;
  let text = value.trim();
  if (/^#[0-9a-fA-F]{3}$/.test(text)) {
    text = `#${text[1]}${text[1]}${text[2]}${text[2]}${text[3]}${text[3]}`;
  }
  const match = /^#([0-9a-fA-F]{6})$/.exec(text);
  if (!match) return null;
  const n = parseInt(match[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, hex: `#${match[1].toUpperCase()}` };
}

function toHex(color) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(color.r)}${c(color.g)}${c(color.b)}`.toUpperCase();
}

function mix(a, b, amount) {
  const t = clamp01(amount);
  const c = (x, y) => Math.round(x + (y - x) * t);
  return { r: c(a.r, b.r), g: c(a.g, b.g), b: c(a.b, b.b), hex: toHex({ r: c(a.r, b.r), g: c(a.g, b.g), b: c(a.b, b.b) }) };
}

function rgba(color, alpha) {
  return `rgba(${color.r}, ${color.g}, ${color.b}, ${Math.round(clamp01(alpha) * 1000) / 1000})`;
}

function channel(v) {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function luminance(color) {
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}

function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const light = Math.max(la, lb);
  const dark = Math.min(la, lb);
  return (light + 0.05) / (dark + 0.05);
}

function contrastText(background) {
  const dark = { r: 12, g: 18, b: 32, hex: '#0C1220' };
  const light = { r: 255, g: 255, b: 255, hex: '#FFFFFF' };
  return contrastRatio(background, dark) >= contrastRatio(background, light) ? dark : light;
}

/** Nudge `color` toward white on dark backgrounds or black on light ones until readable. */
function ensureContrast(color, background, minimum = 4.5) {
  if (contrastRatio(color, background) >= minimum) return color;
  const target = luminance(background) < 0.42
    ? { r: 255, g: 255, b: 255, hex: '#FFFFFF' }
    : { r: 0, g: 0, b: 0, hex: '#000000' };
  for (let step = 1; step <= 12; step += 1) {
    const candidate = mix(color, target, step / 12);
    if (contrastRatio(candidate, background) >= minimum) return candidate;
  }
  return target;
}

function accentRamp(accent) {
  const white = { r: 255, g: 255, b: 255 };
  const black = { r: 0, g: 0, b: 0 };
  const ramp = {};
  for (const stop of ORANGE_STOPS) {
    if (stop === 0) {
      ramp[stop] = '#FFFFFF';
    } else if (stop <= 400) {
      const weight = Math.pow(1 - stop / 400, 1.15) * 0.96;
      ramp[stop] = mix(accent, white, weight).hex;
    } else {
      const weight = Math.pow((stop - 400) / 500, 0.9);
      ramp[stop] = mix(accent, black, weight).hex;
    }
  }
  return ramp;
}

function parseBorderThickness(value, fallback) {
  if (value === undefined || value === null || value === '') return { value: fallback, warning: null };
  let pixels = null;
  if (typeof value === 'number' && Number.isFinite(value)) pixels = value;
  else if (typeof value === 'string') {
    const text = value.trim();
    if (/^0$/.test(text)) pixels = 0;
    else {
      const match = /^(\d+(?:\.\d+)?)px$/.exec(text);
      if (match) pixels = Number(match[1]);
    }
  }
  if (pixels === null || !Number.isFinite(pixels)) {
    return { value: fallback, warning: `borderThickness must be a number 0-4 or "Npx"; using ${fallback}` };
  }
  const clamped = Math.max(0, Math.min(4, pixels));
  return { value: `${Number(clamped.toFixed(2))}px`, warning: clamped === pixels ? null : `borderThickness was clamped to ${clamped}px` };
}

function parseRadius(value, fallback) {
  if (value === undefined || value === null || value === '') return { value: fallback, warning: null };
  if (typeof value === 'number' && Number.isFinite(value)) {
    const clamped = Math.max(0, Math.min(40, value));
    return { value: `${Number(clamped.toFixed(2))}px`, warning: clamped === value ? null : `cornerRadius was clamped to ${clamped}px` };
  }
  if (typeof value === 'string') {
    const text = value.trim();
    if (/^0$/.test(text)) return { value: '0px', warning: null };
    const match = /^(\d+(?:\.\d+)?)(px|rem|em|%)$/.exec(text);
    if (match) {
      const amount = Number(match[1]);
      const unit = match[2];
      const limit = unit === 'px' ? 40 : (unit === '%' ? 100 : 2.5);
      const clamped = Math.max(0, Math.min(limit, amount));
      return { value: `${Number(clamped.toFixed(2))}${unit}`, warning: clamped === amount ? null : `cornerRadius was clamped to ${clamped}${unit}` };
    }
  }
  return { value: fallback, warning: `cornerRadius must be 0-40 (px) or a px/rem/em/% length; using ${fallback}` };
}

/**
 * Normalize user input into a plain, serializable theme. Invalid colors or
 * lengths fall back with a warning instead of breaking the theme.
 */
function describeTheme(input) {
  const raw = input && typeof input === 'object'
    ? (input.theme && typeof input.theme === 'object' ? input.theme : input)
    : {};
  const warnings = [];
  const pickColor = (key, fallback) => {
    const value = raw[key];
    if (value === undefined || value === null || value === '') return fallback;
    const color = parseHex(value);
    if (!color) {
      warnings.push(`${key} must be #RRGGBB; using ${fallback.hex}`);
      return fallback;
    }
    return color;
  };
  const pickOptionalColor = (key) => {
    const value = raw[key];
    if (value === undefined || value === null || value === '') return null;
    const color = parseHex(value);
    if (!color) warnings.push(`${key} must be #RRGGBB; ignoring it`);
    return color;
  };

  const foreground = pickColor('foreground', parseHex(DEFAULT_THEME.foreground));
  const background = pickColor('background', parseHex(DEFAULT_THEME.background));
  const accent = pickColor('accent', parseHex(DEFAULT_THEME.accent));
  const sidebar = pickOptionalColor('sidebarBackground') || mix(background, foreground, 0.025);
  const panel = pickOptionalColor('panelBackground') || mix(background, foreground, 0.05);
  const popover = pickOptionalColor('popoverBackground') || mix(background, foreground, 0.095);
  const userMessage = pickOptionalColor('userMessageBackground') || mix(background, foreground, 0.058);
  const border = pickOptionalColor('borderColor');
  const accentForeground = pickOptionalColor('accentForeground') || contrastText(accent);
  const selection = pickOptionalColor('selectionColor');

  const thickness = parseBorderThickness(raw.borderThickness, DEFAULT_THEME.borderThickness);
  if (thickness.warning) warnings.push(thickness.warning);
  const radius = parseRadius(raw.cornerRadius !== undefined ? raw.cornerRadius : raw.borderRadius, DEFAULT_THEME.cornerRadius);
  if (radius.warning) warnings.push(radius.warning);

  const requestedMode = typeof raw.mode === 'string' ? raw.mode.trim().toLowerCase() : 'auto';
  if (!['dark', 'light', 'auto'].includes(requestedMode)) {
    warnings.push('mode must be dark, light or auto; using auto');
  }
  const effectiveMode = (requestedMode === 'light' || requestedMode === 'dark')
    ? requestedMode
    : (luminance(background) < 0.42 ? 'dark' : 'light');

  const theme = {
    foreground: foreground.hex,
    background: background.hex,
    sidebarBackground: sidebar.hex,
    panelBackground: panel.hex,
    popoverBackground: popover.hex,
    userMessageBackground: userMessage.hex,
    accent: accent.hex,
    accentForeground: accentForeground.hex,
    borderColor: border ? border.hex : null,
    borderThickness: thickness.value,
    cornerRadius: radius.value,
    selectionColor: selection ? selection.hex : null,
    mode: ['dark', 'light', 'auto'].includes(requestedMode) ? requestedMode : 'auto',
    effectiveMode
  };
  return { theme, warnings };
}

function normalizeTheme(input) {
  return describeTheme(input).theme;
}

function themeSummary(input) {
  return normalizeTheme(input);
}

function buildScopes() {
  return [
    'html.cds-root:root',
    'html.cds-root:root .cds-root',
    'html.cds-root:root .cds-root[data-mode]',
    'html.cds-root:root .cds-root[data-mode="dark"]',
    'html.cds-root:root .cds-root[data-mode="light"]',
    'html.cds-root:root .cds-root[data-mode="system"]',
    'html.cds-root:root .cds-dark-scope'
  ].join(',\n');
}

function radiusBlock(radius) {
  return [
    `  --cds-radius: ${radius} !important;`,
    '  --cds-radius-composer: calc(var(--cds-radius) + 6px) !important;',
    '  --cds-message-bubble-radius: calc(var(--cds-radius) + 4px) !important;',
    '  --cds-checkbox-radius: calc(var(--cds-radius) * 0.28) !important;',
    '  --radius: var(--cds-radius) !important;',
    '  --radius-card: calc(var(--cds-radius) + 4px) !important;',
    '  --radius-composer: var(--cds-radius-composer) !important;',
    '  --radius-xs: calc(var(--cds-radius) * 0.25) !important;',
    '  --radius-sm: calc(var(--cds-radius) * 0.375) !important;',
    '  --radius-md: calc(var(--cds-radius) * 0.5) !important;',
    '  --radius-lg: calc(var(--cds-radius) * 0.75) !important;',
    '  --radius-xl: var(--cds-radius) !important;',
    '  --radius-2xl: calc(var(--cds-radius) + 4px) !important;',
    '  --radius-3xl: calc(var(--cds-radius) + 8px) !important;'
  ].join('\n');
}

/**
 * Build the CSS that overrides Claude Desktop's `--cds-*` design tokens.
 * The variable names were observed in Claude Desktop 19.56994.1's main window
 * stylesheet; unknown variables are harmless if a future build renames them.
 */
function buildThemeCss(input) {
  const theme = normalizeTheme(input);
  const foreground = parseHex(theme.foreground);
  const background = parseHex(theme.background);
  const accent = parseHex(theme.accent);
  const accentForeground = parseHex(theme.accentForeground);
  const sidebar = parseHex(theme.sidebarBackground);
  const panel = parseHex(theme.panelBackground);
  const popover = parseHex(theme.popoverBackground);
  const userMessage = parseHex(theme.userMessageBackground);
  const border = theme.borderColor ? parseHex(theme.borderColor) : null;
  const mode = theme.effectiveMode;

  const surface1 = mix(background, foreground, 0.035);
  const surface2 = mix(background, foreground, 0.058);
  const surface3 = mix(background, foreground, 0.082);
  const primaryFillHover = mix(foreground, background, 0.12);
  const secondaryFill = mix(background, foreground, 0.12);
  const secondaryFillHover = mix(background, foreground, 0.18);
  const accentHover = mode === 'dark' ? mix(accent, foreground, 0.14) : mix(accent, { r: 0, g: 0, b: 0 }, 0.14);
  const accentEmphasized = mix(accent, { r: 0, g: 0, b: 0 }, 0.18);
  const accentReadable = ensureContrast(accent, background, 4.5);
  const ramp = accentRamp(accent);
  const alpha = (value) => rgba(foreground, value);
  const selection = theme.selectionColor ? rgba(parseHex(theme.selectionColor), 1) : rgba(accent, 0.30);

  const borderVars = border
    ? [
        `  --cds-border: ${border.hex} !important;`,
        `  --cds-border-line: ${border.hex} !important;`,
        `  --cds-border-line-muted: ${mix(border, background, 0.35).hex} !important;`,
        `  --cds-border-strong: ${mix(border, foreground, 0.30).hex} !important;`,
        `  --cds-border-stronger: ${mix(border, foreground, 0.55).hex} !important;`,
        `  --cds-composer-ring: ${border.hex} !important;`
      ]
    : [
        `  --cds-border: ${alpha(0.16)} !important;`,
        `  --cds-border-line: ${alpha(0.12)} !important;`,
        `  --cds-border-line-muted: ${alpha(0.09)} !important;`,
        `  --cds-border-strong: ${alpha(0.24)} !important;`,
        `  --cds-border-stronger: ${alpha(0.36)} !important;`,
        `  --cds-composer-ring: ${alpha(0.12)} !important;`
      ];

  const accentVars = [
    `  --cds-clay: ${accent.hex} !important;`,
    `  --cds-clay-emphasized: ${accentEmphasized.hex} !important;`,
    `  --cds-fill-brand: ${accent.hex} !important;`,
    `  --cds-fill-brand-hover: ${accentHover.hex} !important;`,
    `  --cds-fill-brand-icon-only: ${accent.hex} !important;`,
    `  --cds-on-brand: ${accentForeground.hex} !important;`,
    `  --cds-on-accent: ${accentForeground.hex} !important;`,
    `  --cds-fill-accent: ${accent.hex} !important;`,
    `  --cds-fill-accent-hover: ${accentHover.hex} !important;`,
    `  --cds-text-accent: ${accentReadable.hex} !important;`,
    `  --cds-text-link-color: ${accentReadable.hex} !important;`,
    `  --cds-border-accent: ${accent.hex} !important;`,
    `  --cds-bg-accent: ${accent.hex} !important;`,
    `  --cds-bg-accent-layer: ${rgba(accent, 0.10)} !important;`,
    `  --cds-bg-accent-muted: ${rgba(accent, 0.16)} !important;`,
    `  --cds-bg-accent-halo: ${rgba(accent, 0.55)} !important;`,
    `  --cds-role-accent-fill: ${accent.hex} !important;`,
    `  --cds-role-accent-fill-hover: ${accentHover.hex} !important;`,
    `  --cds-role-accent-on: ${accentForeground.hex} !important;`,
    ...ROLE_STOPS.map((stop) => `  --cds-role-accent-${stop}: ${ramp[stop]} !important;`),
    ...ORANGE_STOPS.map((stop) => `  --cds-orange-${stop}: ${ramp[stop]} !important;`)
  ];

  return `/* Exo Switch Claude Desktop theme (generated). Theme variables target Claude Desktop's --cds-* tokens. */
:root {
  --claude-patch-bg: ${background.hex};
  --claude-patch-fg: ${foreground.hex};
  --claude-patch-bg-rgb: ${background.r} ${background.g} ${background.b};
  --claude-patch-fg-rgb: ${foreground.r} ${foreground.g} ${foreground.b};
  --claude-patch-radius: ${theme.cornerRadius};
  --claude-patch-accent: ${accent.hex};
  --exo-border-thickness: ${theme.borderThickness};
}
${buildScopes()} {
  color-scheme: ${mode} !important;
  --cds-page-bg: ${background.hex} !important;
  --cds-surface-0: ${background.hex} !important;
  --cds-surface-1: ${surface1.hex} !important;
  --cds-surface-2: ${surface2.hex} !important;
  --cds-surface-3: ${surface3.hex} !important;
  --cds-surface-panel: ${panel.hex} !important;
  --cds-surface-sidebar: ${sidebar.hex} !important;
  --cds-surface-popover: ${popover.hex} !important;
  --cds-bg-user-message: ${userMessage.hex} !important;
  --cds-fill-card: ${alpha(0.03)} !important;
  --cds-text-primary: ${foreground.hex} !important;
  --cds-text-secondary: ${alpha(0.82)} !important;
  --cds-text-muted: ${alpha(0.66)} !important;
  --cds-text-placeholder: ${alpha(0.48)} !important;
  --cds-text-disabled: ${alpha(0.34)} !important;
  --cds-text-button-disabled: ${alpha(0.34)} !important;
  --cds-text-button-icon-disabled: ${alpha(0.34)} !important;
  --cds-undimmed-text-primary: ${foreground.hex} !important;
  --cds-undimmed-text-secondary: ${alpha(0.82)} !important;
  --cds-wash-ink: ${foreground.hex} !important;
  --cds-alpha-0: ${alpha(0)} !important;
  --cds-alpha-1: ${alpha(0.05)} !important;
  --cds-alpha-2: ${alpha(0.1)} !important;
  --cds-alpha-3: ${alpha(0.2)} !important;
  --cds-alpha-4: ${alpha(0.35)} !important;
  --cds-alpha-5: ${alpha(0.5)} !important;
  --cds-alpha-6: ${alpha(0.6)} !important;
  --cds-alpha-7: ${alpha(0.7)} !important;
  --cds-alpha-8: ${alpha(0.85)} !important;
  --cds-alpha-9: ${alpha(0.95)} !important;
${borderVars.join('\n')}
  --cds-ring-hairline: ${theme.borderThickness} !important;
  --cds-ring-inner: ${theme.borderThickness} !important;
  --cds-ring-outer: ${theme.borderThickness} !important;
  --cds-ring-color: var(--cds-border) !important;
  --cds-fill-primary: ${foreground.hex} !important;
  --cds-fill-primary-hover: ${primaryFillHover.hex} !important;
  --cds-fill-primary-layer: ${alpha(0.1)} !important;
  --cds-fill-secondary: ${secondaryFill.hex} !important;
  --cds-fill-secondary-hover: ${secondaryFillHover.hex} !important;
  --cds-on-danger: ${background.hex} !important;
  --cds-on-success: ${background.hex} !important;
  --cds-on-pro: ${background.hex} !important;
${radiusBlock(theme.cornerRadius)}
${accentVars.join('\n')}
}
html.cds-root:root,
html.cds-root:root body,
html.cds-root:root #root,
html.cds-root:root .cds-root {
  background-color: var(--claude-patch-bg) !important;
  color: var(--claude-patch-fg) !important;
}
html.cds-root:root ::selection {
  background: ${selection} !important;
  color: ${foreground.hex} !important;
}
html.cds-root:root .border {
  border-width: var(--exo-border-thickness) !important;
}
html.cds-root:root .cds-choice-card {
  border-width: var(--exo-border-thickness) !important;
}
`;
}

module.exports = {
  DEFAULT_THEME,
  THEME_FIELDS,
  accentRamp,
  buildThemeCss,
  contrastRatio,
  contrastText,
  describeTheme,
  ensureContrast,
  luminance,
  mix,
  normalizeTheme,
  parseHex,
  rgba,
  themeSummary,
  toHex
};