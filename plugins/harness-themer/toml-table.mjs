// Minimal, format-preserving TOML table editor for the Exo Switch harness themer.
//
// Supports regular `[table]` headers (including nested `[a.b.c]` tables and
// quoted keys), scalar and dotted key assignments inside a table, trailing
// comments, CRLF/LF and missing trailing newlines. Inline `{ ... }` tables,
// arrays of tables (`[[...]]`) or dotted key definitions that would conflict
// with the requested table are refused instead of risking a corrupt config.

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function oddTripleQuotes(line) {
  const tripleDouble = (line.match(/"""/g) || []).length;
  const tripleSingle = (line.match(/'''/g) || []).length;
  return tripleDouble % 2 === 1 || tripleSingle % 2 === 1;
}

/** Split TOML text into lines while remembering its original line endings. */
export function splitTomlText(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const normalized = text.replace(/\r\n/g, '\n');
  const trailingNewline = normalized.endsWith('\n');
  const body = trailingNewline ? normalized.slice(0, -1) : normalized;
  return { eol, trailingNewline, lines: body === '' ? [] : body.split('\n') };
}

/** Reassemble lines produced by splitTomlText. */
export function joinTomlText(parts) {
  const text = parts.lines.join(parts.eol);
  return parts.trailingNewline || parts.lines.length ? `${text}${parts.eol}` : text;
}

/** Normalize a dotted table path (string or array) into its segments. */
export function normalizeTablePath(value) {
  if (Array.isArray(value)) return value.map((segment) => String(segment).trim()).filter(Boolean);
  return String(value ?? '')
    .split('.')
    .map((segment) => segment.trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1'))
    .filter(Boolean);
}

function parseDottedKey(raw) {
  const text = String(raw ?? '');
  const segments = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i])) i += 1;
    if (i >= text.length) return null;
    const quote = text[i];
    let segment = '';
    if (quote === '"' || quote === "'") {
      i += 1;
      let closed = false;
      while (i < text.length) {
        const ch = text[i];
        if (quote === '"' && ch === '\\' && i + 1 < text.length) {
          segment += text.slice(i, i + 2);
          i += 2;
          continue;
        }
        if (ch === quote) {
          i += 1;
          closed = true;
          break;
        }
        segment += ch;
        i += 1;
      }
      if (!closed) return null;
    } else {
      const start = i;
      while (i < text.length && /[A-Za-z0-9_-]/.test(text[i])) i += 1;
      if (i === start) return null;
      segment = text.slice(start, i);
    }
    segments.push(segment);
    while (i < text.length && /\s/.test(text[i])) i += 1;
    if (i >= text.length) break;
    if (text[i] !== '.') return null;
    i += 1;
  }
  return segments.length ? segments : null;
}

/** Parse a `[table]` or `[[array.table]]` header line. Returns null for non-headers. */
export function parseTableHeader(line) {
  const trimmed = String(line ?? '').trim();
  if (!trimmed.startsWith('[')) return null;
  let array = false;
  let inner;
  if (trimmed.startsWith('[[')) {
    const end = trimmed.indexOf(']]');
    if (end < 0) return null;
    inner = trimmed.slice(2, end);
    array = true;
  } else {
    const end = trimmed.indexOf(']');
    if (end < 0) return null;
    inner = trimmed.slice(1, end);
  }
  const path = parseDottedKey(inner);
  if (!path) return null;
  return { path, name: path.join('.'), array };
}

/** Parse a `key = value` line into its key path and raw value. Returns null on comments/blanks. */
function parseKeyValueLine(line) {
  const text = String(line ?? '');
  let i = 0;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  if (i >= text.length || text[i] === '#') return null;
  const start = i;
  let quote = null;
  let escape = false;
  let eq = -1;
  for (; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (escape) escape = false;
      else if (ch === '\\' && quote === '"') escape = true;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '=') {
      eq = i;
      break;
    } else if (ch === '#') {
      return null;
    }
  }
  if (eq < 0) return null;
  const keyPath = parseDottedKey(text.slice(start, eq).trim());
  if (!keyPath) return null;
  return { keyPath, rawKey: text.slice(start, eq).trim(), rawValue: text.slice(eq + 1).trim() };
}

/** Split a TOML value from a trailing `# comment`, respecting quoted strings. */
export function splitValueAndComment(rest) {
  const text = String(rest ?? '');
  let quote = null;
  let escape = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (escape) escape = false;
      else if (ch === '\\' && quote === '"') escape = true;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#') {
      return { value: text.slice(0, i).trim(), comment: text.slice(i) };
    }
  }
  return { value: text.trim(), comment: '' };
}

function isMultilineValue(value) {
  return value.startsWith('"""') || value.startsWith("'''") || /^\[(?!.*\]\s*$)/.test(value) || /^\{(?!.*\}\s*$)/.test(value);
}

/** Regex matching a specific (possibly dotted) key in either bare or quoted form. */
export function keyLineRegex(key) {
  const parts = String(key).split('.').map((segment) => {
    const escaped = escapeRegExp(segment);
    return `(?:${escaped}|"${escaped}"|'${escaped}')`;
  });
  return new RegExp(`^(\\s*)(?:${parts.join('\\s*\\.\\s*')})\\s*=\\s*(.*)$`);
}

function isPrefix(prefix, full) {
  if (prefix.length > full.length) return false;
  return prefix.every((segment, index) => full[index] === segment);
}

function isEqual(a, b) {
  return a.length === b.length && isPrefix(a, b);
}

function refuseUnsupportedShapes(lines, targetPath, entries) {
  const tableName = targetPath.join('.');
  let current = [];
  let inMultiline = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!inMultiline) {
      const header = parseTableHeader(line);
      if (header) {
        if (header.array && (isPrefix(targetPath, header.path) || isPrefix(header.path, targetPath))) {
          return `The config defines [${header.name}] as an array of tables, which cannot be edited safely for [${tableName}].`;
        }
        current = header.path;
      } else {
        const assign = parseKeyValueLine(line);
        if (assign) {
          const full = [...current, ...assign.keyPath];
          const startsInline = /^\{/.test(assign.rawValue);
          const touchesTarget = isEqual(full, targetPath) || isPrefix(targetPath, full) || isPrefix(full, targetPath);
          if (touchesTarget) {
            if (isEqual(full, targetPath) || (isPrefix(full, targetPath) && full.length <= targetPath.length)) {
              if (startsInline) {
                return `The config uses an inline table for ${full.join('.')}. Expand it into a [${full.join('.')}] table before using the themer.`;
              }
              return `The config assigns ${full.join('.')} directly instead of using a [${tableName}] table. Move it into a table before using the themer.`;
            }
            if (current.length < targetPath.length && isPrefix(targetPath, full)) {
              return `The config uses dotted keys (${assign.rawKey}) to define part of [${tableName}]. Move them into a [${tableName}] table before using the themer.`;
            }
          }
        }
      }
    }
    if (oddTripleQuotes(line)) inMultiline = !inMultiline;
  }
  return null;
}

/** Locate the line range of a regular `[table]` header: header index to the next header/EOF. */
export function findTableRange(lines, tablePath) {
  const target = normalizeTablePath(tablePath);
  const targetKey = target.join('.');
  let header = -1;
  let inMultiline = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!inMultiline) {
      const parsed = parseTableHeader(line);
      if (parsed) {
        if (header >= 0) return { header, end: i };
        if (!parsed.array && parsed.name === targetKey) header = i;
      }
    }
    if (oddTripleQuotes(line)) inMultiline = !inMultiline;
  }
  if (header >= 0) return { header, end: lines.length };
  return null;
}

