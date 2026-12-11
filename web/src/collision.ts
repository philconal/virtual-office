// Walking collision on the floor plane (x, z): walls from layout.json plus floor props you can bump into.
export type Box = { x: [number, number]; z: [number, number] };
type Item = { id: string; size_m: { x: number; y: number; z: number } };
type Instance = { prop: string; position: number[]; rotationY: number };
type Layout = { walls?: { x: number[]; z: number[] }[]; instances: Instance[] };

const MIN_HEIGHT = 0.3; // rugs and the like are walked over

export function boxesFromLayout(layout: Layout, items: Item[]): Box[] {
  const size = new Map(items.map((i) => [i.id, i.size_m]));
  const walls = (layout.walls ?? []).map((w) => ({ x: [w.x[0], w.x[1]], z: [w.z[0], w.z[1]] }) as Box);
  const props = layout.instances.flatMap(({ prop, position: [x, y, z], rotationY }) => {
    const s = size.get(prop);
    if (!s || y > 0.05 || s.y < MIN_HEIGHT) return []; // missing, sitting on furniture, or flat
    // Bounding box of the footprint turned by rotationY (props are centred on their origin in x/z).
    const c = Math.abs(Math.cos(rotationY)), n = Math.abs(Math.sin(rotationY));
    const hx = (c * s.x + n * s.z) / 2, hz = (n * s.x + c * s.z) / 2;
    return [{ x: [x - hx, x + hx], z: [z - hz, z + hz] } as Box];
  });
  return [...walls, ...props];
}

const hits = ([x, z]: [number, number], r: number, b: Box) =>
  x > b.x[0] - r && x < b.x[1] + r && z > b.z[0] - r && z < b.z[1] + r;

const blocked = (from: [number, number], to: [number, number], r: number, boxes: Box[]) =>
  boxes.some((b) => hits(to, r, b) && !hits(from, r, b)); // a box you start in never traps you

/** Move a body of radius r by delta, axis by axis, so it slides along whatever stops it. */
export function move(pos: [number, number], [dx, dz]: [number, number], r: number, boxes: Box[]): [number, number] {
  let p = pos;
  const px: [number, number] = [p[0] + dx, p[1]];
  if (!blocked(p, px, r, boxes)) p = px;
  const pz: [number, number] = [p[0], p[1] + dz];
  if (!blocked(p, pz, r, boxes)) p = pz;
  return p;
}
