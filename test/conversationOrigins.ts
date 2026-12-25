/**
 * Where in the code each conversation was queued from, for the undo-repeat scan.
 *
 * A conversation (`src/core/undoRepeats.ts`) is whatever a room queues on one tick, a
 * mechanical rule that can get the grouping wrong in two ways. Two triggers that fire on
 * the same tick are merged into one conversation, and an exchange whose reply is queued
 * on a later tick (gated by a flag the first part set) is split into two. Neither can be
 * told from the queue alone, so this records the evidence and the studio shows it:
 *
 * - `sites`: the code lines that queued the conversation's entries, from the call stack.
 *   Lines in different functions are different triggers: `merged`. Lines in different
 *   top-level statements of one function may be one trigger written in two steps (TRUHLA's
 *   intro) or two triggers that fired together: `separate`, for a reader to judge.
 * - `follows`: the conversation started, with a short delay, on the tick another one
 *   finished. That is how a reply gated on its question's end looks; idle chatter that
 *   waits for silence looks the same only if its first delay is short.
 *
 * Test-only: it wraps `Script.addd` and `Script.dialogy` while installed.
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { Script } from '../src/core/script.js';
import { spoken, type QueueEntry } from '../src/core/undoRepeats.js';

/** Ticks between a conversation's end and the next one's start that still count as "right after". */
const FOLLOW_TICKS = 2;
/** Longest first delay (ticks) of a conversation that follows another. Idle chatter waits longer. */
const FOLLOW_DELAY = 20;

interface Site {
  /** `src/rooms/x.ts:37`. */
  at: string;
  /** The enclosing function, as `file:line` of its start. */
  fn: string;
  /** The function's top-level statement holding the call. */
  stmt: string;
  /** The line is picked at random or by attempt: the call sits in a branch chosen by
   *  `random`/`nah`/`attemptFor`/`pokus` (directly or through a variable set from one). */
  chosen: boolean;
  /** The line's name is built at runtime (`'dir-hs-konec' + digit(pom1)`). */
  built: boolean;
  /** Whether it is said at all depends on the attempt (`attemptFor`/`pokus`): the original
   *  already makes it rarer on a repeat, and an undo counts as one (`HeardLines`). */
  thinned: boolean;
}
interface Block {
  opener: string | null;
  /** The code line that queued the opener: the trigger, whichever variant it picked. */
  openerSite: string | null;
  varies: boolean;
  thinned: boolean;
  sites: Map<string, Site>;
  follows: string | null;
}
export interface Origins {
  sites: string[];
  /** The code line that queued the opener (`src/rooms/diry.ts:89`). */
  openerSite: string | null;
  /** The room varies this conversation itself: its opener is chosen at random or by
   *  attempt, or a line's name is built at runtime. Not a one-version conversation. */
  varies: boolean;
  /** The opener is said more rarely on later attempts (`Site.thinned`). */
  thinned: boolean;
  /** Entries came from more than one function: two triggers merged. */
  merged: boolean;
  /** Entries came from separate statements of one function: one trigger or two. */
  separate: boolean;
  /** Openers this conversation started right after, with how often, out of `plays`. */
  follows: { opener: string; times: number }[];
  plays: number;
}

const VARYING = /\b(random|nah|attemptFor)\s*\(|\bpokus\b/;
const QUEUE = new Set(['addd', 'addm', 'addv']);

/** Identifiers a function assigns from something varying, followed through assignments. */
function taintedNames(fn: ts.Node): Set<string> {
  const assigns: [string, ts.Node][] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) assigns.push([n.name.text, n.initializer]);
    if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment && ts.isIdentifier(n.left)) assigns.push([n.left.text, n.right]);
    ts.forEachChild(n, visit);
  };
  visit(fn);
  const out = new Set<string>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const [name, rhs] of assigns) {
      if (out.has(name)) continue;
      const t = rhs.getText();
      if (VARYING.test(t) || [...out].some((x) => new RegExp(`\\b${x}\\b`).test(t))) {
        out.add(name);
        grew = true;
      }
    }
  }
  return out;
}

