// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { base64ToBytes, bytesToBase64, repoClient, tracesFromTree } from '../site/github.js';

test('base64 there and back', () => {
  const bytes = Uint8Array.from({ length: 70000 }, (_, i) => i % 256);
  assert.deepEqual(base64ToBytes(bytesToBase64(bytes)), bytes);
});

test('the library reads only trace folders, in order', () => {
  const file = (path) => ({ path, type: 'blob', sha: path });
  const tree = [
    file('tools.json'),
    file('traces/b/trace.json'),
    file('traces/a/trace.json'),
    file('traces/no-record/photo.jpg'),
    { path: 'traces/a', type: 'tree' },
  ];
  assert.deepEqual(
    tracesFromTree(tree).map(({ id }) => id),
    ['a', 'b'],
  );
});

/** Stands in for GitHub. `requests` collects what was asked of it. */
function fakeGitHub({ isPrivate = true, isEmpty = false, clashes = 0 } = {}) {
  const requests = [];
  let hasCommits = !isEmpty;
  let clashesLeft = clashes;

  function answer(method, path) {
    if (path === '') {
      const about = { private: isPrivate, default_branch: 'main', permissions: { push: true }, full_name: 'me/record' };
      return [200, about];
    }
    if (path === '/git/ref/heads/main') return hasCommits ? [200, { object: { sha: 'last-commit' } }] : [409, {}];
    if (path.startsWith('/git/commits/')) return [200, { tree: { sha: 'last-tree' } }];
    if (path.startsWith('/contents/') && method === 'PUT') {
      hasCommits = true;
      return [201, {}];
    }
    if (path === '/git/blobs') return [201, { sha: 'new-blob' }];
    if (path === '/git/trees') return [201, { sha: 'new-tree' }];
    if (path === '/git/commits') return [201, { sha: 'new-commit' }];
    if (path === '/git/refs/heads/main') return clashesLeft-- > 0 ? [422, {}] : [200, {}];
    return [404, {}];
  }

  async function fetchFunction(url, { method, headers, body }) {
    const path = url.replace('https://api.github.com/repos/me/record', '');
    requests.push({ method, path, url, authorization: headers.Authorization, body: body && JSON.parse(body) });
    const [status, json] = answer(method, path);
    return { status, json: async () => json };
  }
  return { client: repoClient('me/record', 'secret', fetchFunction), requests };
}

const files = { 'trace.json': new Uint8Array([1]), 'photo.jpg': new Uint8Array([2]) };

test('a save is one commit on top of what is there', async () => {
  const { client, requests } = fakeGitHub();
  assert.deepEqual(await client.save('pliers', files, 'Add trace: Pliers'), {});
  const posted = (path) => requests.filter((request) => request.method === 'POST' && request.path === path);
  const [tree] = posted('/git/trees');
  assert.equal(tree.body.base_tree, 'last-tree');
  assert.deepEqual(
    tree.body.tree.map(({ path }) => path),
    ['traces/pliers/trace.json', 'traces/pliers/photo.jpg'],
  );
  assert.equal(posted('/git/commits').length, 1);
  assert.deepEqual(posted('/git/commits')[0].body.parents, ['last-commit']);
});

test('the token is sent only as a header', async () => {
  const { client, requests } = fakeGitHub();
  await client.save('pliers', files, 'Add trace: Pliers');
  for (const { url, body, authorization } of requests) {
    assert.equal(authorization, 'Bearer secret');
    assert.ok(!url.includes('secret') && !JSON.stringify(body ?? '').includes('secret'));
  }
});

test('nothing is ever written to a public repo', async () => {
  const { client, requests } = fakeGitHub({ isPrivate: false });
  const { error } = await client.save('pliers', files, 'Add trace: Pliers');
  assert.equal(error.kind, 'public');
  assert.ok(requests.every(({ method }) => method === 'GET'));
});

test('an empty repo works, and so does a clash with another device', async () => {
  for (const situation of [{ isEmpty: true }, { clashes: 1 }]) {
    const { client } = fakeGitHub(situation);
    assert.deepEqual(await client.save('pliers', files, 'Add trace: Pliers'), {}, JSON.stringify(situation));
  }
});

test('with no connection, a save says so rather than fail', async () => {
  const client = repoClient('me/record', 'secret', async () => {
    throw new TypeError('Failed to fetch');
  });
  const { error } = await client.save('pliers', files, 'Add trace: Pliers');
  assert.equal(error.kind, 'offline');
});
