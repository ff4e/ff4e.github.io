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
/** The family key of a variant opener (`dir-hs-uvod*`), as `decisionFor` in undoRepeats.ts. */
const familyOf = (opener) => (/\d+$/.test(opener) ? opener.replace(/\d+$/, '*') : null);
/** The decision in force for a conversation, and the key it is stored under. */
function decisionOf(opener) {
  if (data.decisions[opener]) return { d: data.decisions[opener], key: opener };
  const f = familyOf(opener);
  return f && data.decisions[f] ? { d: data.decisions[f], key: f } : { d: undefined, key: null };
}
/** Per card: decide for the whole family rather than this variant alone. */
const forFamily = new Set();
/** Shown under the current filter: a conversation that recurs without undo can be hidden. */
const outOfScope = (c) => c.plainPlays > 1 || c.origins?.varies;
// A decision other than replay changes the game, so its conversation stays in view.
const shown = (c) => !($('#norecur').checked && outOfScope(c) && (decisionOf(c.opener).d?.mode ?? 'replay') === 'replay');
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

/** The result of the last save, shown on its card after the re-render. */
let lastSave = null;
async function save(room, opener, decision) {
  status(`saving ${opener}…`);
  try {
    const r = await fetch('/api/decision', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ opener, room, decision }) });
    const body = await r.json();
    if (!r.ok) throw new Error(body.error);
    data.decisions = body;
    lastSave = { opener, ok: true, text: decision ? `✓ saved: ${decision.mode}` : '✓ cleared' };
    status(`saved ${opener} at ${new Date().toLocaleTimeString()}`);
  } catch (e) {
    lastSave = { opener, ok: false, text: `✗ not saved: ${e.message}` };
    status(`${opener} not saved: ${e.message} — is the studio server still running?`, true);
  }
  const main = $('#room');
  const top = main.scrollTop;
  renderNav();
  renderRoom();
  main.scrollTop = top;
}

function renderNav() {
  const nav = $('#rooms');
  nav.replaceChildren();
  for (const r of data.rooms) {
    const convs = r.conversations.filter(shown);
    if (!convs.length) continue;
    const decided = convs.filter((c) => decisionOf(c.opener).d).length;
    const b = el('button', { className: r.jmeno === current ? 'on' : '', onclick: () => ((current = r.jmeno), renderNav(), renderRoom()) },
      el('span', {}, `${r.num} ${r.jmeno}`),
      el('span', { className: decided === convs.length ? 'done' : 'n' }, `${decided}/${convs.length}`));
    nav.append(b);
  }
}

