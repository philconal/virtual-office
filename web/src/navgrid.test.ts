import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGrid, findPath, findPathRaw, nearestFree, type Grid } from "./navgrid";

const read = (f: string) => JSON.parse(readFileSync(new URL(`../../blender/out/kit/${f}`, import.meta.url), "utf8"));
const layout = read("layout.json");
const items = Object.fromEntries(read("manifest.json").items.map((i: { id: string; size_m: unknown }) => [i.id, i]));
const grid = buildGrid(layout, items);
const seat = (id: string): [number, number] => {
  const s = layout.seats.find((x: { id: string }) => x.id === id);
  return [s.position[0], s.position[2]];
};

const cellFree = (g: Grid, [x, z]: [number, number]) => {
  const ix = Math.floor((x - g.x0) / g.cell), iz = Math.floor((z - g.z0) / g.cell);
  return ix >= 0 && iz >= 0 && ix < g.w && iz < g.h && g.free[iz * g.w + ix] === 1;
};
const sample = (path: [number, number][]) => {
  const pts: [number, number][] = [];
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.05);
    for (let k = 0; k <= n; k++) pts.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return pts;
};
const open = (path: [number, number][], g: Grid, ends: [number, number][]) => {
  const near = (p: [number, number]) => ends.some((e) => Math.hypot(e[0] - p[0], e[1] - p[1]) <= 0.6);
  return sample(path).filter((p) => !cellFree(g, p) && !near(p));
};

describe("navgrid on the real office", () => {
  it("path from lounge seat to workspace seat avoids walls and desks", () => {
    const [a, b] = [seat("lounge-1"), seat("workspace-4")];
    const path = findPath(grid, a, b, [a, b])!;
    expect(path).not.toBeNull();
    expect(open(path, grid, [a, b])).toEqual([]);
  });

  it("path into the meeting room goes through the door gap", () => {
    const [a, b] = [seat("lounge-1"), seat("meeting_room-8")];
    const path = findPath(grid, a, b, [a, b])!;
    expect(path).not.toBeNull();
    expect(open(path, grid, [a, b])).toEqual([]);
    const gap = sample(path).filter((p) => Math.abs(p[0] - 2.4) < 0.1);
    expect(gap.length).toBeGreaterThan(0);
    expect(gap.every((p) => p[1] > -8.42 && p[1] < -7.23)).toBe(true);
  });

  it("unreachable target returns null and nearestFree gives a free cell", () => {
    const wall: [number, number] = [-4.65, 0];
    expect(findPath(grid, seat("lounge-1"), wall)).toBeNull();
    expect(findPath(grid, [0, 0], [100, 100])).toBeNull();
    expect(cellFree(grid, nearestFree(grid, wall))).toBe(true);
  });

  it("simplified path has fewer points than raw A*", () => {
    const [a, b] = [seat("lounge-1"), seat("meeting_room-8")];
    expect(findPath(grid, a, b, [a, b])!.length).toBeLessThan(findPathRaw(grid, a, b, [a, b])!.length);
  });

  it("every seat can be reached from the reception except the two boxed in by chairs and the wall pillar", () => {
    const boxedIn = ["meeting_room-4", "meeting_room-6"];
    for (const s of layout.seats) {
      const path = findPath(grid, [3, 0], seat(s.id), [seat(s.id)]);
      expect(path === null, s.id).toBe(boxedIn.includes(s.id));
    }
  });

  it("is fast enough to run on demand", () => {
    const [a, b] = [seat("lounge-1"), seat("meeting_room-8")];
    const t = performance.now();
    for (let i = 0; i < 20; i++) findPath(grid, a, b, [a, b]);
    const per = (performance.now() - t) / 20;
    console.info(`grid ${grid.w}x${grid.h}, path ${per.toFixed(2)} ms`);
    expect(per).toBeLessThan(20);
  });
});

describe("navgrid on a synthetic room", () => {
  const room = { zones: { a: { x: [0, 4], z: [0, 4] } }, walls: [{ x: [1.95, 2.05], z: [0, 3] }], instances: [] };
  const g = buildGrid(room, {});
  it("walks around a wall that ends before the room does", () => {
    const path = findPath(g, [0.5, 0.5], [3.5, 0.5])!;
    expect(path.some((p) => p[1] > 3)).toBe(true);
  });
  it("a start next to a thin wall does not open a way through it", () => {
    const path = findPath(g, [1.7, 0.5], [2.3, 0.5], [[1.7, 0.5], [2.3, 0.5]])!;
    expect(path.some((p) => p[1] > 3)).toBe(true);
  });
  it("returns null when the wall seals the room", () => {
    const sealed = buildGrid({ ...room, walls: [{ x: [1.95, 2.05], z: [-1, 5] }] }, {});
    expect(findPath(sealed, [0.5, 0.5], [3.5, 0.5])).toBeNull();
  });
});
