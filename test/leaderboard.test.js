'use strict';
// Local test: calls the real handler with an in-memory store (no network, no secrets).
const assert = require('assert');
const core = require('../api/_core');

function memStore() {
  let board = core.emptyBoard();
  let version = 0;
  return {
    async read() { return { board: JSON.parse(JSON.stringify(board)), etag: 'v' + version }; },
    async write(b, etag) { if (etag !== 'v' + version) return false; board = JSON.parse(JSON.stringify(b)); version++; return true; },
  };
}

function call(handler, method, body, headers, ip) {
  return new Promise((resolve) => {
    const req = { method, body, headers: Object.assign({ 'x-forwarded-for': ip || '1.2.3.4' }, headers) };
    const res = {
      statusCode: 200, headers: {},
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      end(s) { resolve({ status: this.statusCode, json: JSON.parse(s), headers: this.headers }); },
    };
    handler(req, res);
  });
}

(async () => {
  let t = 1000000;
  const store = memStore();
  const handler = core.createHandler(store, { now: () => (t += 20000), adminToken: () => 'secret' }); // 20s apart → no rate limit
  let ip = 0;
  const post = (name, score, ipOverride) => call(handler, 'POST', { name, score }, {}, ipOverride || ('10.0.0.' + (++ip)));

  // empty board
  let r = await call(handler, 'GET');
  assert.strictEqual(r.status, 200); assert.deepStrictEqual(r.json.entries, []);
  assert.strictEqual(r.headers['cache-control'], 'no-store');

  // valid saves, sorting, ties by earliest
  assert.strictEqual((await post('דנה', 300)).status, 200);
  assert.strictEqual((await post('Noam', 500)).status, 200);
  r = await post('Tal 7', 300);
  assert.strictEqual(r.json.rank, 3); // ties go to the earlier entry (דנה)
  r = await call(handler, 'GET');
  assert.deepStrictEqual(r.json.entries.map((e) => e.name), ['Noam', 'דנה', 'Tal 7']);

  // same name keeps best score only (case-insensitive)
  r = await post('noam', 100); assert.strictEqual(r.json.saved, false); assert.strictEqual(r.json.rank, 1);
  r = await post('NOAM', 900); assert.strictEqual(r.json.saved, true); assert.strictEqual(r.json.entries[0].score, 900);

  // name validation
  for (const bad of ['', '   ', 'a'.repeat(17), '<script>alert(1)</script>', 'Dan<b>', 'שם!', 'a_b', '😀', 'x\u0000y', 123, null, {}]) {
    r = await post(bad, 10); assert.strictEqual(r.status, 400, 'should reject ' + JSON.stringify(bad));
  }
  // whitespace trimmed / collapsed
  r = await post('   Dana   Cohen  ', 50); assert.strictEqual(r.status, 200); assert.strictEqual(r.json.name, 'Dana Cohen');
  r = await post('a'.repeat(16), 5); assert.strictEqual(r.status, 200);

  // profanity (English + Hebrew, obfuscated forms)
  for (const bad of ['fuck', 'FUCK you', 'f u c k', 'fuuuuck', 'sh1t', 'Bitch', 'ass', 'p0rn', 'כוס', 'הזין', 'בן זונה', 'מניאק', 'אידיוט', 'שרמוטה', 'חרא']) {
    r = await post(bad, 10); assert.strictEqual(r.status, 400, 'should block ' + bad); assert.strictEqual(r.json.error, 'bad_word');
  }
  // no false positives on normal names
  for (const ok of ['Classic', 'Cassie', 'Dickens', 'Hellen', 'Assaf', 'Shay', 'עמית', 'כוכב', 'כוסברה', 'זינה', 'אסף', 'Lior 123', 'יעל']) {
    r = await post(ok, 10); assert.strictEqual(r.status, 200, 'should allow ' + ok + ' got ' + JSON.stringify(r.json));
  }

  // score validation: integer, 0..MAX
  for (const bad of [-1, 2501, 1.5, NaN, Infinity, '100', null, undefined, 1e9]) {
    r = await call(handler, 'POST', { name: 'Okname', score: bad }, {}, '9.9.9.' + (++ip)); assert.strictEqual(r.status, 400, 'should reject score ' + bad);
  }
  assert.strictEqual((await post('MaxScore', 2500)).status, 200);
  assert.strictEqual((await post('ZeroScore', 0)).status, 200);

  // bad body / methods
  r = await call(handler, 'POST', undefined); assert.strictEqual(r.status, 400);
  r = await call(handler, 'POST', 'not json'); assert.strictEqual(r.status, 400);
  r = await call(handler, 'POST', '{"name":"JsonString","score":7}', {}, '8.8.8.8'); assert.strictEqual(r.status, 200);
  r = await call(handler, 'PUT', {}); assert.strictEqual(r.status, 405);

  // top 20 cap, stored cap 100
  for (let i = 0; i < 120; i++) { await post('P' + i, i + 1); }
  r = await call(handler, 'GET'); assert.strictEqual(r.json.entries.length, 20);
  assert.ok(r.json.entries.every((e, i, a) => i === 0 || a[i - 1].score >= e.score));
  assert.ok(Object.keys(r.json.entries[0]).sort().join() === 'name,score'); // no ip/ts leak
  const stored = (await store.read()).board; assert.ok(stored.entries.length <= 100);

  // rate limit (separate handler with real clock steps of 1s)
  const h2 = core.createHandler(memStore(), { now: () => 5000000 });
  r = await call(h2, 'POST', { name: 'Fast', score: 10 }, {}, '5.5.5.5'); assert.strictEqual(r.status, 200);
  r = await call(h2, 'POST', { name: 'Fast2', score: 10 }, {}, '5.5.5.5'); assert.strictEqual(r.status, 429);
  r = await call(h2, 'POST', { name: 'Other', score: 10 }, {}, '6.6.6.6'); assert.strictEqual(r.status, 200);

  // DELETE moderation: hidden without token, works with token
  r = await call(handler, 'DELETE', { all: true }); assert.strictEqual(r.status, 404);
  r = await call(handler, 'DELETE', { all: true }, { 'x-admin-token': 'wrong' }); assert.strictEqual(r.status, 404);
  const h3 = core.createHandler(memStore(), { adminToken: () => undefined });
  r = await call(h3, 'DELETE', { all: true }, { 'x-admin-token': 'undefined' }); assert.strictEqual(r.status, 404);
  r = await call(handler, 'DELETE', { name: 'noam' }, { 'x-admin-token': 'secret' }); assert.strictEqual(r.status, 200); assert.strictEqual(r.json.removed, 1);
  r = await call(handler, 'DELETE', { all: true }, { 'x-admin-token': 'secret' }); assert.strictEqual(r.status, 200);
  r = await call(handler, 'GET'); assert.deepStrictEqual(r.json.entries, []);

  // concurrent writers: optimistic concurrency retries, nobody is lost
  const cs = memStore(); const ch = core.createHandler(cs, { now: () => Date.now() });
  await Promise.all(Array.from({ length: 8 }, (_, i) => call(ch, 'POST', { name: 'C' + i, score: i + 1 }, {}, '7.7.7.' + i)));
  r = await call(ch, 'GET'); assert.strictEqual(r.json.entries.length, 8);

  console.log('ALL TESTS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
