import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import worker from '../src/index.js';

// Start a local mock S3 server that verifies AWS SigV4 headers and stores objects in memory
const store = new Map();
let lastAuthHeader = '';

const mockServer = http.createServer((req, res) => {
  lastAuthHeader = req.headers['authorization'] || '';
  const amzDate = req.headers['x-amz-date'] || '';
  const contentSha = req.headers['x-amz-content-sha256'] || '';

  // Verify SigV4 headers are present and formatted properly
  if (!lastAuthHeader.startsWith('AWS4-HMAC-SHA256 Credential=') || !amzDate || !contentSha) {
    res.writeHead(403);
    res.end('Missing SigV4 headers');
    return;
  }

  const url = new URL(req.url, 'http://127.0.0.1');
  const parts = url.pathname.split('/').filter(Boolean);
  const bucket = parts[0];
  const key = parts.slice(1).map(decodeURIComponent).join('/');

  if (bucket !== 'test-bucket') {
    res.writeHead(404);
    res.end('NoSuchBucket');
    return;
  }

  // ListObjectsV2
  if (req.method === 'GET' && !key && url.searchParams.get('list-type') === '2') {
    const items = Array.from(store.entries())
      .map(([k, buf]) => `<Contents><Key>${k}</Key><Size>${buf.length}</Size></Contents>`)
      .join('');
    const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><IsTruncated>false</IsTruncated>${items}</ListBucketResult>`;
    res.writeHead(200, { 'Content-Type': 'application/xml' });
    res.end(xml);
    return;
  }

  if (req.method === 'PUT') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      store.set(key, Buffer.concat(chunks));
      res.writeHead(200);
      res.end();
    });
    return;
  }

  if (req.method === 'GET') {
    const buf = store.get(key);
    if (!buf) {
      res.writeHead(404);
      res.end('NoSuchKey');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
    res.end(buf);
    return;
  }

  if (req.method === 'DELETE') {
    store.delete(key);
    res.writeHead(204);
    res.end();
    return;
  }

  res.writeHead(405);
  res.end();
});

let env;

test.before(async () => {
  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const { port } = mockServer.address();
  env = {
    B2_ENDPOINT: `http://127.0.0.1:${port}`,
    B2_REGION: 'us-west-004',
    B2_BUCKET: 'test-bucket',
    B2_KEY_ID: '004testkeyid',
    B2_APP_KEY: 'K004supersecretappkey',
    VAULT_ACCESS_TOKEN: 'secret-vault-token-123',
    ALLOWED_ORIGINS: 'https://lalune210.github.io',
  };
});

test.after(async () => {
  await new Promise((resolve) => mockServer.close(resolve));
});

test('CORS preflight allows GitHub Pages and localhost, blocks unknown origin', async () => {
  const okRes = await worker.fetch(
    new Request('https://worker.local/health', {
      method: 'OPTIONS',
      headers: { Origin: 'https://lalune210.github.io' },
    }),
    env
  );
  assert.equal(okRes.status, 204);
  assert.equal(okRes.headers.get('Access-Control-Allow-Origin'), 'https://lalune210.github.io');

  const localRes = await worker.fetch(
    new Request('https://worker.local/health', {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:5173' },
    }),
    env
  );
  assert.equal(localRes.status, 204);
  assert.equal(localRes.headers.get('Access-Control-Allow-Origin'), 'http://localhost:5173');

  const evilRes = await worker.fetch(
    new Request('https://worker.local/health', {
      method: 'GET',
      headers: { Origin: 'https://evil.example.com', 'X-Vault-Token': 'secret-vault-token-123' },
    }),
    env
  );
  assert.equal(evilRes.status, 403);
});

test('Auth rejects missing or invalid X-Vault-Token', async () => {
  const r1 = await worker.fetch(new Request('https://worker.local/health'), env);
  assert.equal(r1.status, 401);

  const r2 = await worker.fetch(
    new Request('https://worker.local/health', { headers: { 'X-Vault-Token': 'wrong-token' } }),
    env
  );
  assert.equal(r2.status, 401);
});

test('GET /health succeeds with valid token', async () => {
  const res = await worker.fetch(
    new Request('https://worker.local/health', {
      headers: { Origin: 'https://lalune210.github.io', 'X-Vault-Token': env.VAULT_ACCESS_TOKEN },
    }),
    env
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.bucket, 'test-bucket');
});

test('PUT / GET / quota / DELETE object roundtrip with AWS SigV4', async () => {
  const payload = new Uint8Array([0x4c, 0x56, 0x30, 0x31, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

  // PUT
  const putRes = await worker.fetch(
    new Request('https://worker.local/objects/obj/sample-1.enc', {
      method: 'PUT',
      headers: { 'X-Vault-Token': env.VAULT_ACCESS_TOKEN },
      body: payload,
    }),
    env
  );
  assert.equal(putRes.status, 200);
  assert.match(lastAuthHeader, /^AWS4-HMAC-SHA256 Credential=004testkeyid\/\d{8}\/us-west-004\/s3\/aws4_request/);

  // GET
  const getRes = await worker.fetch(
    new Request('https://worker.local/objects/obj/sample-1.enc', {
      method: 'GET',
      headers: { 'X-Vault-Token': env.VAULT_ACCESS_TOKEN },
    }),
    env
  );
  assert.equal(getRes.status, 200);
  const gotBytes = new Uint8Array(await getRes.arrayBuffer());
  assert.deepEqual(gotBytes, payload);

  // QUOTA
  const quotaRes = await worker.fetch(
    new Request('https://worker.local/quota?list=1', {
      method: 'GET',
      headers: { 'X-Vault-Token': env.VAULT_ACCESS_TOKEN },
    }),
    env
  );
  assert.equal(quotaRes.status, 200);
  const quota = await quotaRes.json();
  assert.equal(quota.usedBytes, payload.byteLength);
  assert.equal(quota.objectCount, 1);
  assert.equal(quota.objects[0].key, 'obj/sample-1.enc');

  // DELETE
  const delRes = await worker.fetch(
    new Request('https://worker.local/objects/obj/sample-1.enc', {
      method: 'DELETE',
      headers: { 'X-Vault-Token': env.VAULT_ACCESS_TOKEN },
    }),
    env
  );
  assert.equal(delRes.status, 200);

  // Verify 404 after delete
  const afterDel = await worker.fetch(
    new Request('https://worker.local/objects/obj/sample-1.enc', {
      method: 'GET',
      headers: { 'X-Vault-Token': env.VAULT_ACCESS_TOKEN },
    }),
    env
  );
  assert.equal(afterDel.status, 404);
});

test('Rejects path traversal keys', async () => {
  const res = await worker.fetch(
    new Request('https://worker.local/objects/..%2Fsecret.txt', {
      method: 'GET',
      headers: { 'X-Vault-Token': env.VAULT_ACCESS_TOKEN },
    }),
    env
  );
  assert.equal(res.status, 400);
});
