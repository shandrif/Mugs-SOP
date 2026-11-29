// Run: node tests/mapping-sync.test.mjs   (no dependencies)
// Exercises PUT /api/mapping/sync in worker/index.js with an in-memory R2 stand-in.
import assert from 'node:assert';
import worker from '../worker/index.js';

// Workers runtime extra that Node does not have.
if (!crypto.subtle.timingSafeEqual) {
  crypto.subtle.timingSafeEqual = (a, b) => {
    const x = new Uint8Array(a), y = new Uint8Array(b);
    if (x.length !== y.length) return false;
    let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
    return d === 0;
  };
}

const TOKEN = 'test-sync-token-0123456789abcdef';
function makeEnv(saved) {
  const store = new Map();
  if (saved) store.set('mapping/current.json', JSON.stringify(saved));
  return {
    MAPPING_SYNC_TOKEN: TOKEN,
    store,
    FILES: {
      async get(k) { const v = store.get(k); return v == null ? null : { json: async () => JSON.parse(v), body: v }; },
      async put(k, v) { store.set(k, v); },
      async delete(k) { store.delete(k); }
    }
  };
}
const sync = (env, body) => worker.fetch(new Request('https://x.test/api/mapping/sync', {
  method: 'PUT', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + TOKEN },
  body: typeof body === 'string' ? body : JSON.stringify(body)
}), env);

const prev = { branches: { B1: { am: 'A' } }, manual: { B7: { am: 'M', source: 'manual' } }, overrides: { B1: { am: 'X' } } };
const quiet = console.error; console.error = () => {};
try {
  // Missing / bad `branches` with hand-added branches already saved: 400, nothing written.
  for (const body of [{}, { branches: null }, { branches: 'x' }, { branches: [] }, { branches: {} }, null, []]) {
    const env = makeEnv(prev);
    const res = await sync(env, body);
    assert.strictEqual(res.status, 400, 'body ' + JSON.stringify(body));
    assert.match((await res.json()).error, /branches is required/);
    assert.deepStrictEqual(JSON.parse(env.store.get('mapping/current.json')), prev, 'mapping must be unchanged');
  }
} finally { console.error = quiet; }

// Valid sync: keeps manual branches the file does not cover and keeps exceptions.
{
  const env = makeEnv(prev);
  const res = await sync(env, { branches: { B1: { am: 'A' }, B2: { am: 'B' } }, count: 2 });
  assert.strictEqual(res.status, 200);
  const r = await res.json();
  assert.strictEqual(r.keptManual, 1);
  assert.strictEqual(r.keptExceptions, 1);
  const saved = JSON.parse(env.store.get('mapping/current.json'));
  assert.deepStrictEqual(Object.keys(saved.branches), ['B1', 'B2']);
  assert.deepStrictEqual(Object.keys(saved.manual), ['B7']);
}
// A manual branch the file now covers is dropped from manual.
{
  const env = makeEnv(prev);
  const res = await sync(env, { branches: { B7: { am: 'Z' } }, count: 1 });
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await res.json()).keptManual, 0);
}
// First sync with nothing saved yet.
{
  const env = makeEnv(null);
  assert.strictEqual((await sync(env, { branches: { B1: { am: 'A' } } })).status, 200);
}
// Wrong key is still rejected.
{
  const env = makeEnv(prev);
  const res = await worker.fetch(new Request('https://x.test/api/mapping/sync', { method: 'PUT', headers: { authorization: 'Bearer wrong' }, body: '{}' }), env);
  assert.strictEqual(res.status, 401);
}
console.log('All mapping sync tests passed.');
