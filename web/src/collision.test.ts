import { describe, expect, it } from "vitest";
import { boxesFromLayout, move, type Box } from "./collision";

const manifest = [
  { id: "SM_Bench", size_m: { x: 3.4, y: 0.74, z: 0.8 } },
  { id: "SM_Rug", size_m: { x: 3.2, y: 0.01, z: 2.4 } },
  { id: "SM_Monitor", size_m: { x: 0.62, y: 0.545, z: 0.17 } },
];

describe("boxesFromLayout", () => {
  it("takes walls as they are and adds floor props taller than 0.3 m", () => {
    const layout = {
      walls: [{ x: [0, 1], z: [0, 0.1] }],
      instances: [
        { prop: "SM_Bench", position: [2, 0, 3], rotationY: 0 },
        { prop: "SM_Rug", position: [0, 0, 0], rotationY: 0 }, // too flat to bump into
        { prop: "SM_Monitor", position: [2, 0.74, 3], rotationY: 0 }, // sits on the desk
      ],
    };
    const boxes = boxesFromLayout(layout, manifest);
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toEqual({ x: [0, 1], z: [0, 0.1] });
    expect(boxes[1].x[0]).toBeCloseTo(0.3);
    expect(boxes[1].x[1]).toBeCloseTo(3.7);
    expect(boxes[1].z[0]).toBeCloseTo(2.6);
    expect(boxes[1].z[1]).toBeCloseTo(3.4);
  });

  it("bounds a rotated prop: 90 degrees swaps width and depth", () => {
    const layout = { walls: [], instances: [{ prop: "SM_Bench", position: [0, 0, 0], rotationY: Math.PI / 2 }] };
    const [b] = boxesFromLayout(layout, manifest);
    expect(b.x[1] - b.x[0]).toBeCloseTo(0.8);
    expect(b.z[1] - b.z[0]).toBeCloseTo(3.4);
  });
});

describe("move", () => {
  const wall: Box[] = [{ x: [0, 1], z: [-5, 5] }];
  const r = 0.25;

  it("moves freely where nothing is in the way", () => {
    expect(move([-2, 0], [0.5, 0.5], r, wall)).toEqual([-1.5, 0.5]);
  });

  it("stops at a wall but keeps sliding along it", () => {
    const [x, z] = move([-0.3, 0], [0.2, 0.4], r, wall);
    expect(x).toBe(-0.3);
    expect(z).toBeCloseTo(0.4);
  });

  it("never lets you get stuck inside a box you are already in", () => {
    expect(move([0.5, 0], [-1, 0], r, wall)).toEqual([-0.5, 0]);
  });
});