/** Is the queue call on `line` chosen by chance or attempt, and is its name built? */
function variation(src: ts.SourceFile, fn: ts.Node | null, line: number): { chosen: boolean; built: boolean; thinned: boolean } {
  let call: ts.CallExpression | null = null;
  const find = (n: ts.Node): void => {
    if (call) return;
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && QUEUE.has(n.expression.name.text) && src.getLineAndCharacterOfPosition(n.getStart()).line + 1 === line) call = n;
    else ts.forEachChild(n, find);
  };
  find(fn ?? src);
  if (!call) return { chosen: false, built: false, thinned: false };
  const c = call as ts.CallExpression;
  const name = c.arguments[1];
  const built = !!name && !ts.isStringLiteral(name) && !ts.isNoSubstitutionTemplateLiteral(name);
  const tainted = fn ? taintedNames(fn) : new Set<string>();
  const varies = (e: ts.Node): boolean => {
    const t = e.getText();
    return VARYING.test(t) || [...tainted].some((x) => new RegExp(`\\b${x}\\b`).test(t));
  };
  // A choice between versions: every operand of the condition is chance or attempt, and
  // there is an alternative. `if (state && random(100) < 2)` only times a fixed line, and
  // `if (random(3) > 0) addv(...)` without an else only adds an optional one.
  const pure = (e: ts.Node): boolean => {
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    if (ts.isBinaryExpression(e) && (e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || e.operatorToken.kind === ts.SyntaxKind.BarBarToken)) return pure(e.left) && pure(e.right);
    return varies(e);
  };
  let chosen = false;
  let thinned = false;
  const byAttempt = (e: ts.Node): boolean => /\battemptFor\s*\(|\bpokus\b/.test(e.getText());
  for (let n: ts.Node = c; n.parent && n !== fn; n = n.parent) {
    const p = n.parent;
    if ((ts.isIfStatement(p) && n !== p.expression && byAttempt(p.expression)) || (ts.isConditionalExpression(p) && n !== p.condition && byAttempt(p.condition))) thinned = true;
    if (ts.isIfStatement(p) && n !== p.expression && p.elseStatement && pure(p.expression)) chosen = true;
    if (ts.isConditionalExpression(p) && n !== p.condition && pure(p.condition)) chosen = true;
    if (ts.isCaseClause(n) && varies(n.parent.parent.expression)) chosen = true;
  }
  return { chosen, built, thinned };
}

