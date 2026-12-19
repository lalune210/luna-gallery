/**
 * Luna Vault — Companion Backblaze B2 S3 Proxy Worker
 * Zero dependencies, pure Web Crypto AWS SigV4 signing.
 *
 * Required Secrets (set via `wrangler secret put`):
 *   - B2_KEY_ID
 *   - B2_APP_KEY
 *   - VAULT_ACCESS_TOKEN
 *
 * Required Vars (in wrangler.toml):
 *   - B2_ENDPOINT  (e.g. https://s3.us-west-004.backblazeb2.com)
 *   - B2_REGION    (e.g. us-west-004)
 *   - B2_BUCKET    (e.g. my-luna-vault-private)
 *   - ALLOWED_ORIGINS (optional comma-separated list, defaults to https://lalune210.github.io)
 */

const TEN_GB_BYTES = 10 * 1024 * 1024 * 1024;
const enc = new TextEncoder();

function toHex(buf) {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(data) {
  const bytes = typeof data === 'string' ? enc.encode(data) : data;
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return toHex(hash);
}

async function hmacSha256(keyBytes, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return new Uint8Array(sig);
}

function encodeRfc3986(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function encodePath(path) {
  return path
    .split('/')
    .map((seg) => encodeRfc3986(seg))
    .join('/');
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  if (aBytes.length !== bBytes.length) return false;
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

export async function signS3Request({
  method,
  endpoint,
  region,
  bucket,
  key = '',
  query = {},
  body = null,
  accessKeyId,
  secretAccessKey,
  contentType = null,
  now = new Date(),
}) {
  const baseUrl = new URL(endpoint);
  const host = baseUrl.host;
  const canonicalUri = key ? `/${encodeRfc3986(bucket)}/${encodePath(key)}` : `/${encodeRfc3986(bucket)}`;

  const queryEntries = Object.entries(query)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(String(v))])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const canonicalQuery = queryEntries.map(([k, v]) => `${k}=${v}`).join('&');

  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const payloadHash = body ? await sha256Hex(body) : await sha256Hex('');

  const headersToSign = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (contentType) {
    headersToSign['content-type'] = contentType;
  }

  const sortedHeaderKeys = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${headersToSign[k].trim()}\n`).join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = await hmacSha256(enc.encode('AWS4' + secretAccessKey), dateStamp);
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, 's3');
  const kSigning = await hmacSha256(kService, 'aws4_request');
  const signature = toHex(await hmacSha256(kSigning, stringToSign));

  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const reqHeaders = new Headers();
  reqHeaders.set('Authorization', authorization);
  reqHeaders.set('x-amz-date', amzDate);
  reqHeaders.set('x-amz-content-sha256', payloadHash);
  if (contentType) reqHeaders.set('Content-Type', contentType);

  const finalUrl = `${baseUrl.origin}${canonicalUri}${canonicalQuery ? '?' + canonicalQuery : ''}`;
  return { url: finalUrl, headers: reqHeaders };
}

function resolveAllowedOrigin(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin) return null;
  const configured = (env.ALLOWED_ORIGINS || 'https://lalune210.github.io')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (configured.includes(origin)) return origin;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return null;
}

function corsHeaders(allowedOrigin) {
  const h = new Headers();
  if (allowedOrigin) {
    h.set('Access-Control-Allow-Origin', allowedOrigin);
    h.set('Vary', 'Origin');
  }
  h.set('Access-Control-Allow-Methods', 'GET, PUT, DELETE, OPTIONS');
  h.set('Access-Control-Allow-Headers', 'Content-Type, X-Vault-Token');
  h.set('Access-Control-Max-Age', '86400');
  return h;
}

function jsonResponse(data, status, allowedOrigin) {
  const h = corsHeaders(allowedOrigin);
  h.set('Content-Type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify(data), { status, headers: h });
}

function isValidObjectKey(key) {
  if (!key || key.length > 256) return false;
  if (key.includes('..') || key.startsWith('/') || key.endsWith('/')) return false;
  return /^[a-zA-Z0-9._\/-]+$/.test(key);
}

function parseListObjectsXml(xmlText) {
  const objects = [];
  const contentBlocks = xmlText.match(/<Contents>[\s\S]*?<\/Contents>/g) || [];
  for (const block of contentBlocks) {
    const keyMatch = block.match(/<Key>([^<]+)<\/Key>/);
    const sizeMatch = block.match(/<Size>(\d+)<\/Size>/);
    if (keyMatch && sizeMatch) {
      objects.push({ key: keyMatch[1], size: Number(sizeMatch[1]) });
    }
  }
  const truncatedMatch = xmlText.match(/<IsTruncated>(true|false)<\/IsTruncated>/i);
  const nextTokenMatch = xmlText.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/);
  return {
    objects,
    isTruncated: truncatedMatch ? truncatedMatch[1].toLowerCase() === 'true' : false,
    nextToken: nextTokenMatch ? nextTokenMatch[1] : null,
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const allowedOrigin = resolveAllowedOrigin(request, env);

    // Block disallowed cross-origin browser requests
    if (origin && !allowedOrigin) {
      return new Response(JSON.stringify({ error: 'Origin not allowed' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(allowedOrigin) });
    }

    // Check Vault Access Token
    const expectedToken = env.VAULT_ACCESS_TOKEN || '';
    const providedToken = request.headers.get('X-Vault-Token') || '';
    if (!expectedToken || !timingSafeEqual(providedToken, expectedToken)) {
      return jsonResponse({ error: 'Unauthorized: invalid X-Vault-Token' }, 401, allowedOrigin);
    }

    const url = new URL(request.url);
    const path = url.pathname;

    // 1. GET /health
    if (request.method === 'GET' && path === '/health') {
      return jsonResponse(
        {
          ok: true,
          service: 'luna-vault-b2-worker',
          bucket: env.B2_BUCKET || '',
          region: env.B2_REGION || '',
        },
        200,
        allowedOrigin
      );
    }

    // 2. GET /quota
    if (request.method === 'GET' && path === '/quota') {
      const includeList = url.searchParams.get('list') === '1';
      let usedBytes = 0;
      const allObjects = [];
      let continuationToken = null;

      for (let page = 0; page < 50; page++) {
        const query = { 'list-type': '2', 'max-keys': '1000' };
        if (continuationToken) query['continuation-token'] = continuationToken;

        const signed = await signS3Request({
          method: 'GET',
          endpoint: env.B2_ENDPOINT,
          region: env.B2_REGION,
          bucket: env.B2_BUCKET,
          query,
          accessKeyId: env.B2_KEY_ID,
          secretAccessKey: env.B2_APP_KEY,
        });

        const s3Res = await fetch(signed.url, { method: 'GET', headers: signed.headers });
        if (!s3Res.ok) {
          return jsonResponse({ error: `B2 list error: HTTP ${s3Res.status}` }, 502, allowedOrigin);
        }
        const xml = await s3Res.text();
        const parsed = parseListObjectsXml(xml);
        for (const obj of parsed.objects) {
          usedBytes += obj.size;
          if (includeList) allObjects.push(obj);
        }
        if (!parsed.isTruncated || !parsed.nextToken) break;
        continuationToken = parsed.nextToken;
      }

      const payload = {
        usedBytes,
        limitBytes: TEN_GB_BYTES,
        objectCount: includeList ? allObjects.length : undefined,
        ...(includeList ? { objects: allObjects } : {}),
      };
      return jsonResponse(payload, 200, allowedOrigin);
    }

    // 3. /objects/:key
    if (path.startsWith('/objects/')) {
      const rawKey = path.slice('/objects/'.length);
      let key = '';
      try {
        key = decodeURIComponent(rawKey);
      } catch {
        return jsonResponse({ error: 'Invalid object key encoding' }, 400, allowedOrigin);
      }

      if (!isValidObjectKey(key)) {
        return jsonResponse({ error: 'Invalid object key' }, 400, allowedOrigin);
      }

      if (request.method === 'GET') {
        const signed = await signS3Request({
          method: 'GET',
          endpoint: env.B2_ENDPOINT,
          region: env.B2_REGION,
          bucket: env.B2_BUCKET,
          key,
          accessKeyId: env.B2_KEY_ID,
          secretAccessKey: env.B2_APP_KEY,
        });
        const s3Res = await fetch(signed.url, { method: 'GET', headers: signed.headers });
        const respHeaders = corsHeaders(allowedOrigin);
        if (s3Res.status === 404) {
          return new Response('Not Found', { status: 404, headers: respHeaders });
        }
        if (!s3Res.ok) {
          return jsonResponse({ error: `B2 GET error: HTTP ${s3Res.status}` }, 502, allowedOrigin);
        }
        respHeaders.set('Content-Type', 'application/octet-stream');
        respHeaders.set('Cache-Control', key.startsWith('obj/') ? 'private, max-age=86400' : 'no-store');
        return new Response(s3Res.body, { status: 200, headers: respHeaders });
      }

      if (request.method === 'PUT') {
        const bodyBytes = new Uint8Array(await request.arrayBuffer());
        const signed = await signS3Request({
          method: 'PUT',
          endpoint: env.B2_ENDPOINT,
          region: env.B2_REGION,
          bucket: env.B2_BUCKET,
          key,
          body: bodyBytes,
          contentType: 'application/octet-stream',
          accessKeyId: env.B2_KEY_ID,
          secretAccessKey: env.B2_APP_KEY,
        });
        const s3Res = await fetch(signed.url, {
          method: 'PUT',
          headers: signed.headers,
          body: bodyBytes,
        });
        if (!s3Res.ok) {
          return jsonResponse({ error: `B2 PUT error: HTTP ${s3Res.status}` }, 502, allowedOrigin);
        }
        return jsonResponse({ ok: true, key, size: bodyBytes.byteLength }, 200, allowedOrigin);
      }

      if (request.method === 'DELETE') {
        const signed = await signS3Request({
          method: 'DELETE',
          endpoint: env.B2_ENDPOINT,
          region: env.B2_REGION,
          bucket: env.B2_BUCKET,
          key,
          accessKeyId: env.B2_KEY_ID,
          secretAccessKey: env.B2_APP_KEY,
        });
        const s3Res = await fetch(signed.url, { method: 'DELETE', headers: signed.headers });
        if (!s3Res.ok && s3Res.status !== 404) {
          return jsonResponse({ error: `B2 DELETE error: HTTP ${s3Res.status}` }, 502, allowedOrigin);
        }
        return jsonResponse({ ok: true, deleted: key }, 200, allowedOrigin);
      }
    }

    return jsonResponse({ error: 'Not Found' }, 404, allowedOrigin);
  },
};
