// Checks the Refresh cooldown rule in functions/api/refresh.js:  node engine/check-refresh.mjs
import assert from 'node:assert/strict';
import { decide, COOLDOWN_MS } from '../functions/api/refresh.js';
const now = Date.parse('2026-12-05T08:20:00Z');
const run = (status, minsAgo) => ({ status, created_at: new Date(now - minsAgo * 60000).toISOString() });
assert.deepEqual(decide(null, now), { ok: true });                                   // never run
assert.equal(decide(run('in_progress', 1), now).code, 409);                          // running now
assert.equal(decide(run('queued', 0), now).code, 409);
const c = decide(run('completed', 4), now); assert.equal(c.code, 429); assert.equal(c.retryInSeconds, 360); // 6 min left
assert.deepEqual(decide(run('completed', 10), now), { ok: true });                   // exactly 10 min: allowed
assert.deepEqual(decide(run('completed', 600), now), { ok: true });
assert.equal(COOLDOWN_MS, 600000);
console.log('refresh cooldown: all checks pass');
