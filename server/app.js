import { run } from './redis.js';
import { HttpError, fail } from './util.js';
import { getSettings } from './store.js';
import * as auth from './auth.js';
import * as matches from './matches.js';
import * as staff from './staff.js';

// [method, pattern, required role (null = public), handler]
const routes = [
  ['GET', 'health', null, async () => ({ ok: (await run('PING')) === 'PONG' })],
  ['GET', 'settings', null, () => getSettings()],
  ['GET', 'leaderboard', null, () => auth.leaderboard()],
  ['GET', 'me', null, ({ ctx }) => auth.me(ctx)],
  ['POST', 'auth/register', null, ({ body, ctx }) => auth.register(body, ctx)],
  ['POST', 'auth/login', null, ({ body, ctx }) => auth.login(body, ctx)],
  ['POST', 'auth/logout', null, ({ ctx }) => auth.logout(ctx)],
  ['POST', 'auth/reset', null, ({ body, ctx }) => auth.resetPassword(body, ctx)],
  ['POST', 'auth/password', 'player', ({ body, ctx }) => auth.changePassword(body, ctx)],
  ['POST', 'setup', 'player', ({ body, ctx }) => auth.claimAdmin(body, ctx)],
  ['GET', 'matches/open', 'player', () => matches.openMatches()],
  ['GET', 'matches/mine', 'player', ({ ctx }) => matches.myMatches(ctx)],
  ['POST', 'matches', 'player', ({ body, ctx }) => matches.createMatch(body, ctx)],
  ['GET', 'matches/:id', 'player', ({ params, ctx, query }) => matches.getMatch(params.id, ctx, query)],
  ['POST', 'matches/:id/join', 'player', ({ params, ctx }) => matches.joinMatch(params.id, ctx)],
  ['POST', 'matches/:id/cancel', 'player', ({ params, ctx }) => matches.cancelMatch(params.id, ctx)],
  ['POST', 'matches/:id/move', 'player', ({ params, body, ctx }) => matches.makeMove(params.id, body, ctx)],
  ['POST', 'matches/:id/resign', 'player', ({ params, ctx }) => matches.resignMatch(params.id, ctx)],
  ['POST', 'matches/:id/draw', 'player', ({ params, ctx }) => matches.drawMatch(params.id, ctx)],
  ['POST', 'matches/:id/dispute', 'player', ({ params, body, ctx }) => staff.openDispute(params.id, body, ctx)],
  ['GET', 'staff/disputes', 'moderator', () => staff.listDisputes()],
  ['POST', 'staff/disputes/:id', 'moderator', ({ params, body, ctx }) => staff.decideDispute(params.id, body, ctx)],
  ['GET', 'admin/stats', 'admin', () => staff.stats()],
  ['GET', 'admin/users', 'admin', ({ query }) => staff.listUsers(query)],
  ['POST', 'admin/users/:id', 'admin', ({ params, body, ctx }) => staff.updateUser(params.id, body, ctx)],
  ['POST', 'admin/matches/:id/cancel', 'admin', ({ params, ctx }) => staff.adminCancel(params.id, ctx)],
  ['GET', 'admin/audit', 'admin', () => staff.auditLog()],
  ['POST', 'admin/settings', 'admin', ({ body, ctx }) => staff.saveSettings(body, ctx)],
];

const RANK = { player: 1, moderator: 2, admin: 3 };
const COOKIE = 'so_session';

function match(pattern, path) {
  const a = pattern.split('/'), b = path.split('/');
  if (a.length !== b.length) return null;
  const params = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) {
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(b[i])) return null;
      params[a[i].slice(1)] = b[i];
    } else if (a[i] !== b[i]) return null;
  }
  return params;
}

async function readBody(req) {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 10000) fail(413, 'Request too large');
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
}

export async function handler(req, res) {
  const send = (status, data) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(data));
  };
  try {
    const url = new URL(req.url, 'http://x');
    // vercel.json rewrites /api/<path> to /api?__path=<path>
    const path = (url.searchParams.get('__path') ?? url.pathname.replace(/^\/api\/?/, '')).replace(/\/+$/, '');
    let found, params;
    for (const route of routes) {
      if (route[0] !== req.method) continue;
      params = match(route[1], path);
      if (params) { found = route; break; }
    }
    if (!found) fail(404, 'Not found');

    let body = {};
    if (req.method === 'POST') {
      // CSRF: JSON only, and any Origin header must be this site.
      if (!String(req.headers['content-type']).startsWith('application/json')) fail(415, 'Send JSON');
      const origin = req.headers.origin;
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      if (origin && URL.parse(origin)?.host !== host) fail(403, 'Cross-site request blocked');
      try { body = await readBody(req); } catch (e) { throw e.status ? e : new HttpError(400, 'Invalid JSON'); }
      if (typeof body !== 'object' || body === null || Array.isArray(body)) fail(400, 'Invalid request');
    }

    const cookies = Object.fromEntries(String(req.headers.cookie || '').split(';')
      .map(c => c.trim().split('=')).filter(c => c.length === 2));
    const secure = process.env.VERCEL || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    const ctx = {
      token: cookies[COOKIE],
      // On Vercel these headers are set by the platform, not the client.
      ip: String(req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown'),
      setSession: (token, age) => res.setHeader('Set-Cookie',
        `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`),
    };
    ctx.user = await auth.currentUser(ctx.token);
    const role = found[2];
    if (role) {
      if (!ctx.user) fail(401, 'Please sign in');
      if (RANK[ctx.user.role] < RANK[role]) fail(403, 'You do not have permission');
      if (req.method === 'POST') await auth.rateLimit(`act:${ctx.user.id}`, 60, 60);
    }
    send(200, await found[3]({ body, ctx, params, query: Object.fromEntries(url.searchParams) }));
  } catch (error) {
    if (!error.expose) console.error(error);
    send(error.status || 500, { error: error.expose ? error.message : 'Something went wrong' });
  }
}
