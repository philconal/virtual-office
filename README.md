# Virtual Office

3D virtual office with AI agents. Work in progress: office props are being built first.

## Office kit (Blender + Python)

Requires Blender 5.x (`brew install --cask blender`).

```bash
python3 blender/fetch_assets.py                                 # CC0 textures, plants, HDRI from Poly Haven -> blender/assets/
# blender/assets/ is committed (all CC0), including the Quaternius character pack, which has no direct
# download link. blender/out/ is committed too, so the kit is usable right after a clone.
blender -b -P blender/build_office.py                           # build office, export web GLBs + layout -> blender/out/
blender -b blender/out/office.blend -P blender/package_kit.py   # thumbnails, per-item .blend, catalog
```

Output in `blender/out/kit/` (the web app serves this folder as-is):
- `items/<id>/<id>.glb`: one prop, Draco meshes + WebP textures, origin where it touches the floor (wall items: their back).
- `items/<id>/<id>.blend`: the same prop alone, textures packed, to edit in Blender.
- `items/<id>/thumbnail.png`, `items/<id>/info.json`: size (m), tris, materials, front side, source, license.
- `manifest.json`: every item's info; `catalog.html`: open it to browse the kit; `preview.png`: the full office.
- `layout.json` (three.js Y-up, metres, radians):
  - `instances`: `{prop, position, rotationY}` for every placed prop, plus `shell`: the room GLB.
  - `seats`: `{id, zone, instance, position, rotationY}`: the avatar transform for sitting there: feet on the floor under the seat centre, ready for the `Sit_*` clips.
  - `zones`: `{name: {x: [min, max], z: [min, max]}}`: lounge, reception, workspace, meeting_room.
  - `walls`: the same boxes for the outer walls and the meeting-room glass (with its door gap), for walking collision.

Also in `blender/out/`: `office.blend` (whole scene) and `preview_office.png`.

### Using it in React Three Fiber

```tsx
import { useGLTF } from "@react-three/drei";
import layout from "./office/layout.json";

const url = (id: string) => `/office/items/${id}/${id}.glb`;

function Prop({ id, ...props }: { id: string } & JSX.IntrinsicElements["group"]) {
  const { scene } = useGLTF(url(id)); // drei decodes Draco by default
  return <primitive object={scene.clone()} {...props} />;
}

export function Office() {
  return (
    <>
      <Prop id={layout.shell} />
      {layout.instances.map((e, i) => (
        <Prop key={i} id={e.prop} position={e.position as [number, number, number]} rotation-y={e.rotationY} />
      ))}
    </>
  );
}

// Agent avatar: CH_Agent.glb is skinned (Unreal-mannequin skeleton) with looping clips
// Idle, Sit_Idle (lounge/meeting) and Sit_Typing (workstation seats).
import { useAnimations } from "@react-three/drei";
import { useEffect, useMemo } from "react";
import { SkeletonUtils } from "three-stdlib";

export function Agent({ seatId, clip }: { seatId: string; clip: "Idle" | "Sit_Idle" | "Sit_Typing" }) {
  const { scene, animations } = useGLTF(url("CH_Agent"));
  const avatar = useMemo(() => SkeletonUtils.clone(scene), [scene]); // skinned: plain clone() breaks bones
  const { actions } = useAnimations(animations, avatar);
  useEffect(() => { actions[clip]?.reset().fadeIn(0.3).play(); return () => { actions[clip]?.fadeOut(0.3); }; }, [clip]);
  const s = layout.seats.find((s) => s.id === seatId)!;
  return <primitive object={avatar} position={s.position} rotation-y={s.rotationY} />;
}
// Zone of a point: Object.entries(layout.zones).find(([, z]) => x >= z.x[0] && x <= z.x[1] && zz >= z.z[0] && zz <= z.z[1])
```

## Web app + AI agents

A 3D office in the browser (`web/`, React Three Fiber) where three Claude agents built with LangGraph
(`agent-runtime/`, Python + FastAPI) sit, work and answer you:

- **Conal Assistant** (robot): coordinates; hands sub-tasks to the others with its `delegate` tool.
- **Coding Agent**: reads files in `WORKSPACE_ROOT`, read-only (`list_dir`, `grep`, `read_file`).
- **Research Agent**: Claude's web search.

Walk with WASD, orbit with the mouse, scroll to zoom; click an agent (or pick it in the list) and give it a task.
It walks to its desk while it works, back to the lounge when done; its messages and tool calls show in the panel.

```bash
# 1. agent runtime (needs uv: brew install uv)
cd agent-runtime
cp .env.example .env          # set ANTHROPIC_API_KEY, optionally WORKSPACE_ROOT
uv run --env-file .env uvicorn agent_runtime.app:build --factory --port 8000

# 2. web (Node 20+), in another terminal
cd web && npm install && npm run dev    # http://localhost:5173, proxies /api and /ws to :8000
```

No API credits yet? Start the runtime with `AGENT_DEMO=1 uv run uvicorn agent_runtime.app:build --factory --port 8000`:
scripted agents (Coding really reads README.md, Assistant really delegates) drive the same office, for free.

Tests: `cd agent-runtime && uv run pytest`, `cd web && npm test`.

Runtime API: `GET /api/agents`, `POST /api/agents/{id}/tasks {"text"}` (202; 404 unknown agent, 409 busy),
`GET /api/tasks?agent=`, `WS /ws` (a `SNAPSHOT`, then events `{eventId, type, agentId, taskId, ts, payload}`:
`AGENT_STATUS_CHANGED`, `TASK_STARTED`, `AGENT_MESSAGE`, `AGENT_TOOL_STARTED`, `AGENT_TOOL_COMPLETED`,
`TASK_COMPLETED`, `TASK_FAILED`). Task history and each agent's conversation live in `agent-runtime/data/` (SQLite).

## Licenses

Poly Haven assets (plants, vase, wood textures, HDRI): CC0. Quaternius characters (`CH_Agent` base body, hair): CC0.
`SM_*` props and the agent's clothes and clips are built by this project's scripts.
Skills in `.claude/skills/` come from arjun988/blender-skills (MIT, see `LICENSE-blender-skills`).
