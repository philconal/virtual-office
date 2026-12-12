import { boxesFromLayout, type Box } from "./collision";

type P = [number, number];
type Layout = { zones: Record<string, { x: number[]; z: number[] }>; walls?: { x: number[]; z: number[] }[]; instances: { prop: string; position: number[]; rotationY: number }[] };
export type Grid = { x0: number; z0: number; cell: number; w: number; h: number; free: Uint8Array; boxes: Box[] };

const SEAT_REACH = 0.6;
const STEP = 0.025;

const inside = ([x, z]: P, b: Box) => x > b.x[0] && x < b.x[1] && z > b.z[0] && z < b.z[1];
const thin = (b: Box, cell: number) => b.x[1] - b.x[0] < cell || b.z[1] - b.z[0] < cell;
const grow = (b: Box, r: number): Box => ({ x: [b.x[0] - r, b.x[1] + r], z: [b.z[0] - r, b.z[1] + r] });

export function buildGrid(layout: Layout, items: Record<string, { size_m: { x: number; y: number; z: number } }>, cell = 0.25, inflate = 0.25): Grid {
  const boxes = boxesFromLayout(layout, Object.entries(items).map(([id, i]) => ({ id, size_m: i.size_m })));
  const all: { x: number[]; z: number[] }[] = [...Object.values(layout.zones), ...boxes];
  const x0 = Math.min(...all.map((b) => b.x[0])), z0 = Math.min(...all.map((b) => b.z[0]));
  const w = Math.ceil((Math.max(...all.map((b) => b.x[1])) - x0) / cell), h = Math.ceil((Math.max(...all.map((b) => b.z[1])) - z0) / cell);
  const fat = boxes.map((b) => grow(b, inflate));
  const free = new Uint8Array(w * h);
  for (let i = 0; i < free.length; i++) free[i] = fat.some((b) => inside(centre({ x0, z0, cell, w }, i), b)) ? 0 : 1;
  return { x0, z0, cell, w, h, free, boxes };
}

const centre = (g: Pick<Grid, "x0" | "z0" | "cell" | "w">, i: number): P =>
  [g.x0 + ((i % g.w) + 0.5) * g.cell, g.z0 + (Math.floor(i / g.w) + 0.5) * g.cell];

const cellOf = (g: Grid, [x, z]: P) => {
  const ix = Math.floor((x - g.x0) / g.cell), iz = Math.floor((z - g.z0) / g.cell);
  return ix < 0 || iz < 0 || ix >= g.w || iz >= g.h ? -1 : iz * g.w + ix;
};

export function nearestFree(g: Grid, p: P): P {
  let best = -1, bd = Infinity;
  for (let i = 0; i < g.free.length; i++) {
    if (!g.free[i]) continue;
    const c = centre(g, i), d = Math.hypot(c[0] - p[0], c[1] - p[1]);
    if (d < bd) { bd = d; best = i; }
  }
  return best < 0 ? p : centre(g, best);
}

// A seat sits inside its own chair's box (and a desk's inflated edge): cells near it are open except other props' real footprint.
function seatCells(g: Grid, allow: P[]) {
  const open = new Set<number>();
  for (const p of allow) {
    const own = g.boxes.filter((b) => inside(p, b));
    const r = Math.ceil(SEAT_REACH / g.cell);
    const c = cellOf(g, p);
    if (c < 0) continue;
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const ix = (c % g.w) + dx, iz = Math.floor(c / g.w) + dz;
      if (ix < 0 || iz < 0 || ix >= g.w || iz >= g.h) continue;
      const i = iz * g.w + ix, q = centre(g, i);
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) <= SEAT_REACH && !g.boxes.some((b) => !own.includes(b) && inside(q, thin(b, g.cell) ? grow(b, g.cell / 2) : b))) open.add(i);
    }
  }
  return open;
}

class Heap {
  private a: [number, number][] = [];
  get size() { return this.a.length; }
  push(f: number, i: number) {
    const a = this.a;
    a.push([f, i]);
    for (let k = a.length - 1; k > 0;) {
      const p = (k - 1) >> 1;
      if (a[p][0] <= a[k][0]) break;
      [a[p], a[k]] = [a[k], a[p]];
      k = p;
    }
  }
  pop(): number {
    const a = this.a, top = a[0][1], last = a.pop()!;
    if (a.length) {
      a[0] = last;
      for (let k = 0; ;) {
        const l = 2 * k + 1, r = l + 1;
        let m = k;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === k) break;
        [a[m], a[k]] = [a[k], a[m]];
        k = m;
      }
    }
    return top;
  }
}

export function findPathRaw(g: Grid, from: P, to: P, allow: P[] = []): P[] | null {
  const open = seatCells(g, allow);
  const ok = (i: number) => i >= 0 && (g.free[i] === 1 || open.has(i));
  const s = cellOf(g, from), t = cellOf(g, to);
  if (!ok(s) || !ok(t)) return null;
  const cost = new Float64Array(g.free.length).fill(Infinity), prev = new Int32Array(g.free.length).fill(-1);
  const done = new Uint8Array(g.free.length);
  const tx = t % g.w, tz = Math.floor(t / g.w);
  const heur = (i: number) => {
    const dx = Math.abs((i % g.w) - tx), dz = Math.abs(Math.floor(i / g.w) - tz);
    return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
  };
  const heap = new Heap();
  cost[s] = 0;
  heap.push(heur(s), s);
  while (heap.size) {
    const i = heap.pop();
    if (done[i]) continue;
    done[i] = 1;
    if (i === t) break;
    const ix = i % g.w, iz = Math.floor(i / g.w);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const nx = ix + dx, nz = iz + dz;
      if (nx < 0 || nz < 0 || nx >= g.w || nz >= g.h) continue;
      const n = nz * g.w + nx;
      if (!ok(n) || (dx && dz && (!ok(iz * g.w + nx) || !ok(nz * g.w + ix)))) continue;
      const c = cost[i] + (dx && dz ? Math.SQRT2 : 1);
      if (c < cost[n]) { cost[n] = c; prev[n] = i; heap.push(c + heur(n), n); }
    }
  }
  if (!done[t]) return null;
  const cells: number[] = [];
  for (let i = t; i >= 0; i = prev[i]) cells.push(i);
  cells.reverse();
  return [from, ...cells.slice(1, -1).map((i) => centre(g, i)), to];
}

export function findPath(g: Grid, from: P, to: P, allow: P[] = []): P[] | null {
  const raw = findPathRaw(g, from, to, allow);
  if (!raw) return null;
  const open = seatCells(g, allow);
  const seen = (a: P, b: P) => {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / STEP);
    for (let k = 0; k <= n; k++) {
      const i = cellOf(g, [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
      if (i < 0 || !(g.free[i] === 1 || open.has(i))) return false;
    }
    return true;
  };
  const out: P[] = [raw[0]];
  for (let i = 0; i < raw.length - 1;) {
    let j = raw.length - 1;
    while (j > i + 1 && !seen(raw[i], raw[j])) j--;
    out.push(raw[j]);
    i = j;
  }
  return out;
}
