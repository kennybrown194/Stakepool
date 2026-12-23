import { $, h, api, layout, toast, onSubmit } from './ui.js';

const app = $('#app');
const me = await layout();
// Return to an invite link after signing in.
const invite = new URLSearchParams(location.search).get('match');
const after = invite ? `/play.html?match=${encodeURIComponent(invite)}` : '/play.html';
const field = (label, name, type = 'text', extra = {}) => h('label', {}, label, h('input', { name, type, required: true, ...extra }));
const form = (title, fields, button, submit) => {
  const node = h('form', { class: 'card' }, h('h3', {}, title), ...fields, h('button', { class: 'btn' }, button));
  onSubmit(node, submit);
  return node;
};

if (!me.user) {
  app.replaceChildren(h('h1', {}, 'Account'),
    me.offline ? h('p', {}, 'The server cannot be reached right now.') : '',
    h('div', { class: 'grid' },
      form('Sign in', [field('Email', 'email', 'email', { autocomplete: 'email' }),
        field('Password', 'password', 'password', { autocomplete: 'current-password' })], 'Sign in',
      async f => { await api('auth/login', f); location.href = after; }),
      form('Create account', [field('Player name', 'name', 'text', { minlength: 3, maxlength: 20 }),
        field('Email', 'email', 'email', { autocomplete: 'email' }),
        field('Password (8+ characters)', 'password', 'password', { minlength: 8, autocomplete: 'new-password' }),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'adult', required: true }), 'I am 18 or older')], 'Create account',
      async f => { await api('auth/register', { ...f, adult: f.adult === 'on' }); location.href = after; }),
      form('Forgot password', [h('p', { class: 'muted' }, 'Ask an administrator for a reset code, then enter it here.'),
        field('Email', 'email', 'email'), field('Reset code', 'code'),
        field('New password', 'password', 'password', { minlength: 8, autocomplete: 'new-password' })], 'Reset password',
      async f => { await api('auth/reset', f); toast('Password changed. You can sign in now.'); })));
} else {
  const { user } = me;
  const rows = (items, map, empty) => items.length
    ? h('div', { class: 'tablewrap' }, h('table', {}, h('tbody', {}, items.map(map)))) : h('p', { class: 'muted' }, empty);
  const when = t => new Date(t).toLocaleString();
  app.replaceChildren(h('h1', {}, user.name),
    h('p', { class: 'muted' }, `${user.email} · ${user.role} · ${user.wins} won, ${user.losses} lost, ${user.draws} drawn`),
    h('p', {}, h('button', { class: 'btn alt', onclick: async () => { await api('auth/logout', {}); location.href = '/'; } }, 'Sign out')),
    h('section', { class: 'card' }, h('h3', {}, 'Notifications'), rows(me.notifications, n => h('tr', {},
      h('td', {}, when(n.at)), h('td', {}, n.matchId ? h('a', { href: `/play.html?match=${n.matchId}` }, n.text) : n.text)), 'Nothing yet.')),
    h('section', { class: 'card' }, h('h3', {}, 'Coin history'), rows(me.ledger, e => h('tr', {},
      h('td', {}, when(e.at)), h('td', {}, e.reason), h('td', {}, `${e.amount > 0 ? '+' : ''}${e.amount}`)), 'Nothing yet.')),
    form('Change password', [field('Current password', 'current', 'password'),
      field('New password', 'next', 'password', { minlength: 8, autocomplete: 'new-password' })], 'Change password',
    async f => { await api('auth/password', f); toast('Password changed'); }));
}
