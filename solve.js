// Fast drop-in for makefun-diff 1.0.0 (make.fun's own line diff, MIT, derived from jsdiff 9.0.0).
//
// run(input) returns exactly what makefun-diff 1.0.0's diffPatch returns for { old, new }:
// lines cut after every "\n" only; common prefix kept, then common suffix of what is left; between
// them Myers's greedy search (furthest point per diagonal, deletion wins a tie, no edge pruning,
// every run of equal lines followed as far as it goes, first path to reach both ends wins); then
// the makefun-diff/1 patch (3 lines of context, runs at most 6 kept lines apart share a hunk,
// deletions before insertions, "%" after a line with no final newline; identical texts: header only).
//
// Speed over the reference: the reference stores a persistent linked-list path per diagonal, one
// small object per (d, k) step plus a component per edit. This module instead runs the same greedy
// search over Int32Array V-rows (furthest x per diagonal) and records, per (d, k) step, only the
// post-edit x and which edit was taken, packed in one Uint32Array ((x << 1) | isDeletion). The
// edit script is then rebuilt by walking that record backwards from (N, M): no per-step allocation,
// no linked lists, and the backtrack needs no V snapshots. Lines are interned to small integer ids
// (one Map shared across the cases, which share a vocabulary), so the hot comparisons are integer
// compares on Int32Arrays, and the V-rows and the record buffer are reused across cases instead of
// reallocated. Tokenizing uses one indexOf loop with slice (no split + re-join), and the patch is
// built straight into an array joined once.

// Run kinds, as the patch writes them.
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

// Reused across cases in one process: the V-rows (sized for the largest case seen) and the
// per-step record (grown geometrically, never shrunk), so later cases pay no big allocation.
let _poolV = null;
let _poolVn = null;
let _poolCap = 0;
let _rec = new Uint32Array(1 << 22);
let _recCap = 1 << 22;
// Line string -> small int id, kept across cases: the texts share one vocabulary, so most
// lines are already known after the first case. Equal lines get equal ids, so the hot
// comparisons below are integer compares on Int32Arrays, not string compares.
const _ids = new Map();

/**
 * A text's lines, each with its "\n" (the last one without, when the text does not end in one),
 * pushed into `lines`, with each line's id pushed into `ids` in parallel.
 */
function tokenize(text, lines, ids) {
  let s = 0;
  for (;;) {
    const i = text.indexOf('\n', s);
    if (i < 0) break;
    const line = text.slice(s, i + 1);
    lines.push(line);
    let id = _ids.get(line);
    if (id === undefined) { id = _ids.size; _ids.set(line, id); }
    ids.push(id);
    s = i + 1;
  }
  if (s < text.length) {
    const line = text.slice(s);
    lines.push(line);
    let id = _ids.get(line);
    if (id === undefined) { id = _ids.size; _ids.set(line, id); }
    ids.push(id);
  }
}

/**
 * The edit script of oldLines into newLines as runs [{ kind, count }] in order, by the header's
 * rule: Myers's greedy search with make.fun's deletion-wins tie-break. Both arrays are the middle
 * slices (prefix/suffix already trimmed), so they never start or end with a common line; the
 * arrays hold line ids, equal lines sharing one id.
 */
