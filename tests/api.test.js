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

test('registration, validation, sessions', async () => {
  alice = await player('alice'); bob = await player('bob'); admin = await player('boss');
  assert.equal(await coins(alice), 1000);
  const anon = agent();
  assert.equal((await anon('auth/register', { name: 'Alice', email: 'z@example.com', password: 'password123', adult: true })).http, 409);
  assert.equal((await anon('auth/register', { name: 'kid', email: 'k@example.com', password: 'password123' })).http, 400);
  assert.equal((await anon('matches/open')).http, 401);
  assert.equal((await anon('auth/login', { email: 'alice@example.com', password: 'wrongpass1' })).http, 401);
  assert.equal((await alice('admin/stats')).http, 403);
  assert.equal((await alice('matches', { game: 'chess', stake: 10 }, { origin: 'https://evil.example' })).http, 403);
});

test('only the setup token holder becomes admin, once', async () => {
  assert.equal((await alice('setup', { token: 'nope' })).http, 403);
  assert.equal((await admin('setup', { token: process.env.SETUP_TOKEN })).http, 200);
  assert.equal((await alice('setup', { token: process.env.SETUP_TOKEN })).http, 409);
});

test('escrow, cancel, and no overdraft', async () => {
  const m = await alice('matches', { game: 'chess', stake: 100 });
  assert.equal(await coins(alice), 900);
  assert.equal((await alice(`matches/${m.id}/join`, {})).http, 409);
  assert.equal((await bob(`matches/${m.id}/cancel`, {})).http, 403);
  await alice(`matches/${m.id}/cancel`, {});
  assert.equal((await alice(`matches/${m.id}/cancel`, {})).http, 409);
  assert.equal(await coins(alice), 1000);
  // Five simultaneous 500-coin challenges with 1000 coins: only two can be funded.
  const many = await Promise.all(Array.from({ length: 5 }, () => alice('matches', { game: 'chess', stake: 500 })));
  assert.equal(many.filter(r => r.http === 200).length, 2);
  assert.equal(await coins(alice), 0);
  for (const r of many) if (r.http === 200) await alice(`matches/${r.id}/cancel`, {});
  assert.equal(await coins(alice), 1000);
});

test('a full chess match pays the winner exactly once', async () => {
  const g = await duel(alice, bob, 'chess', 100);
  assert.equal((await g.second(`matches/${g.id}/move`, { from: 'e7', to: 'e5', version: g.match.version })).http, 409);
  assert.equal((await g.first(`matches/${g.id}/move`, { from: 'e2', to: 'e5', version: g.match.version })).http, 400);
  const end = await play(g.id, g.first, g.second, 'f2f3 e7e5 g2g4 d8h4');
  assert.equal(end.status, 'finished');
  assert.equal(end.result.winner, 1);
  assert.equal(await coins(g.second), 1100);
  assert.equal(await coins(g.first), 900);
  assert.equal((await g.first(`matches/${g.id}/resign`, {})).http, 409);
  assert.equal(await coins(g.second), 1100);

  // Loser disputes; a moderator voids; both stakes come back.
  assert.equal((await g.first(`matches/${g.id}/dispute`, { reason: 'My opponent used an engine' })).status, 'finished');
  assert.equal((await g.second(`matches/${g.id}/dispute`, { reason: 'Second dispute attempt' })).http, 409);
  const { disputes } = await admin('staff/disputes');
  assert.equal((await admin(`staff/disputes/${disputes[0].id}`, { decision: 'void', note: 'Engine use confirmed' })).http, 200);
  assert.equal(await coins(alice), 1000);
  assert.equal(await coins(bob), 1000);
  assert.equal((await admin(`staff/disputes/${disputes[0].id}`, { decision: 'void', note: 'again' })).http, 409);
});

test('draws refund, resign pays, concurrent moves apply once', async () => {
  const g = await duel(alice, bob, 'chess', 50);
  await g.first(`matches/${g.id}/draw`, {});
  assert.equal((await g.second(`matches/${g.id}/draw`, {})).result.winner, null);
  assert.equal(await coins(alice), 1000);
  const h = await duel(alice, bob, 'chess', 50);
  const moves = await Promise.all(['e4', 'd4', 'c4'].map((sq, i) =>
    h.first(`matches/${h.id}/move`, { from: ['e2', 'd2', 'c2'][i], to: sq, version: h.match.version })));
  assert.equal(moves.filter(r => r.status === 'active').length, 1);
  await h.second(`matches/${h.id}/resign`, {});
  assert.equal(await coins(h.first), 1050);
  await admin(`admin/users/${h.first.id}`, { action: 'coins', amount: -50 });
  await admin(`admin/users/${h.second.id}`, { action: 'coins', amount: 50 });
});

test('running out of time loses the match', async () => {
  const g = await duel(alice, bob, 'chess', 10);
  const m = JSON.parse(await client.cmd('GET', `match:${g.id}`));
  m.deadline = Date.now() - 1000;
  await client.cmd('SET', `match:${g.id}`, JSON.stringify(m));
  const seen = await g.second(`matches/${g.id}`);
  assert.equal(seen.result.winner, 1);
  assert.equal(seen.result.reason, 'time ran out');
});

test('snooker shots are simulated on the server', async () => {
  const g = await duel(alice, bob, 'snooker', 0);
  const r = await g.first(`matches/${g.id}/move`, { angle: 0, power: 90, version: g.match.version, scores: [999, 0] });
  assert.equal(r.shot.power, 90);
  assert.equal(r.frame.turn, 1);
  assert.ok(r.frame.scores[0] < 100);
  assert.equal((await g.first(`matches/${g.id}/move`, { angle: 0, power: 90, version: r.version })).http, 409);
  assert.deepEqual(await g.first(`matches/${g.id}?ver=${r.version}&deadline=${r.deadline}`), { http: 200, unchanged: true });
});

test('admin controls: settings, suspension, password reset, audit', async () => {
  assert.equal((await admin('admin/settings', { signupBonus: 500, minStake: 10, maxStake: 200, feePercent: 10, turnMinutes: 5, stakingEnabled: true, announcement: 'hi' })).http, 200);
  const g = await duel(alice, bob, 'chess', 100);
  const before = await coins(g.first);
  await g.second(`matches/${g.id}/resign`, {});
  assert.equal(await coins(g.first), before + 180);
  assert.equal((await admin('admin/stats')).fees, 20);
  await admin(`admin/users/${bob.id}`, { action: 'status', status: 'suspended' });
  assert.equal((await bob('matches/mine')).http, 401);
  await admin(`admin/users/${bob.id}`, { action: 'status', status: 'active' });
  const { code } = await admin(`admin/users/${bob.id}`, { action: 'reset' });
  const fresh = agent();
  assert.equal((await fresh('auth/reset', { email: 'bob@example.com', code, password: 'newpassword1' })).http, 200);
  assert.equal((await fresh('auth/reset', { email: 'bob@example.com', code, password: 'newpassword2' })).http, 400);
  assert.equal((await fresh('auth/login', { email: 'bob@example.com', password: 'newpassword1' })).http, 200);
  assert.ok((await admin('admin/audit')).entries.length > 3);
  assert.ok((await alice('leaderboard')).players.length);
});