function card(r, c) {
  const { d, key } = decisionOf(c.opener);
  const family = familyOf(c.opener);
  const viaFamily = d && key !== c.opener;
  const box = el('div', { className: 'conv' + (d ? ' decided' : '') });
  box.append(el('h3', {}, el('span', {}, c.opener), el('span', { className: 'rep' }, `heard again ${c.repeats}× in the scan`),
    el('span', { className: 'badge' + (d ? ' set' : '') }, d ? `decided: ${d.mode}${d.alt ? ` (${d.alt.join(', ')})` : ''}${viaFamily ? ` — for all ${key}` : ''}` : 'undecided — replays')));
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
  if (c.plainPlays > 1) box.append(el('div', { className: 'recur', textContent: `↻ Recurs by design: said ${c.plainPlays}× in a play-through of the solution without any undo. The undo did not rewind it; its lines just come again. Replay is usually right.` }));
  const o = c.origins;
  if (o) {
    const where = el('div', { className: 'origin', textContent: `queued from ${o.sites.join(', ')}` });
    box.append(where);
    if (o.merged) box.append(el('div', { className: 'warn', textContent: '⚠ Queued from two different functions on one tick: probably two triggers merged into one conversation. A decision applies to both.' }));
    else if (o.separate) box.append(el('div', { className: 'warn', textContent: '⚠ Queued from separate blocks of one function: one trigger written in steps, or two triggers that fired together. Check the code lines above.' }));
    for (const f of o.follows) box.append(el('div', { className: 'warn', textContent: `⚠ Started right as ${f.opener} ended (${f.times} of ${o.plays} plays): maybe a reply to it, split into its own conversation.` }));
  }
  if (c.origins?.varies) box.append(el('div', { className: 'variants', textContent: '◆ Varies by itself: the room picks this conversation at random or by attempt, or builds a line\'s name at runtime. The scan cannot list every version, and a repeat is rarely word for word.' }));
  if (c.origins?.thinned) box.append(el('div', { className: 'recur', textContent: '↘ The original already makes this rarer on later attempts, and an undo counts as one.' }));
  if (c.variants) box.append(el('div', { className: 'variants', textContent: `◆ One of ${c.variants.length} variants the same trigger picks from: ${c.variants.join(', ')}. Each variant is its own conversation unless you decide for the whole family.` }));
  if (c.opener.startsWith('ob-')) box.append(el('div', { className: 'note', textContent: 'Shared idle chatter: this decision applies in every room.' }));

  // Buttons, not a <select>: the embedded browser panel does not apply a pick from a native
  // select popup. A mode saves on click; alt saves once its lines are ticked.
  const mode = d?.mode ?? null;
  // Where a decision made on this card is stored: the variant, or its whole family.
  const target = () => (family && forFamily.has(c.opener) ? family : c.opener);
  if (viaFamily) forFamily.add(c.opener);
  const altBox = el('div', { className: 'alt' + (mode === 'alt' ? '' : ' off') });
  const chosen = new Set(d?.alt ?? []);
  const saveAlt = el('button', { className: 'save-alt', textContent: 'Save alt lines', onclick: () => save(r.num, target(), { mode: 'alt', alt: r.fishLines.map((f) => f.name).filter((n) => chosen.has(n)) }) });
  for (const f of r.fishLines) {
    const cb = el('input', { type: 'checkbox', checked: chosen.has(f.name), onchange: () => (cb.checked ? chosen.add(f.name) : chosen.delete(f.name)) });
    altBox.append(el('label', {}, cb, el('button', { className: 'play', textContent: '▶', onclick: (e) => (e.preventDefault(), play(r.num, f.name)) }), ` ${f.name} — ${f.en}`));
  }
  altBox.append(saveAlt);
  const modes = el('div', { className: 'modes' });
  for (const m of data.modes) {
    modes.append(el('button', {
      className: 'mode' + (m === mode ? ' on' : ''),
      textContent: MODE_TEXT[m],
      onclick: () => {
        if (m !== 'alt') return save(r.num, target(), { mode: m });
        for (const b of modes.children) b.classList.toggle('on', b.textContent === MODE_TEXT.alt);
        altBox.classList.remove('off');
      },
    }));
  }
  const result = lastSave && (lastSave.opener === c.opener || lastSave.opener === family) ? el('span', { className: lastSave.ok ? 'ok' : 'bad', textContent: lastSave.text }) : '';
  const clear = d ? el('button', { className: 'clear', textContent: 'clear (undecided)', title: 'remove the decision; the conversation replays, as with replay', onclick: () => save(r.num, key, null) }) : '';
  const scope = family && (c.variants || viaFamily)
    ? el('label', { className: 'scope' }, el('input', { type: 'checkbox', checked: forFamily.has(c.opener), onchange: (e) => (e.target.checked ? forFamily.add(c.opener) : forFamily.delete(c.opener)) }), ` decide for all variants (${family})`)
    : '';
  box.append(el('div', { className: 'decide' }, el('span', {}, 'On an undo repeat:'), scope, result, clear), modes, altBox);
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
  for (const c of r.conversations.filter(shown)) if (!only || !data.decisions[c.opener]) main.append(card(r, c));
  const hidden = r.conversations.length - r.conversations.filter(shown).length;
  if (hidden) main.append(el('p', { className: 'note', textContent: `${hidden} conversation(s) that recur or vary by themselves hidden.` }));
}

$('#undecided').onchange = renderRoom;
$('#norecur').onchange = () => {
  if (!data.rooms.find((r) => r.jmeno === current)?.conversations.some(shown)) current = data.rooms.find((r) => r.conversations.some(shown))?.jmeno ?? null;
  renderNav();
  renderRoom();
};
fetch('/api/data').then((r) => r.json()).then((d) => {
  data = d;
  if (!d.scan) status('No scan.json: run FF_UNDO_REPEAT_SCAN=1 npx vitest run test/undo-repeat-scan.test.ts', true);
  current = d.rooms.find((r) => r.conversations.some(shown))?.jmeno ?? null;
  renderNav();
  renderRoom();
});
