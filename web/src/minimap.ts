import type { Box } from "./collision";

export const MINIMAP_W = 200;
export const ZONE_LABEL: Record<string, string> = {
  reception: "Lễ tân", lounge: "Khu nghỉ", workspace: "Khu làm việc", meeting_room: "Phòng họp",
};

const scale = (b: Box) => MINIMAP_W / (b.x[1] - b.x[0]);

export const boundsOf = (zones: { x: number[]; z: number[] }[]): Box => ({
  x: [Math.min(...zones.map((z) => z.x[0])), Math.max(...zones.map((z) => z.x[1]))],
  z: [Math.min(...zones.map((z) => z.z[0])), Math.max(...zones.map((z) => z.z[1]))],
});

export const minimapHeight = (b: Box) => (b.z[1] - b.z[0]) * scale(b);

export const toMinimap = ([x, z]: [number, number], b: Box): [number, number] =>
  [(x - b.x[0]) * scale(b), (z - b.z[0]) * scale(b)];

export const fromMinimap = ([px, py]: [number, number], b: Box): [number, number] =>
  [px / scale(b) + b.x[0], py / scale(b) + b.z[0]];
