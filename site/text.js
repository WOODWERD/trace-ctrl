// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Reads what people type: lengths, names and repos.

const MM_PER_UNIT = {
  mm: 1,
  cm: 10,
  in: 25.4,
  inch: 25.4,
  inches: 25.4,
  '"': 25.4,
  '”': 25.4,
  ft: 304.8,
  feet: 304.8,
  foot: 304.8,
  m: 1000,
};

/**
 * Reads a length as mm: "185", "185 mm", "18.5cm", "7.25 in", "7 1/4"". A bare number is mm.
 * Returns null if it can't be read or isn't above zero.
 */
export function readLength(text) {
  const pattern =
    /^\s*(\d+(?:[.,]\d+)?)?(?:\s*[- ]?\s*(\d+)\/(\d+))?\s*(mm|cm|m|in|inch|inches|ft|foot|feet|"|”)?\s*$/i;
  const match = pattern.exec(String(text ?? ''));
  if (!match) return null;
  const [, whole, top, bottom, unit = 'mm'] = match;
  if ((!whole && !top) || Number(bottom) === 0) return null;
  const number = parseFloat((whole || '0').replace(',', '.')) + (top ? top / bottom : 0);
  const mm = number * MM_PER_UNIT[unit.toLowerCase()];
  return mm > 0 ? mm : null;
}

/** A tool's name as a folder name: "Knipex 97 72 180" becomes "knipex-97-72-180". */
export function slug(name) {
  return String(name || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/** What's wrong with a repo name, or an empty string if it's fine. */
export function repoError(repo) {
  const isFine = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(String(repo).trim());
  return isFine ? '' : 'Enter the repo as owner/name, such as you/tool-record.';
}