function editRuns(a, b) {
  const N = a.length;
  const M = b.length;
  if (N === 0 && M === 0) return [];
  // V-rows: V[k] is the furthest old-lines-consumed count on diagonal k after the current d,
  // after the snake; -1 marks a diagonal no path reached. Offset so index off + k is diagonal k.
  const size = 2 * (N + M) + 3;
  const off = N + M + 1;
  if (size > _poolCap) {
    _poolV = new Int32Array(size);
    _poolVn = new Int32Array(size);
    _poolCap = size;
  }
  let V = _poolV;
  let Vn = _poolVn;
  V.fill(-1);
  Vn.fill(-1);
  // Per (d, k) step, packed (post-edit x << 1) | isDeletion, at index d*d + (k + d) / 2.
  // The record is the module-level buffer, grown geometrically; the total is (D + 1)^2
  // entries, D the edit distance found.
  // d = 0: the snake from (0, 0).
  let x = 0;
  while (x < N && x < M && a[x] === b[x]) x++;
  if (x >= N && x >= M) return [];
  V[off] = x;
  let D = -1;
  let Kend = 0;
  outer: for (let d = 1; d <= N + M; d++) {
    const need = d * d + d + 1;
    if (need > _recCap) {
      let nc = _recCap;
      while (nc < need) nc *= 2;
      const nr = new Uint32Array(nc);
      nr.set(_rec);
      _rec = nr;
      _recCap = nc;
    }
    const rec = _rec;
    const base = d * d;
    for (let k = -d; k <= d; k += 2) {
      const idx = off + k;
      const down = V[idx - 1];
      const right = V[idx + 1];
      let xx;
      let del;
      if (k === -d) {
        // Only an insertion can reach this diagonal; it needs a new line left to take.
        if (right < 0 || right - (k + 1) >= M) { Vn[idx] = -1; continue; }
        xx = right;
        del = 0;
      } else if (k === d) {
        // Only a deletion can reach this diagonal; it needs an old line left to take.
        if (down < 0 || down >= N) { Vn[idx] = -1; continue; }
        xx = down + 1;
        del = 1;
      } else {
        const canDel = down >= 0 && down < N;
        const canIns = right >= 0 && right - (k + 1) < M;
        if (!canDel && !canIns) { Vn[idx] = -1; continue; }
        // Furthest into the old text wins; the deletion when both reach the same point.
        if (canDel && (!canIns || down + 1 >= right)) { xx = down + 1; del = 1; }
        else { xx = right; del = 0; }
      }
      const x0 = xx;
      let y = xx - k;
      while (xx < N && y < M && a[xx] === b[y]) { xx++; y++; }
      Vn[idx] = xx;
      rec[base + ((k + d) >> 1)] = (x0 << 1) | del;
      if (xx >= N && y >= M) { D = d; Kend = k; break outer; }
    }
    const t = V;
    V = Vn;
    Vn = t;
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');
  // Walk the record backwards from (N, M): each step gives the post-edit point and the edit's
  // kind, so the snake after it is just the gap to the state the step started from.
  const rev = [];
  let cx = N;
  let cy = M;
  for (let d = D; d >= 1; d--) {
    const k = cx - cy;
    const v = _rec[d * d + ((k + d) >> 1)];
    const x0 = v >> 1;
    const del = v & 1;
    rev.push({ ex: x0, kind: del ? DELETE : INSERT, sx: cx });
    if (del) { cx = x0 - 1; cy = x0 - k; }
    else { cx = x0; cy = x0 - k - 1; }
  }
  // Rebuild the runs forwards: the opening snake, then each edit and the snake after it.
  const runs = [];
  let last = null;
  const add = (kind, count) => {
    if (count <= 0) return;
    if (last !== null && last.kind === kind) { last.count += count; return; }
    last = { kind, count };
    runs.push(last);
  };
  add(KEEP, cx);
  for (let i = rev.length - 1; i >= 0; i--) {
    const s = rev[i];
    add(s.kind, 1);
    add(KEEP, s.sx - s.ex);
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.charCodeAt(line.length - 1) === 10 ? op + line : op + line + '\n%\n';
}

/** makefun-diff 1.0.0's answer for one case's input: { old, new }, two strings. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = [];
  const b = [];
  const ai = [];
  const bi = [];
  tokenize(input.old, a, ai);
  tokenize(input.new, b, bi);
  const A = Int32Array.from(ai);
  const B = Int32Array.from(bi);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left (compared by line id).
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;
  const mid = editRuns(A.subarray(prefix, n - suffix), B.subarray(prefix, m - suffix));
  const runs = [];
  let last = null;
  const addRun = (kind, count) => {
    if (count <= 0) return;
    if (last !== null && last.kind === kind) { last.count += count; return; }
    last = { kind, count };
    runs.push(last);
  };
  addRun(KEEP, prefix);
  for (let i = 0; i < mid.length; i++) addRun(mid[i].kind, mid[i].count);
  addRun(KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * 3 kept lines apart share one.
  const hunks = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const lastC = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (lastC.o + lastC.dels));
    const oldEnd = lastC.o + lastC.dels + after;
    const newEnd = lastC.p + lastC.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) out.push(written('=', a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', a[at]));
  }
  return out.join('');
}
