// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// The connection to your repo, kept in this browser only. Grid Ctrl shares it, so its name and shape have to stay.

const CONNECTION = 'tracectrl.conn'; // { repo, token }

/** Where Grid Ctrl looks for a tool that isn't in the repo yet. */
const GRID_CTRL_INBOX = 'gridctrl.inbox';

/** The same for Tool Profiles, the public library. It reads a tool once, then deletes it. */
const TOOL_PROFILES_INBOX = 'toolprofiles.inbox';

// Storage can be switched off or full. The page works without it, so these say so rather than throw.
function write(key, text) {
  try {
    localStorage.setItem(key, text);
    return true;
  } catch {
    return false;
  }
}

export function getConnection() {
  try {
    return JSON.parse(localStorage.getItem(CONNECTION));
  } catch {
    return null;
  }
}

export const setConnection = (connection) => write(CONNECTION, JSON.stringify(connection));

export function forgetConnection() {
  try {
    localStorage.removeItem(CONNECTION);
  } catch {
    // nothing was stored
  }
}

/** Calls back with the connection, or null, when another tab on this site changes it. */
export function onConnectionChange(callback) {
  addEventListener('storage', ({ key }) => {
    if (key === CONNECTION || key === null) callback(getConnection()); // null is everything cleared at once
  });
}

/** Hands a trace to Grid Ctrl, which is on the same site. Returns false if it couldn't. */
export const sendToGridCtrl = (recordText) => write(GRID_CTRL_INBOX, recordText);

/** Hands a trace to Tool Profiles in the same way. Nothing is public until it's sent from there. */
export const sendToToolProfiles = (recordText) => write(TOOL_PROFILES_INBOX, recordText);
