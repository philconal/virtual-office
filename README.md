# Virtual Office (moved)

> **This repo is archived.** Virtual Office now lives in three independent repos:
>
> | Repo | Contents |
> |---|---|
> | [virtual-office-backend](https://github.com/philconal/virtual-office-backend) | Spring Boot API + Python worker; production setup of the API host in `deploy/` (edge Caddy, Postgres, backups, `deploy.sh`); all docs in `docs/` (runbook, specs, plans, roadmap) |
> | [virtual-office-web](https://github.com/philconal/virtual-office-web) | browser app (React Three Fiber); its own Caddy + TLS and `deploy/` |
> | [virtual-office-kit](https://github.com/philconal/virtual-office-kit) | 3D office kit (Blender, CC0 assets); publishes `ghcr.io/philconal/vo-kit`, which the backend embeds and serves under `/kit` |
>
> Each repo builds, tests and deploys itself. Deploy and operations: `docs/runbook.md` in virtual-office-backend.
> Images are now `ghcr.io/philconal/vo-{backend,worker,web,kit}`; the old `virtual-office-*` packages are no longer updated.

Below is the README as it was at the time of the move.

---

## Office kit (Blender + Python)

Requires Blender 5.x (`brew install --cask blender`).

```bash
python3 blender/fetch_assets.py                                 # CC0 textures, plants, HDRI from Poly Haven -> blender/assets/
# blender/assets/ is committed (all CC0), including the Quaternius character pack, which has no direct
# download link. blender/out/ is committed too, so the kit is usable right after a clone.
blender -b -P blender/build_office.py                           # build office, export web GLBs + layout -> blender/out/
blender -b blender/out/office.blend -P blender/package_kit.py   # thumbnails, per-item .blend, catalog
```

Output in `blender/out/kit/`, served as-is under `/kit/` (`npm run dev` serves it from disk; in production it is its own
image, `blender/Dockerfile`, and the web app reads it from `VITE_KIT_URL`, default `/kit`). The web app depends on the
`layout.json`/`manifest.json` schema and the prop ids (`CH_Agent`, `CH_Robot`, seat ids): only add to them, never rename
or remove; a breaking change takes two deploys (kit adds the new field, web switches, then kit drops the old one).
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

A 3D office in the browser (`web/`, React Three Fiber) backed by a Java Spring Boot API (`backend/`, PostgreSQL).
After logging in you see three agents:

- **Conal Assistant** (robot): coordinates; hands sub-tasks to the others with its `delegate` tool.
- **Coding Agent**: reads files, read-only (`list_dir`, `grep`, `read_file`).
- **Research Agent**: web search.

Walk with WASD, orbit with the mouse, scroll to zoom; click an agent (or pick it in the list) and give it a task.
It walks to its desk while it works, back to the lounge when done; its messages and tool calls show in the panel.
Agents find their way around walls and furniture (A* on a 0.25 m grid, 1.2 m/s, `Walk` clip when the avatar has one, otherwise they slide). There is no dynamic avoidance: two agents heading for the same narrow spot walk through each other. A seat that is boxed in (changed layout) is not an error: the agent stops at the nearest free spot and logs a console warning.

Tasks queue in Postgres. The worker (`agent-runtime/`, Python + LangGraph) claims them and builds each agent from
its row in the `agents` table (model, prompt, tools); the Assistant's sub-tasks go through the same queue.

### Run with Docker Compose

```bash
cp .env.example .env
# Fill .env: POSTGRES_PASSWORD, JWT_SECRET and INTERNAL_TOKEN each get the output of `openssl rand -hex 32`;
# ADMIN_EMAIL and ADMIN_PASSWORD (>= 8 characters) are the login seeded on first start. WEB_PORT defaults to 5173.
docker compose up -d --build
```

Open http://localhost:5173 (or your `WEB_PORT`) and log in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`. Services:
`postgres` (data in the `pgdata` volume), `backend` on :8080, `worker` (runs the agents; reads this repo through a
read-only mount at `/workspace`), `web` (Vite dev server, proxies `/api` and `/ws` to the backend).
`docker compose down` stops everything and keeps the data.

Two backend instances (events and presence fan out through Postgres LISTEN/NOTIFY):
`API_URL=http://caddy:8080 docker compose --profile scale up --scale backend=2` (Caddy round-robins; also on :8090). `backend` publishes a host port from the range 8080-8089, so with one replica it is 8080 unless that port is taken; check `docker compose ps` if the host-side Vite dev server cannot reach it.

### Models

An agent's `model` column picks its LLM: `ollama:<name>`, `anthropic:<name>` or `demo` (scripted, no LLM, but it
still reads the real `README.md` and delegates). The seed puts every agent on `ollama:qwen3`, served by Ollama on
your machine (the app, or `ollama serve`):

```bash
ollama pull qwen3
```

`anthropic:*` models use the workspace's own key: the owner adds it under "Kết nối" (Anthropic API key, checked
against `GET /v1/models`). Without one the task fails with "Workspace chưa có API key Anthropic"; for local dev only,
`ALLOW_ENV_ANTHROPIC_KEY=true` lets the worker fall back to `ANTHROPIC_API_KEY` from `.env`. `web_search` (Research
Agent) needs an `anthropic:*` model; on Ollama its tasks fail with that error.

Usage is billed per workspace from the prices in `app.pricing` (`backend/src/main/resources/application.yml`, USD per
million tokens; a model missing there costs 0 and logs a warning). Once this month's spend reaches the workspace budget
(default 20 USD, owner edits it under "Chi phí"), `anthropic:*` tasks stay queued until the budget is raised or the
month rolls over (UTC); Ollama and `demo` tasks keep running.

Change models with SQL; the change applies to tasks created afterwards:

```bash
docker compose exec postgres psql -U postgres -d virtual_office -c "UPDATE agents SET model = 'demo'"   # no Ollama, no key
docker compose exec postgres psql -U postgres -d virtual_office -c "UPDATE agents SET model = 'ollama:qwen3'"
docker compose exec postgres psql -U postgres -d virtual_office -c "UPDATE agents SET model = 'anthropic:<model>' WHERE slug = 'research'"
```

Worker environment (set in `docker-compose.yml`, the optional ones come from `.env`): `BACKEND_URL`,
`INTERNAL_TOKEN`, `DATABASE_URL` (the same Postgres; LangGraph checkpoints live in schema `langgraph`),
`OLLAMA_BASE_URL` (default `http://host.docker.internal:11434`), `ANTHROPIC_API_KEY` + `ALLOW_ENV_ANTHROPIC_KEY` (optional, dev only), `WORKSPACE_ROOT`
(`/workspace`), `WORKER_CONCURRENCY` (default 4).

### GitHub tools and approvals

The backend stores GitHub tokens encrypted with `MASTER_KEY` (base64 of exactly 32 bytes; a wrong length stops it from
starting). Add it to `.env` before `docker compose up`:

```bash
MASTER_KEY=$(openssl rand -base64 32)
```

Create a fine-grained personal access token on GitHub (Settings → Developer settings → Fine-grained tokens), limited
to the repos the agents may touch, with **Contents: Read** and **Pull requests: Read and write**. Paste it under
"Kết nối" in the web sidebar; the list then shows the GitHub login and how many tools the connection offers. The token
is never sent back by the API.

Read-only GitHub tools run on their own. Tools with side effects (for example a PR review) pause the agent: it stands
at its desk and an approval card appears in its panel; "Phê duyệt" runs the tool, "Từ chối" (with an optional reason)
tells the agent it was rejected.

Web without Docker: `cd web && npm install && npm run dev` proxies to `http://localhost:8080` (override with `API_URL`).

Tests: `cd backend && mvn verify` (Testcontainers, needs Docker), `cd web && npm test`, `cd agent-runtime && uv run pytest`.

API (JSON, errors are `{"error": "..."}`; everything under `/api` except login needs `Authorization: Bearer <token>`):
`POST /api/auth/login {email, password}` (200 `{token, expiresAt}`, token valid 12 h; 401), `GET /api/me`,
`GET /api/agents`, `POST /api/agents/{id}/tasks {"text"}` (202 `{taskId}`; tasks queue, no 409 when busy),
`GET /api/tasks?agent=&limit=`, `WS /ws?token=<token>` (a `SNAPSHOT`, then events
`{eventId, type, agentId, taskId, ts, payload}`: `AGENT_STATUS_CHANGED`, `TASK_STARTED`, `AGENT_MESSAGE`,
`AGENT_TOOL_STARTED`, `AGENT_TOOL_COMPLETED`, `TASK_COMPLETED`, `TASK_FAILED`). The worker API lives under
`/internal` (header `X-Internal-Token`) and is not proxied by the web app.

### CI

One workflow per deployable part, each triggered only by changes under its own folder (push and pull request):
`backend.yml` (`backend/`), `worker.yml` (`agent-runtime/`), `web.yml` (`web/`), `kit.yml` (`blender/`: checks that
`manifest.json` parses and every prop in `layout.json` has its `.glb`, no Blender on CI), `edge.yml` (`deploy/`: shellcheck,
compose config, `caddy validate`). On `main`, after its test job passes, each pushes
`ghcr.io/philconal/virtual-office-<backend|worker|web|kit>` tagged with the commit SHA and `latest`, then deploys only that
service with `deploy/deploy.sh <service> <sha>` (see `docs/runbook.md`).

Production layout: `edge` (official `caddy:2` + `deploy/Caddyfile`: TLS, security headers, blocks `/internal/*`) routes
`/api`, `/ws`, `/actuator/health` to `backend`, `/kit/*` to `kit` and the rest to `web`. Running tags live in
`deploy/tags.env`; deploying one service leaves the others running.

Branch protection (set by hand): GitHub → Settings → Branches → rule for `main`. Do not add these path-filtered jobs as
required status checks: a pull request that does not touch a folder never gets that check, and GitHub waits for it forever.

## Licenses

Poly Haven assets (plants, vase, wood textures, HDRI): CC0. Quaternius characters (`CH_Agent` base body, hair): CC0.
`SM_*` props and the agent's clothes and clips are built by this project's scripts.
Skills in `.claude/skills/` come from arjun988/blender-skills (MIT, see `LICENSE-blender-skills`).
