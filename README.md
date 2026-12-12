# Virtual Office

[![edge](https://github.com/philconal/virtual-office/actions/workflows/edge.yml/badge.svg)](https://github.com/philconal/virtual-office/actions/workflows/edge.yml)

3D virtual office with AI agents. This repo holds the infrastructure: Docker Compose for dev, production compose, the
edge Caddy, deploy/backup/restore scripts and the design docs. The code lives in sibling repos:

| Repo | Contents | Image |
|---|---|---|
| [virtual-office](https://github.com/philconal/virtual-office) (this one) | `docker-compose.yml` (dev), `deploy/` (prod compose, edge `Caddyfile`, `deploy.sh`, backups), `docs/` | official `caddy:2`, `postgres:17-alpine` |
| [virtual-office-backend](https://github.com/philconal/virtual-office-backend) | `backend/` (Spring Boot API) + `agent-runtime/` (Python/LangGraph worker) | `virtual-office-backend`, `virtual-office-worker` |
| [virtual-office-web](https://github.com/philconal/virtual-office-web) | browser app (React Three Fiber) | `virtual-office-web` |
| [virtual-office-kit](https://github.com/philconal/virtual-office-kit) | 3D office kit (Blender scripts, CC0 assets, `out/kit`) | `virtual-office-kit` |

Images are `ghcr.io/philconal/<image>`. Agents, models, GitHub tools and the API are described in the backend repo;
the kit's files and schema in the kit repo.

## Clone all

Clone the four repos side by side; the dev compose and the web dev server find each other by these folder names.

```bash
mkdir virtual-office-all && cd virtual-office-all   # any parent folder
for r in virtual-office virtual-office-backend virtual-office-web virtual-office-kit; do
  git clone https://github.com/philconal/$r
done
cd virtual-office
```

## Run with Docker Compose

```bash
cp .env.example .env
# Fill .env: POSTGRES_PASSWORD, JWT_SECRET and INTERNAL_TOKEN each get the output of `openssl rand -hex 32`, MASTER_KEY
# the output of `openssl rand -base64 32`; ADMIN_EMAIL and ADMIN_PASSWORD (>= 8 characters) are the login seeded on
# first start. WEB_PORT defaults to 5173.
docker compose up -d --build
```

Open http://localhost:5173 (or your `WEB_PORT`) and log in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`. Services:
`postgres` (data in the `pgdata` volume), `backend` on :8080 (built from `../virtual-office-backend/backend`), `worker`
(built from `../virtual-office-backend/agent-runtime`; runs the agents and reads one repo through a read-only mount at
`/workspace`: this one by default, set `WORKSPACE_DIR=../virtual-office-backend` (or any path) in `.env` to point the
Coding Agent elsewhere; it refuses to read `.env` files), `web` (Vite dev server on `../virtual-office-web`, proxies
`/api` and `/ws` to the backend and serves `../virtual-office-kit/out/kit` under `/kit`).
`docker compose down` stops everything and keeps the data.

Two backend instances (events and presence fan out through Postgres LISTEN/NOTIFY):
`API_URL=http://caddy:8080 docker compose --profile scale up --scale backend=2` (Caddy round-robins; also on :8090). `backend` publishes a host port from the range 8080-8089, so with one replica it is 8080 unless that port is taken; check `docker compose ps` if the host-side Vite dev server cannot reach it.

Web without Docker: `cd ../virtual-office-web && npm install && npm run dev` (see that repo).

## CI and deploy

Each repo deploys its own services. On `main`, after its tests pass, a repo pushes its image tagged with the commit SHA
and `latest`, then calls this repo's reusable `deploy.yml`, which SSHes into the VPS, checks out this repo's latest
`main` and runs `deploy/deploy.sh <service> <sha>` for that one service. Here, `edge.yml` (`deploy/`: shellcheck,
compose config, `caddy validate`) deploys the edge Caddy.

Production layout: `edge` (official `caddy:2` + `deploy/Caddyfile`: TLS, security headers, blocks `/internal/*`) routes
`/api`, `/ws`, `/actuator/health` to `backend`, `/kit/*` to `kit` and the rest to `web`. Running tags live in
`deploy/tags.env`; deploying one service leaves the others running. Setup, GHCR package access and secrets per repo:
`docs/runbook.md`.

Branch protection (set by hand): GitHub → Settings → Branches → rule for `main`. Do not add path-filtered jobs (here
`edge`, in the backend repo `backend` and `worker`) as required status checks: a pull request that does not touch their
folder never gets that check, and GitHub waits for it forever.

## Licenses

The 3D assets (CC0) and the Blender skills (MIT) live in the kit repo; see its README.
