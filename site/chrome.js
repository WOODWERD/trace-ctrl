// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Shared by the app and the guide: the theme switch, the All tools menu and offline support.

const THEME = 'tracectrl.theme';
const themeButtons = document.querySelectorAll('[data-theme-set]');

function savedTheme() {
  try {
    return localStorage.getItem(THEME);
  } catch {
    return null;
  }
}

/** light, dark, or anything else to follow the device. */
function setTheme(wanted) {
  const theme = wanted === 'light' || wanted === 'dark' ? wanted : 'auto';
  if (theme === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME, theme);
  } catch {
    // it just won't be remembered
  }
  for (const button of themeButtons) button.setAttribute('aria-pressed', String(button.dataset.themeSet === theme));
}

for (const button of themeButtons) button.addEventListener('click', () => setTheme(button.dataset.themeSet));
setTheme(savedTheme());

// The menu opens and closes without a script. This closes it on a click elsewhere or on Escape.
const menu = document.getElementById('toolkit');
document.addEventListener('click', (event) => {
  if (menu.open && !menu.contains(event.target)) menu.open = false;
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !menu.open) return;
  menu.open = false;
  menu.querySelector('summary').focus();
});

if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
