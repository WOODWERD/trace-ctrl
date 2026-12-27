// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// The person's own private repo. Talks only to api.github.com, and only about that repo.
// The token goes in a header, never in an address, a file or a log.

const API = 'https://api.github.com';

/** What went wrong, in plain words, and what to do about it. */
export function explain(status, repo, attempted = 'use') {
  switch (status) {
    case 0:
      return {
        kind: 'offline',
        text: "GitHub can't be reached. Your trace is still here. Save again when the connection is back.",
      };
    case 401:
      return {
        kind: 'auth',
        text: `GitHub refused the token. It may have expired. Make a new one for ${repo} with Contents read and write, and connect again. Your trace is still here.`,
      };
    case 403:
      return {
        kind: 'rights',
        text: `The token can't ${attempted} ${repo}. Give it Contents read and write for this repo. Your trace is still here.`,
      };
    case 404:
      return {
        kind: 'missing',
        text: `There is no repo ${repo} that this token can see. Check the name, and that the token covers this repo.`,
      };
    case 'public':
      return {
        kind: 'public',
        text: `${repo} is public, so anyone could see your tools. On GitHub, open the repo's Settings, then General, and under Danger Zone change its visibility to private. Then save again.`,
      };
    default:
      return { kind: 'other', text: `GitHub answered ${status}. Your trace is still here. Try again in a minute.` };
  }
}

export function bytesToBase64(bytes) {
  const chunkSize = 0x8000; // a call can only take so many arguments
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToBytes(base64) {
  const binary = atob(String(base64).replace(/\s/g, ''));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

/** Finds the saved tools in a list of a repo's files. Returns [{ id, files: { name: sha } }], by id. */
export function tracesFromTree(tree) {
  const traces = new Map();
  for (const { path, type, sha } of tree) {
    const match = /^traces\/([a-z0-9-]+)\/([^/]+)$/.exec(path);
    if (!match || type !== 'blob') continue;
    const [, id, name] = match;
    if (!traces.has(id)) traces.set(id, { id, files: {} });
    traces.get(id).files[name] = sha;
  }
  return [...traces.values()].filter(({ files }) => files['trace.json']).sort((a, b) => a.id.localeCompare(b.id));
}

/** Everything here returns { error } if it didn't work, with `error` from explain(). Nothing throws. */
export function repoClient(repo, token, fetchFunction = (...args) => fetch(...args)) {
  async function request(path, { method = 'GET', body } = {}) {
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (body) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetchFunction(`${API}/repos/${repo}${path}`, {
        method,
        headers,
        body: body && JSON.stringify(body),
        cache: 'no-store',
      });
    } catch {
      return { status: 0, json: null };
    }
    const json = await response.json().catch(() => null); // some answers have no body
    return { status: response.status, json };
  }
  const fail = ({ status }, attempted) => ({ error: explain(status, repo, attempted) });

  /** The tip of the default branch. `commit` is null in an empty repo. Refuses a public one, before every save. */
  async function head() {
    const about = await request('');
    if (about.status !== 200) return fail(about);
    if (!about.json.private) return { error: explain('public', repo) };
    const branch = about.json.default_branch || 'main';
    const ref = await request(`/git/ref/heads/${branch}`);
    if (ref.status === 404 || ref.status === 409) return { branch, commit: null, tree: null };
    if (ref.status !== 200) return fail(ref, 'read');
    const { sha } = ref.json.object;
    const commit = await request(`/git/commits/${sha}`);
    if (commit.status !== 200) return fail(commit, 'read');
    return { branch, commit: sha, tree: commit.json.tree.sha };
  }

  /** An empty repo has no branch to build on, so the contents API makes the first commit, with one file. */
  async function commitFirstFile({ path, bytes }, message) {
    const body = { message, content: bytesToBase64(bytes) };
    const made = await request(`/contents/${path}`, { method: 'PUT', body });
    return made.status === 200 || made.status === 201 ? {} : fail(made, 'write to');
  }

  /** One commit holding all the files: [{ path, bytes }]. */
  async function commit(files, message, triesLeft = 3) {
    const tip = await head();
    if (tip.error) return tip;
    if (!tip.commit) {
      const [first, ...rest] = files;
      const { error } = await commitFirstFile(first, message);
      if (error) return { error };
      return rest.length ? commit(rest, message, triesLeft) : {};
    }

    const entries = [];
    for (const { path, bytes } of files) {
      const body = { content: bytesToBase64(bytes), encoding: 'base64' };
      const blob = await request('/git/blobs', { method: 'POST', body });
      if (blob.status !== 201) return fail(blob, 'write to');
      entries.push({ path, mode: '100644', type: 'blob', sha: blob.json.sha });
    }
    const tree = await request('/git/trees', { method: 'POST', body: { base_tree: tip.tree, tree: entries } });
    if (tree.status !== 201) return fail(tree, 'write to');
    const made = await request('/git/commits', {
      method: 'POST',
      body: { message, tree: tree.json.sha, parents: [tip.commit] },
    });
    if (made.status !== 201) return fail(made, 'write to');
    const moved = await request(`/git/refs/heads/${tip.branch}`, { method: 'PATCH', body: { sha: made.json.sha } });
    if (moved.status === 200) return {};
    // Someone else committed meanwhile, so build on theirs
    if (moved.status === 422 && triesLeft > 1) return commit(files, message, triesLeft - 1);
    return fail(moved, 'write to');
  }

  return {
    /** Does the repo exist, is it private, and can this token write to it? */
    async check() {
      const about = await request('');
      if (about.status !== 200) return fail(about);
      const { private: isPrivate, permissions, full_name: name } = about.json;
      return { isPrivate: Boolean(isPrivate), canWrite: Boolean(permissions?.push), name: name || repo };
    },

    /** Every file in the repo, in one call. */
    async tree() {
      const tip = await head();
      if (tip.error) return tip;
      if (!tip.commit) return { tree: [] };
      const list = await request(`/git/trees/${tip.tree}?recursive=1`);
      return list.status === 200 ? { tree: list.json.tree } : fail(list, 'read');
    },

    async json(path) {
      const file = await request(`/contents/${path}`);
      if (file.status !== 200) return fail(file, 'read');
      try {
        return { json: JSON.parse(new TextDecoder().decode(base64ToBytes(file.json.content))) };
      } catch {
        return { error: { kind: 'unreadable', text: `${path} couldn't be read.` } };
      }
    },

    /** One tool, one folder, one commit. The same name again replaces its files, and GitHub keeps the old ones. */
    save(id, files, message) {
      const inFolder = Object.entries(files).map(([name, bytes]) => ({ path: `traces/${id}/${name}`, bytes }));
      return commit(inFolder, message);
    },
  };
}