/** True when the config has the table itself or any nested table below it. */
export function hasTable(text, tablePath) {
  const target = normalizeTablePath(tablePath);
  const parts = splitTomlText(String(text ?? ''));
  let inMultiline = false;
  for (const line of parts.lines) {
    if (!inMultiline) {
      const parsed = parseTableHeader(line);
      if (parsed && isPrefix(target, parsed.path)) return true;
    }
    if (oddTripleQuotes(line)) inMultiline = !inMultiline;
  }
  return false;
}

/**
 * Insert or replace keys inside a `[table]`, preserving unrelated text and
 * comments. Creates the table at the end of the document when it is missing.
 * Returns `{ ok: true, text, changes: { created, previous } }`.
 */
export function applyTableEntries(text, tablePath, entries) {
  const target = normalizeTablePath(tablePath);
  const tableName = target.join('.');
  const parts = splitTomlText(String(text ?? ''));
  const refused = refuseUnsupportedShapes(parts.lines, target, entries);
  if (refused) return { ok: false, error: refused };
  const range = findTableRange(parts.lines, target);
  const previous = {};
  if (!range) {
    const lines = parts.lines.slice();
    if (lines.length && lines[lines.length - 1].trim() !== '') lines.push('');
    lines.push(`[${tableName}]`);
    for (const [key, value] of entries) {
      lines.push(`${key} = ${value}`);
      previous[key] = null;
    }
    parts.lines = lines;
    return { ok: true, text: joinTomlText(parts), changes: { created: true, previous } };
  }
  const lines = parts.lines.slice();
  let insertAt = range.end;
  while (insertAt > range.header + 1 && lines[insertAt - 1].trim() === '') insertAt -= 1;
  const missing = [];
  for (const [key, value] of entries) {
    const regex = keyLineRegex(key);
    let foundIndex = -1;
    for (let i = range.header + 1; i < range.end; i += 1) {
      if (regex.test(lines[i])) {
        foundIndex = i;
        break;
      }
    }
    if (foundIndex >= 0) {
      const match = regex.exec(lines[foundIndex]);
      const indent = match[1];
      const { value: existingValue, comment } = splitValueAndComment(match[2]);
      if (isMultilineValue(existingValue)) {
        return { ok: false, error: `[${tableName}] ${key} uses a multi-line value; edit it manually before using the themer.` };
      }
      previous[key] = lines[foundIndex];
      lines[foundIndex] = `${indent}${key} = ${value}${comment ? ` ${comment}` : ''}`;
    } else {
      missing.push(`${key} = ${value}`);
      previous[key] = null;
    }
  }
  if (missing.length) lines.splice(insertAt, 0, ...missing);
  parts.lines = lines;
  return { ok: true, text: joinTomlText(parts), changes: { created: false, previous } };
}

