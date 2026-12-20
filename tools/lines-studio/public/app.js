// Lines studio front end: one room at a time, one card per conversation.
const MODE_TEXT = {
  replay: 'replay — as today',
  skip: 'skip — keep its effects, say nothing',
  once: 'once — play once more, then skip',
  alt: 'alt — say other fish line(s) instead',
  backoff: 'backoff — play on the 1st, 2nd, 4th, 8th… repeat',
  p50: 'p50 — 50% chance',
  p25: 'p25 — 25% chance',
};
let data;
let current = null;
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) e.append(k);
  return e;
};
const status = (text, err = false) => {
  $('#status').textContent = text;
  $('#status').className = err ? 'err' : '';
};

let audio = null;
function play(room, name) {
  audio?.pause();
  audio = new Audio(`/api/voice?room=${room}&name=${encodeURIComponent(name)}`);
  audio.play().catch((e) => status(`cannot play ${name}: ${e}`, true));
}

async function save(room, opener, decision) {
  const r = await fetch('/api/decision', { method: 'POST', body: JSON.stringify({ opener, room, decision }) });
  const body = await r.json();
  if (!r.ok) return status(body.error, true);
  data.decisions = body;
  status(`saved ${opener}`);
  renderNav();
  renderRoom();
}

function renderNav() {
  const nav = $('#rooms');
  nav.replaceChildren();
  for (const r of data.rooms) {
    if (!r.conversations.length) continue;
    const decided = r.conversations.filter((c) => data.decisions[c.opener]).length;
    const b = el('button', { className: r.jmeno === current ? 'on' : '', onclick: () => ((current = r.jmeno), renderNav(), renderRoom()) },
      el('span', {}, `${r.num} ${r.jmeno}`),
      el('span', { className: decided === r.conversations.length ? 'done' : 'n' }, `${decided}/${r.conversations.length}`));
    nav.append(b);
  }
}

function card(r, c) {
  const d = data.decisions[c.opener];
  const box = el('div', { className: 'conv' + (d ? ' decided' : '') });
  box.append(el('h3', {}, el('span', {}, c.opener), el('span', { className: 'rep' }, `heard again ${c.repeats}× in the scan`)));
  const t = el('table');
  for (const l of c.lines) {
    t.append(el('tr', {},
      el('td', {}, el('button', { className: 'play', textContent: '▶', title: 'play voice', onclick: () => play(l.room ?? r.num, l.name) })),
      el('td', { className: 'name', textContent: l.name }),
      el('td', { className: 'who', textContent: l.speaker }),
      el('td', { className: 'en', textContent: l.en }),
      el('td', { className: 'cz', textContent: l.cz })));
  }
  box.append(t);
  if (c.opener.startsWith('ob-')) box.append(el('div', { className: 'note', textContent: 'Shared idle chatter: this decision applies in every room.' }));

  const sel = el('select');
  for (const m of data.modes) sel.append(el('option', { value: m, textContent: MODE_TEXT[m], selected: (d?.mode ?? 'replay') === m }));
  const altBox = el('div', { className: 'alt' + ((d?.mode ?? 'replay') === 'alt' ? '' : ' off') });
  const chosen = new Set(d?.alt ?? []);
  for (const f of r.fishLines) {
    const cb = el('input', { type: 'checkbox', checked: chosen.has(f.name), onchange: () => (cb.checked ? chosen.add(f.name) : chosen.delete(f.name)) });
    altBox.append(el('label', {}, cb, el('button', { className: 'play', textContent: '▶', onclick: (e) => (e.preventDefault(), play(r.num, f.name)) }), ` ${f.name} — ${f.en}`));
  }
  sel.onchange = () => altBox.classList.toggle('off', sel.value !== 'alt');
  const saveBtn = el('button', {
    textContent: 'Save',
    onclick: () => save(r.num, c.opener, sel.value === 'replay' ? null : sel.value === 'alt' ? { mode: 'alt', alt: r.fishLines.map((f) => f.name).filter((n) => chosen.has(n)) } : { mode: sel.value }),
  });
  box.append(el('div', { className: 'decide' }, el('span', {}, 'On an undo repeat:'), sel, saveBtn), altBox);
  return box;
}

function renderRoom() {
  const main = $('#room');
  main.replaceChildren();
  const r = data.rooms.find((x) => x.jmeno === current);
  if (!r) return;
  main.append(el('h2', { textContent: `${r.num} ${r.jmeno}` }));
  if (r.stoppedAt !== null) main.append(el('p', { className: 'note', textContent: `The scan stopped at move ${r.stoppedAt} of ${r.moves}: the rest of the room is not covered.` }));
  const only = $('#undecided').checked;
  for (const c of r.conversations) if (!only || !data.decisions[c.opener]) main.append(card(r, c));
}

$('#undecided').onchange = renderRoom;
fetch('/api/data').then((r) => r.json()).then((d) => {
  data = d;
  if (!d.scan) status('No scan.json: run FF_UNDO_REPEAT_SCAN=1 npx vitest run test/undo-repeat-scan.test.ts', true);
  current = d.rooms.find((r) => r.conversations.length)?.jmeno ?? null;
  renderNav();
  renderRoom();
});
