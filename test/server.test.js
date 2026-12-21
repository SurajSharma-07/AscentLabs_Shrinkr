const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createApp } = require('../server');
const { validateUrl, validateCustomCode } = require('../lib/validation');

function startTempServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrinkr-test-'));
  const dataFile = path.join(dir, 'links.json');
  const { app } = createApp({ dataFile });

  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        dataFile,
        close: () =>
          new Promise((done) => {
            server.close(() => {
              fs.rmSync(dir, { recursive: true, force: true });
              done();
            });
          })
      });
    });
  });
}

test('validateUrl accepts valid http/https links and rejects bad input', () => {
  assert.equal(validateUrl('https://github.com/torvalds/linux').ok, true);
  assert.equal(validateUrl('  http://example.com/path?a=1#top  ').ok, true);

  assert.equal(validateUrl('').ok, false);
  assert.equal(validateUrl('not a url').ok, false);
  assert.equal(validateUrl('github.com').ok, false);
  assert.equal(validateUrl('ftp://example.com/file').ok, false);
  assert.equal(validateUrl('javascript:alert(1)').ok, false);
  assert.equal(validateUrl('http://missingdot').ok, false);
  assert.equal(validateUrl('http://127.0.0.1:3000/abc', 'http://127.0.0.1:3000').ok, false);
});

test('validateCustomCode enforces format and reserved slugs', () => {
  assert.equal(validateCustomCode('').ok, true);
  assert.equal(validateCustomCode('my-link_1').ok, true);

  assert.equal(validateCustomCode('ab').ok, false);
  assert.equal(validateCustomCode('has space').ok, false);
  assert.equal(validateCustomCode('-leading').ok, false);
  assert.equal(validateCustomCode('api').ok, false);
  assert.equal(validateCustomCode('health').ok, false);
});

test('POST /api/links creates unique codes, redirects with 302, counts clicks, and persists', async () => {
  const srv = await startTempServer();
  try {
    // Reject invalid URL
    const badRes = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'javascript:alert(1)' })
    });
    assert.equal(badRes.status, 400);

    // Create auto-generated short link
    const createRes = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP' })
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.clicks, 0);
    assert.equal(created.isCustom, false);
    assert.ok(created.code.length >= 6);
    assert.equal(created.shortUrl, `${srv.baseUrl}/${created.code}`);

    // Create custom alias
    const customRes = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://nodejs.org/en', customCode: 'node-home' })
    });
    assert.equal(customRes.status, 201);
    const custom = await customRes.json();
    assert.equal(custom.code, 'node-home');
    assert.equal(custom.isCustom, true);

    // Reject duplicate custom alias (case-insensitive)
    const dupRes = await fetch(`${srv.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com', customCode: 'Node-Home' })
    });
    assert.equal(dupRes.status, 409);

    // Hit redirect twice without following
    const r1 = await fetch(`${srv.baseUrl}/node-home`, { redirect: 'manual' });
    assert.equal(r1.status, 302);
    assert.equal(r1.headers.get('location'), 'https://nodejs.org/en');
    assert.equal(r1.headers.get('cache-control'), 'no-store');

    const r2 = await fetch(`${srv.baseUrl}/node-home`, { redirect: 'manual' });
    assert.equal(r2.status, 302);

    // Verify click count & sort by clicks
    const listRes = await fetch(`${srv.baseUrl}/api/links?sort=clicks`);
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.links.length, 2);
    assert.equal(listData.links[0].code, 'node-home');
    assert.equal(listData.links[0].clicks, 2);
    assert.equal(listData.stats.totalClicks, 2);

    // Verify search filter
    const searchRes = await fetch(`${srv.baseUrl}/api/links?q=mozilla`);
    const searchData = await searchRes.json();
    assert.equal(searchData.links.length, 1);
    assert.equal(searchData.links[0].code, created.code);

    // Verify persistence on disk
    const onDisk = JSON.parse(fs.readFileSync(srv.dataFile, 'utf8'));
    assert.equal(onDisk.length, 2);
    assert.equal(onDisk.find((l) => l.code === 'node-home').clicks, 2);

    // Unknown code returns 404
    const missRes = await fetch(`${srv.baseUrl}/does-not-exist`, {
      headers: { Accept: 'application/json' }
    });
    assert.equal(missRes.status, 404);

    // Delete link
    const delRes = await fetch(`${srv.baseUrl}/api/links/${created.code}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);

    const afterDel = await fetch(`${srv.baseUrl}/api/links/${created.code}`);
    assert.equal(afterDel.status, 404);
  } finally {
    await srv.close();
  }
});