/** Undo an applyTableEntries change (`previous[key]` is a raw line or null). */
export function restoreTableEntries(text, tablePath, changes) {
  if (!changes || !changes.previous) return { ok: true, text: String(text ?? ''), restored: 0 };
  const target = normalizeTablePath(tablePath);
  const tableName = target.join('.');
  const parts = splitTomlText(String(text ?? ''));
  const lines = parts.lines.slice();
  let range = findTableRange(lines, target);
  if (!range) {
    const restores = Object.values(changes.previous).filter((raw) => typeof raw === 'string');
    if (!restores.length) return { ok: true, text: String(text ?? ''), restored: 0 };
    if (lines.length && lines[lines.length - 1].trim() !== '') lines.push('');
    lines.push(`[${tableName}]`, ...restores);
    parts.lines = lines;
    return { ok: true, text: joinTomlText(parts), restored: restores.length };
  }
  let restored = 0;
  for (const [key, previousLine] of Object.entries(changes.previous)) {
    range = findTableRange(lines, target);
    if (!range) break;
    const regex = keyLineRegex(key);
    let found = -1;
    for (let i = range.header + 1; i < range.end; i += 1) {
      if (regex.test(lines[i])) {
        found = i;
        break;
      }
    }
    if (previousLine === null || previousLine === undefined) {
      if (found >= 0) {
        lines.splice(found, 1);
        restored += 1;
      }
    } else if (found >= 0) {
      lines[found] = previousLine;
      restored += 1;
    } else {
      const end = findTableRange(lines, target)?.end ?? lines.length;
      lines.splice(end, 0, previousLine);
      restored += 1;
    }
  }
  if (changes.created) {
    const nextRange = findTableRange(lines, target);
    if (nextRange) {
      const hasContent = lines.slice(nextRange.header + 1, nextRange.end).some((line) => {
        const trimmed = line.trim();
        return trimmed !== '' && !trimmed.startsWith('#');
      });
      if (!hasContent) {
        let start = nextRange.header;
        if (start > 0 && lines[start - 1].trim() === '') start -= 1;
        lines.splice(start, nextRange.end - start);
        while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
      }
    }
  }
  parts.lines = lines;
  return { ok: true, text: joinTomlText(parts), restored };
}

/** Read a raw value from a table key for status reporting. */
export function readTableValue(text, tablePath, key) {
  const target = normalizeTablePath(tablePath);
  const parts = splitTomlText(String(text ?? ''));
  const range = findTableRange(parts.lines, target);
  if (!range) return null;
  const regex = keyLineRegex(key);
  for (let i = range.header + 1; i < range.end; i += 1) {
    const match = regex.exec(parts.lines[i]);
    if (match) return splitValueAndComment(match[2]).value;
  }
  return null;
}

