import { $, h, api, layout, attempt, onSubmit, toast } from './ui.js';
const app = $('#app');
const me = await layout();

if (!me.user) app.replaceChildren(h('p', {}, h('a', { href: '/account.html' }, 'Sign in first.')));
else if (me.user.role !== 'admin') setup();
else dashboard('overview');

// First run only: turns your account into the administrator.
function setup() {
  const form = h('form', { class: 'card' }, h('h3', {}, 'First-time administrator setup'),
    h('label', {}, 'Setup token (SETUP_TOKEN in Vercel)', h('input', { name: 'token', type: 'password', required: true })),
    h('button', { class: 'btn' }, 'Claim admin'));
  onSubmit(form, async f => { await api('setup', f); location.reload(); });
  app.replaceChildren(h('h1', {}, 'Admin'), form);
}

const table = (headers, rows) => h('div', { class: 'tablewrap' }, h('table', {},
  h('thead', {}, h('tr', {}, headers.map(x => h('th', {}, x)))), h('tbody', {}, rows)));

async function dashboard(tab) {
  const body = h('div');
  app.replaceChildren(h('h1', {}, 'Admin'), h('div', { class: 'tabs' }, ['overview', 'users', 'settings', 'audit'].map(t =>
    h('button', { class: `btn ${t === tab ? '' : 'alt'}`, onclick: () => dashboard(t) }, t))), body);
  await attempt(() => ({ overview, users, settings, audit })[tab](body));
}

async function overview(body) {
  const s = await api('admin/stats');
  body.replaceChildren(h('div', { class: 'grid' }, [['Players', s.users], ['Matches created', s.matches],
    ['Open challenges', s.open], ['Disputes filed', s.disputes], ['Fee coins', s.fees]].map(([k, v]) =>
    h('div', { class: 'card' }, h('p', { class: 'muted' }, k), h('h2', {}, String(v))))),
  h('h3', {}, 'Recent matches'), table(['Game', 'Players', 'Stake', 'Status', ''], s.recent.map(m => h('tr', {},
    [m.game, m.players.join(' v '), m.stake, m.status].map(v => h('td', {}, String(v))),
    h('td', {}, m.status === 'open' ? h('button', { class: 'btn danger', onclick: () => attempt(async () => {
      await api(`admin/matches/${m.id}/cancel`, {}); dashboard('overview');
    }) }, 'Cancel') : '')))));
}

async function users(body) {
  const list = h('div');
  const search = h('input', { type: 'search', placeholder: 'Search name or email', 'aria-label': 'Search users' });
  const run = () => attempt(async () => {
    const data = await api(`admin/users?q=${encodeURIComponent(search.value)}`);
    const update = (id, payload) => attempt(async () => {
      const r = await api(`admin/users/${id}`, payload);
      if (r.code) prompt('One-time reset code (valid 1 hour). Send it to the player:', r.code);
      else { toast('Saved'); run(); }
    });
    list.replaceChildren(table(['Name', 'Email', 'Coins', 'Role', 'Status', 'Actions'], data.users.map(u => {
      const role = h('select', { 'aria-label': `Role for ${u.name}`, onchange: () => update(u.id, { action: 'role', role: role.value }) },
        ['player', 'moderator', 'admin'].map(r => h('option', { value: r, selected: r === u.role }, r)));
      return h('tr', {}, [u.name, u.email, u.balance].map(v => h('td', {}, String(v))), h('td', {}, role), h('td', {}, u.status),
        h('td', {}, h('div', { class: 'row' },
          h('button', { class: 'btn alt', onclick: () => {
            const amount = Number(prompt(`Coins to add to ${u.name} (negative removes)`));
            if (amount) update(u.id, { action: 'coins', amount });
          } }, 'Coins'),
          h('button', { class: 'btn alt', onclick: () => update(u.id, { action: 'reset' }) }, 'Reset code'),
          h('button', { class: 'btn danger', onclick: () => update(u.id, { action: 'status', status: u.status === 'active' ? 'suspended' : 'active' }) },
            u.status === 'active' ? 'Suspend' : 'Restore'))));
    })));
  });
  search.addEventListener('input', () => { clearTimeout(search.t); search.t = setTimeout(run, 300); });
  body.replaceChildren(search, list);
  await run();
}

async function settings(body) {
  const s = await api('settings');
  const number = (label, name) => h('label', {}, label, h('input', { name, type: 'number', value: s[name], required: true }));
  const form = h('form', { class: 'card' }, number('Welcome coins', 'signupBonus'), number('Minimum stake', 'minStake'),
    number('Maximum stake', 'maxStake'), number('Fee percent (0–20)', 'feePercent'), number('Minutes per turn', 'turnMinutes'),
    h('label', {}, 'Announcement banner', h('input', { name: 'announcement', value: s.announcement, maxlength: 200 })),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'stakingEnabled', checked: s.stakingEnabled }), 'Allow staked matches'),
    h('button', { class: 'btn' }, 'Save settings'));
  onSubmit(form, async f => {
    const payload = { announcement: f.announcement, stakingEnabled: f.stakingEnabled === 'on' };
    for (const k of ['signupBonus', 'minStake', 'maxStake', 'feePercent', 'turnMinutes']) payload[k] = Number(f[k]);
    await api('admin/settings', payload);
    toast('Settings saved');
  });
  body.replaceChildren(form);
}

async function audit(body) {
  const data = await api('admin/audit');
  body.replaceChildren(table(['When', 'Who', 'Action', 'Detail'], data.entries.map(e => h('tr', {},
    [new Date(e.at).toLocaleString(), e.by, e.action, e.detail].map(v => h('td', {}, v))))));
}
