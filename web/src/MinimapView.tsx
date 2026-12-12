import { useEffect, useState, type MutableRefObject } from "react";
import type { Box } from "./collision";
import { fromMinimap, MINIMAP_W, minimapHeight, toMinimap, ZONE_LABEL } from "./minimap";
import type { Layout, Positions } from "./Scene";

export function Minimap({ layout, bounds, positions, selected, shifted, onGo }: {
  layout: Layout; bounds: Box; positions: MutableRefObject<Positions>; selected: string | null; shifted: boolean;
  onGo: (p: [number, number]) => void;
}) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(t);
  }, []);
  const h = minimapHeight(bounds);
  const rect = (b: { x: number[]; z: number[] }) => {
    const [x, y] = toMinimap([b.x[0], b.z[0]], bounds), [x2, y2] = toMinimap([b.x[1], b.z[1]], bounds);
    return { x, y, width: x2 - x, height: y2 - y };
  };
  const go = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (e.detail === 0) {
      const p = selected && positions.current[selected];
      if (p) onGo(p);
      return;
    }
    const r = e.currentTarget.getElementsByTagName("svg")[0].getBoundingClientRect();
    onGo(fromMinimap([(e.clientX - r.left) * (MINIMAP_W / r.width), (e.clientY - r.top) * (h / r.height)], bounds));
  };

  return (
    <button className={`hud minimap ${shifted ? "shifted" : ""}`} aria-label="Bản đồ văn phòng, bấm để đi tới vị trí; phím Enter đi tới agent đang chọn" onClick={go}>
      <svg viewBox={`0 0 ${MINIMAP_W} ${h}`} width={MINIMAP_W} height={h} aria-hidden="true">
        {Object.entries(layout.zones).map(([k, z]) => {
          const r = rect(z);
          return (
            <g key={k}>
              <rect {...r} className="zone" />
              <text x={r.x + r.width / 2} y={r.y + r.height / 2} className="zone-name">{ZONE_LABEL[k] ?? k}</text>
            </g>
          );
        })}
        {layout.walls.map((w, i) => <rect key={i} {...rect(w)} className="wall" />)}
        {Object.entries(positions.current).map(([id, p]) => {
          const [cx, cy] = toMinimap(p, bounds);
          return <circle key={id} cx={cx} cy={cy} r={id === "player" ? 4 : 3.5} className={`pin ${id === "player" ? "me" : ""} ${id === selected ? "sel" : ""}`} />;
        })}
      </svg>
    </button>
  );
}
