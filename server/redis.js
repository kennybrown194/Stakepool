// Redis is the only data store. Two transports:
//  - Upstash REST (UPSTASH_REDIS_REST_URL/TOKEN or Vercel's KV_REST_API_URL/TOKEN)
//  - any Redis over TCP/TLS (REDIS_URL), used locally and with Redis Cloud
import net from 'node:net';
import tls from 'node:tls';

function upstash(url, token) {
  const post = async (path, body) => {
    const res = await fetch(url.replace(/\/$/, '') + path, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok || data.error) throw new Error(`Redis: ${data.error || res.status}`);
    return data;
  };
  return {
    cmd: async (...args) => (await post('', args.map(String))).result,
    pipeline: async list => {
      if (!list.length) return [];
      return (await post('/pipeline', list.map(c => c.map(String)))).map(r => {
        if (r.error) throw new Error(`Redis: ${r.error}`);
        return r.result;
      });
    },
  };
}

// Minimal RESP client.
function tcp(redisUrl) {
  const u = new URL(redisUrl);
  let socket = null, buffer = Buffer.alloc(0);
  const waiting = [];

  function parse(at) {
    const end = buffer.indexOf('\r\n', at);
    if (end < 0) return null;
    const type = String.fromCharCode(buffer[at]), line = buffer.toString('utf8', at + 1, end);
    let next = end + 2;
    if (type === '+') return [line, next];
    if (type === '-') return [new Error(`Redis: ${line}`), next];
    if (type === ':') return [Number(line), next];
    const n = Number(line);
    if (n < 0) return [null, next];
    if (type === '$') {
      if (buffer.length < next + n + 2) return null;
      return [buffer.toString('utf8', next, next + n), next + n + 2];
    }
    const items = [];
    for (let i = 0; i < n; i++) {
      const item = parse(next);
      if (!item) return null;
      items.push(item[0]); next = item[1];
    }
    return [items, next];
  }

  function fail(from, err) {
    if (from !== socket) return;
    socket = null; buffer = Buffer.alloc(0);
    while (waiting.length) waiting.shift().reject(err);
  }

  const encode = args => `*${args.length}\r\n` + args.map(a => `$${Buffer.byteLength(String(a))}\r\n${a}\r\n`).join('');
  const send = args => new Promise((resolve, reject) => {
    waiting.push({ resolve, reject });
    socket.write(encode(args));
  });

  function connect() {
    if (socket) return;
    const options = { host: u.hostname, port: Number(u.port || 6379) };
    socket = u.protocol === 'rediss:' ? tls.connect({ ...options, servername: u.hostname }) : net.connect(options);
    const current = socket;
    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      let item;
      while (buffer.length && (item = parse(0))) {
        buffer = buffer.subarray(item[1]);
        const w = waiting.shift();
        if (item[0] instanceof Error) w.reject(item[0]); else w.resolve(item[0]);
      }
    });
    socket.on('error', err => fail(current, err));
    socket.on('close', () => fail(current, new Error('Redis connection closed')));
    if (u.password) send(['AUTH', decodeURIComponent(u.username || 'default'), decodeURIComponent(u.password)]).catch(() => {});
    if (u.pathname.length > 1) send(['SELECT', u.pathname.slice(1)]).catch(() => {});
  }

  return {
    cmd: async (...args) => { connect(); return send(args); },
    pipeline: async list => { if (!list.length) return []; connect(); return Promise.all(list.map(send)); },
    close: () => { socket?.destroy(); socket = null; },
  };
}

let client;
export function redis() {
  if (client) return client;
  const e = process.env;
  const url = e.UPSTASH_REDIS_REST_URL || e.KV_REST_API_URL;
  const token = e.UPSTASH_REDIS_REST_TOKEN || e.KV_REST_API_TOKEN;
  if (url && token) client = upstash(url, token);
  else if (e.REDIS_URL) client = tcp(e.REDIS_URL);
  else { const err = new Error('Redis is not configured'); err.status = 503; err.expose = true; throw err; }
  return client;
}

export const run = (...args) => redis().cmd(...args);
export const pipe = list => redis().pipeline(list);

// One atomic transaction: every guard must hold or nothing is written.
const COMMIT = `
local spec = cjson.decode(ARGV[1])
for i, g in ipairs(spec.guards) do
  if g[1] == 'eq' then
    if (redis.call('GET', g[2]) or '') ~= g[3] then return i end
  elseif g[1] == 'gte' then
    if tonumber(redis.call('GET', g[2]) or '0') < tonumber(g[3]) then return i end
  elseif g[1] == 'scard_lt' then
    if redis.call('SCARD', g[2]) >= tonumber(g[3]) then return i end
  elseif g[1] == 'hfield' then
    if redis.call('HGET', g[2], g[3]) ~= g[4] then return i end
  else
    return i
  end
end
for _, op in ipairs(spec.ops) do redis.call(unpack(op)) end
return 0`;

// guards: ['eq', key, expected], ['gte', key, min], ['scard_lt', key, max] or ['hfield', key, field, value]. ops: Redis commands, key first.
// Returns 0 on success, otherwise the 1-based number of the guard that failed.
export async function commit(guards, ops) {
  const keys = [...new Set([...guards.map(g => g[1]), ...ops.map(o => o[1])])];
  const spec = { guards: guards.map(g => g.map(String)), ops: ops.map(o => o.map(String)) };
  return run('EVAL', COMMIT, keys.length, ...keys, JSON.stringify(spec));
}
