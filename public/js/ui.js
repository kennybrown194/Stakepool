// Shared helpers. All user data is inserted with textContent, never innerHTML.
export const $ = (sel, root = document) => root.querySelector(sel);

export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v === undefined || v === null) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'class') node.className = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat().filter(c => c !== null && c !== undefined && c !== false));
  return node;
}

export async function api(path, body) {
  const res = await fetch(`/api/${path}`, body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  return data;
}

let toastTimer;
export function toast(message, isError = false) {
  let node = $('#toast');
  if (!node) document.body.append(node = h('div', { id: 'toast', role: 'status' }));
  node.textContent = message;
  node.className = isError ? 'error' : '';
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 4000);
}
// Run an action and show any error.
export const attempt = async fn => { try { return await fn(); } catch (e) { toast(e.message, true); } };

export function onSubmit(form, fn) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    await attempt(() => fn(Object.fromEntries(new FormData(form))));
    button.disabled = false;
  });
}

// Header and footer on every page. Resolves to the /me response.
export async function layout() {
  const page = location.pathname.split('/').pop() || 'index.html';
  const link = (href, label) => h('a', { href: `/${href}`, 'aria-current': page === href ? 'page' : false }, label);
  const nav = h('nav', { 'aria-label': 'Main' }, link('play.html', 'Play'), link('leaderboard.html', 'Leaderboard'), link('learn.html', 'Learn chess'));
  document.body.prepend(h('header', { class: 'site' }, h('a', { class: 'brand', href: '/' }, h('span', {}, 'S'), 'StakeOff'), nav));
  document.body.append(h('footer', { class: 'site' },
    h('p', {}, 'STAKEOFF · PLAY · COMPETE · WIN'),
    h('p', {}, 'Coins are virtual. They cannot be bought, sold or cashed out. 18+ only.'),
    h('p', {}, '<<<K3NNYBR0WN-THE WEALTH CODE>>>')));
  const me = await api('me').catch(() => ({ user: null, offline: true }));
  if (me.user) {
    if (me.user.role !== 'player') nav.append(link('staff.html', 'Disputes'));
    if (me.user.role === 'admin') nav.append(link('admin.html', 'Admin'));
    nav.append(link('account.html', me.user.name), h('span', { class: 'coins' }, `${me.balance} coins`));
  } else nav.append(link('account.html', 'Sign in'));
  api('settings').then(s => {
    if (s.announcement) $('header.site').after(h('div', { class: 'notice' }, s.announcement));
  }).catch(() => {});
  return me;
}
export function setCoins(n) { const node = $('.coins'); if (node) node.textContent = `${n} coins`; }
