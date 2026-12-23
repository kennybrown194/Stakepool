// Regression tests for bugs found in review.
// End-to-end API tests against a real Redis (REDIS_URL, database is flushed!).
// TRANSPORT=rest runs the same tests through the Upstash REST client via a local shim.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const REDIS = process.env.TEST_REDIS_URL || 'redis://127.0.0.1:6399/1';
process.env.SETUP_TOKEN = 'test-setup-token-123456';
for (const k of ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_URL', 'KV_REST_API_TOKEN']) delete process.env[k];

let base, server, shim, client;

before(async () => {
  process.env.REDIS_URL = REDIS;
  const redisModule = await import('../server/redis.js');
  if (process.env.TRANSPORT === 'rest') {
    const tcpClient = redisModule.redis(); // build the TCP client first; the shim forwards to it
    shim = http.createServer(async (req, res) => {
      let raw = '';
      for await (const c of req) raw += c;
      const body = JSON.parse(raw);
      const one = c => tcpClient.cmd(...c).then(result => ({ result }), e => ({ error: e.message }));
      res.end(JSON.stringify(req.url === '/pipeline' ? await Promise.all(body.map(one)) : await one(body)));
    });
    await new Promise(r => shim.listen(0, r));
    await tcpClient.cmd('FLUSHDB');
    // A second copy of the module picks the REST transport.
    process.env.UPSTASH_REDIS_REST_URL = `http://127.0.0.1:${shim.address().port}`;
    process.env.UPSTASH_REDIS_REST_TOKEN = 'x';
    const rest = await import('../server/redis.js?rest');
    Object.assign(tcpClient, { cmd: tcpClient.cmd });
    client = tcpClient;
    assert.equal(await rest.run('PING'), 'PONG');
    assert.deepEqual(await rest.pipe([['SET', 'a', 1], ['GET', 'a']]), ['OK', '1']);
    assert.equal(await rest.commit([['eq', 'a', '2']], [['SET', 'a', 3]]), 1);
    await rest.run('FLUSHDB');
  } else {
    client = redisModule.redis();
    await client.cmd('FLUSHDB');
  }
  ({ server } = await import('../dev-server.js'));
  await new Promise(r => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); shim?.close(); client.close(); });

let ipCounter = 0;
function agent() {
  let cookie = '';
  const ip = `10.0.0.${++ipCounter}`;
  return async (path, body, headers = {}) => {
    const res = await fetch(`${base}/api/${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'x-real-ip': ip, cookie, ...headers } });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { http: res.status, ...(await res.json()) };
  };
}
async function player(name) {
  const a = agent();
  const r = await a('auth/register', { name, email: `${name}@example.com`, password: 'password123', adult: true });
  assert.equal(r.http, 200, r.error);
  a.id = r.user.id;
  return a;
}
const coins = async a => (await a('me')).balance;
async function duel(x, y, game, stake) {
  const m = await x('matches', { game, stake });
  assert.equal(m.http, 200, m.error);
  const joined = await y(`matches/${m.id}/join`, {});
  assert.equal(joined.players.length, 2, joined.error);
  const first = joined.players[0].id === x.id ? x : y;
  return { id: m.id, first, second: first === x ? y : x, match: joined };
}
async function play(id, first, second, moves) {
  let last;
  for (const [i, mv] of moves.split(' ').entries()) {
    const who = i % 2 ? second : first;
    const { version } = await who(`matches/${id}`);
    last = await who(`matches/${id}/move`, { from: mv.slice(0, 2), to: mv.slice(2), version });
    assert.equal(last.http, 200, last.error);
  }
  return last;
}

let alice, bob, admin;

const settings = { signupBonus: 1000, minStake: 10, maxStake: 500, feePercent: 0, turnMinutes: 5, stakingEnabled: true, announcement: '' };

test('setup', async () => {
  alice = await player('alice'); bob = await player('bob'); admin = await player('boss');
  await admin('setup', { token: process.env.SETUP_TOKEN });
});

test('the five-match limit holds under simultaneous requests', async () => {
  // Called in-process so all twelve overlap, as they can on a real network.
  const { createMatch } = await import('../server/matches.js');
  const ctx = { user: { id: alice.id, name: 'alice' } };
  const many = await Promise.allSettled(Array.from({ length: 12 }, () => createMatch({ game: 'chess', stake: 0 }, ctx)));
  const made = many.filter(r => r.status === 'fulfilled');
  for (const r of made) await alice(`matches/${r.value.id}/cancel`, {});
  assert.equal(made.length, 5);
});

test('an opaque Origin header is refused, not a crash', async () => {
  assert.equal((await alice('matches', { game: 'chess', stake: 0 }, { origin: 'null' })).http, 403);
});

test('a suspended player\'s challenge cannot be joined', async () => {
  const m = await bob('matches', { game: 'chess', stake: 50 });
  await admin(`admin/users/${bob.id}`, { action: 'status', status: 'suspended' });
  const joined = await alice(`matches/${m.id}/join`, {});
  await admin(`admin/users/${bob.id}`, { action: 'status', status: 'active' });
  await admin(`admin/matches/${m.id}/cancel`, {});
  assert.equal(joined.http, 409);
  // Suspension signs the player out; sign in again for the later tests.
  assert.equal((await bob('auth/login', { email: 'bob@example.com', password: 'password123' })).http, 200);
});

test('an old unfinished match stays visible to its owner and in the lobby', async () => {
  const old = await alice('matches', { game: 'chess', stake: 10 });
  await client.cmd('ZADD', `mine:${alice.id}`, 1, old.id);
  await client.cmd('ZADD', 'matches:open', 1, old.id);
  for (let i = 0; i < 31; i++) await client.cmd('ZADD', `mine:${alice.id}`, Date.now() + i, `gone${i}`);
  await bob('matches/open');
  const mine = await alice('matches/mine');
  assert.ok(mine.matches.some(m => m.id === old.id), 'missing from my matches');
  assert.ok(await client.cmd('ZSCORE', 'matches:open', old.id), 'dropped from lobby');
  await alice(`matches/${old.id}/cancel`, {});
});

test('shared mobile-network addresses can still register', async () => {
  for (let i = 0; i < 12; i++) {
    const r = await agent()('auth/register', { name: `nat${i}`, email: `nat${i}@example.com`, password: 'password123', adult: true },
      { 'x-real-ip': '102.0.0.1' });
    assert.equal(r.http, 200, r.error);
  }
});

test('a bare king cannot win on time', async () => {
  const g = await duel(alice, bob, 'chess', 10);
  // Positions are planted directly: reaching a lone king by moves would take a long game.
  const { onTime } = await import('../server/matches.js');
  const { fromFEN } = await import('../public/js/shared/chess.js');
  const pos = fromFEN('4k3/8/8/8/8/8/PPPP4/4K3 w - - 0 1');
  assert.equal(onTime(pos, 1), null);
  assert.equal(onTime(pos, 0), 0);
  await g.first(`matches/${g.id}/resign`, {});
});

test('coins are conserved through hundreds of random concurrent actions', async () => {
  await admin('admin/settings', { ...settings, feePercent: 7 });
  const people = [alice, bob];
  for (let i = 0; i < 4; i++) people.push(await player(`rnd${i}`));
  const pick = list => list[Math.floor(Math.random() * list.length)];
  const ids = [];
  for (let round = 0; round < 60; round++) {
    // Keep the per-user rate limit from throttling the simulation.
    for (const u of people) await client.cmd('DEL', `rl:act:${u.id}`);
    await Promise.all(Array.from({ length: 10 }, async () => {
      const who = pick(people), id = pick(ids), action = pick(['new', 'join', 'join', 'cancel', 'resign', 'resign', 'draw', 'dispute', 'move']);
      if (action === 'new' || !id) {
        const r = await who('matches', { game: pick(['chess', 'snooker']), stake: pick([0, 10, 99, 333]) });
        if (r.http === 200) ids.push(r.id);
        assert.ok([200, 409, 429].includes(r.http), `${r.http} ${r.error}`);
        return;
      }
      const body = action === 'dispute' ? { reason: 'random dispute text' }
        : action === 'move' ? { from: 'e2', to: 'e4', angle: Math.random() * 6 - 3, power: 80, version: (await who(`matches/${id}`)).version } : {};
      const r = await who(`matches/${id}/${action}`, body);
      assert.ok(r.http < 500, `${action}: ${r.http} ${r.error}`);
    }));
    if (round % 8 === 7) {
      const { disputes } = await admin('staff/disputes');
      await Promise.all(disputes.filter(d => d.status === 'open').flatMap(d =>
        ['void', 'uphold'].map(decision => admin(`staff/disputes/${d.id}`, { decision, note: 'random check' }))));
    }
  }
  // Everything ever issued = balances + stakes still held + fees kept.
  const users = await client.cmd('ZRANGE', 'users', 0, -1);
  let balances = 0, ledger = 0;
  for (const u of users) {
    balances += Number(await client.cmd('GET', `bal:${u}`));
    for (const e of await client.cmd('LRANGE', `ledger:${u}`, 0, -1)) {
      const entry = JSON.parse(e);
      if (entry.reason === 'Welcome coins' || entry.reason === 'Admin adjustment') ledger += entry.amount;
    }
  }
  let held = 0, finished = 0;
  for (const id of await client.cmd('ZRANGE', 'matches:all', 0, -1)) {
    const m = JSON.parse(await client.cmd('GET', `match:${id}`));
    if (m.status === 'open') held += m.stake;
    if (m.status === 'active') held += m.stake * 2;
    if (m.status === 'finished') finished++;
  }
  const fees = Number(await client.cmd('GET', 'stats:fees') || 0);
  assert.ok(finished > 5, `only ${finished} finished`);
  assert.equal(balances + held + fees, ledger);
});
