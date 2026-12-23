import { $, h, api, layout, attempt } from './ui.js';
const app = $('#app');
const me = await layout();

async function load() {
  const data = await attempt(() => api('staff/disputes'));
  if (!data) return;
  app.replaceChildren(h('h1', {}, 'Disputes'), ...data.disputes.map(d => {
    const note = h('input', { placeholder: 'Reason for your decision', 'aria-label': 'Decision note', maxlength: 500 });
    const decide = decision => attempt(async () => { await api(`staff/disputes/${d.id}`, { decision, note: note.value }); await load(); });
    return h('article', { class: 'card' },
      h('h3', {}, `${d.match.game}: ${d.match.players.join(' v ')}`),
      h('p', { class: 'muted' }, `Filed by ${d.by} · stake ${d.match.stake} · ${d.match.reason}`
        + (d.match.scores ? ` · score ${d.match.scores.join('–')}` : '') + (d.match.moves ? ` · ${d.match.moves} moves` : '')),
      h('p', {}, d.reason),
      d.status === 'open'
        ? h('div', { class: 'row' }, note, h('button', { class: 'btn alt', onclick: () => decide('uphold') }, 'Keep result'),
          h('button', { class: 'btn danger', onclick: () => confirm('Void the match and return both stakes?') && decide('void') }, 'Void match'))
        : h('p', {}, h('b', {}, d.status), ` by ${d.decidedBy}: ${d.note}`));
  }), data.disputes.length ? '' : h('p', { class: 'muted' }, 'No disputes.'));
}
if (me.user && me.user.role !== 'player') load();
else app.replaceChildren(h('p', {}, 'Moderators only.'));