const astCache = new Map<string, ts.SourceFile>();
const located = new Map<string, ReturnType<typeof locateUncached>>();
/** How the queue call on `line` of `file` (repo-relative) varies. Exported for its test. */
export function locate(file: string, line: number): ReturnType<typeof locateUncached> {
  const key = `${file}:${line}`;
  let r = located.get(key);
  if (!r) located.set(key, (r = locateUncached(file, line)));
  return r;
}
function locateUncached(file: string, line: number): { fn: string; stmt: string; chosen: boolean; built: boolean; thinned: boolean } {
  let src = astCache.get(file);
  if (!src) {
    src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    astCache.set(file, src);
  }
  const pos = src.getPositionOfLineAndCharacter(line - 1, 0);
  let fn: ts.Node | null = null;
  let stmt: ts.Node | null = null;
  const visit = (n: ts.Node): void => {
    if (pos < n.getFullStart() || pos > n.getEnd()) return;
    if (ts.isFunctionLike(n) && 'body' in n && n.body && ts.isBlock(n.body)) {
      fn = n;
      stmt = n.body.statements.find((st) => pos >= st.getFullStart() && pos <= st.getEnd()) ?? null;
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
  const lineOf = (n: ts.Node | null): number => (n ? src!.getLineAndCharacterOfPosition(n.getStart()).line + 1 : 0);
  return { fn: `${file}:${lineOf(fn)}`, stmt: `${file}:${lineOf(stmt)}`, ...variation(src, fn, line) };
}

const FRAME = /\((?:.*[/\\])?((?:src|test)[/\\][^():]+):(\d+):\d+\)|at (?:.*[/\\])?((?:src|test)[/\\][^():]+):(\d+):\d+/;
/** The first frame in the game's code that is not the queue itself. */
function caller(): Site | null {
  for (const l of (new Error().stack ?? '').split('\n').slice(2)) {
    if (/Script\.(addd|addm|addv|addset|adddel)\b/.test(l)) continue;
    const m = FRAME.exec(l);
    if (!m) continue;
    const file = (m[1] ?? m[3])!.replace(/\\/g, '/');
    const line = Number(m[2] ?? m[4]);
    return { at: `${file}:${line}`, ...locate(file, line) };
  }
  return null;
}

type Internals = { queue: QueueEntry<Script>[] };

/** Install the recorder; `now` is a tick clock that does not restart with the room. */
export function recordOrigins(now: () => number): { stop(): Map<string, Origins> } {
  const blocks = new Map<number, Block>();
  let ended: { tick: number; opener: string; script: Script } | null = null;
  let saying: string | null = null;
  const addd = Script.prototype.addd;
  const dialogy = Script.prototype.dialogy;

  Script.prototype.addd = function (this: Script, ...a: Parameters<typeof addd>): void {
    const idle = this.noDialog();
    addd.apply(this, a);
    const e = (this as unknown as Internals).queue.at(-1);
    if (!e?.block) return;
    let b = blocks.get(e.block);
    if (!b) {
      // Only on the same script: an undo rebuilds the room, and its init is not a reply.
      const after = idle && ended?.script === this && now() - ended.tick <= FOLLOW_TICKS && e.delay <= FOLLOW_DELAY;
      b = { opener: null, openerSite: null, varies: false, thinned: false, sites: new Map(), follows: after ? ended!.opener : null };
      blocks.set(e.block, b);
    }
    const site = caller();
    if (e.opens) {
      b.opener = e.zvuk;
      b.openerSite = site?.at ?? null;
      if (site?.chosen) b.varies = true;
      if (site?.thinned) b.thinned = true;
    }
    if (site?.built && spoken(e.zvuk)) b.varies = true;
    if (site) b.sites.set(site.at, site);
  };
  Script.prototype.dialogy = function (this: Script, count: number): void {
    const before = this.isDialog();
    const d = (this as unknown as Internals).queue[0];
    if (d && d.delay === 0 && spoken(d.zvuk) && d.opener) saying = d.opener;
    dialogy.call(this, count);
    if (before && this.noDialog() && saying) ended = { tick: now(), opener: saying, script: this };
  };

  return {
    stop() {
      Script.prototype.addd = addd;
      Script.prototype.dialogy = dialogy;
      const out = new Map<string, Origins>();
      for (const b of blocks.values()) {
        if (!b.opener) continue;
        const o = out.get(b.opener) ?? { sites: [], openerSite: b.openerSite, varies: false, thinned: false, merged: false, separate: false, follows: [], plays: 0 };
        o.plays++;
        if (b.varies) o.varies = true;
        if (b.thinned) o.thinned = true;
        const sites = [...b.sites.values()];
        for (const s of sites) if (!o.sites.includes(s.at)) o.sites.push(s.at);
        o.sites.sort();
        if (new Set(sites.map((s) => s.fn)).size > 1) o.merged = true;
        else if (new Set(sites.map((s) => s.stmt)).size > 1) o.separate = true;
        if (b.follows && b.follows !== b.opener) {
          const f = o.follows.find((x) => x.opener === b.follows);
          if (f) f.times++;
          else o.follows.push({ opener: b.follows, times: 1 });
        }
        out.set(b.opener, o);
      }
      return out;
    },
  };
}
