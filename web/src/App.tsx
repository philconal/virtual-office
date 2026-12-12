import { Canvas } from "@react-three/fiber";
import { type Dispatch, Suspense, type FormEvent, useEffect, useReducer, useRef, useState } from "react";
import {
  connectEvents, createConnection, getAgents, getConnections, getEvents, getJSON, getPendingApprovals, login, sendTask,
  TOKEN_KEY, type Connection,
} from "./api";
import { boxesFromLayout, type Box } from "./collision";
import { buildGrid, type Grid } from "./navgrid";
import { AgentPanel } from "./AgentPanel";
import { Builder } from "./Builder";
import { reduce, seatFor, STATUS_LABEL, withApprovals, type Agent, type Approval, type OfficeEvent, type Seat, type State } from "./officeState";
import { boundsOf } from "./minimap";
import { Minimap } from "./MinimapView";
import { AgentAvatar, Office, Player, type Layout, type Positions, type WalkTo } from "./Scene";
import { Timeline } from "./TimelineView";
import { mergeFeed } from "./timeline";
import "./ui.css";

type Action = { kind: "agents"; agents: Agent[] } | { kind: "approvals"; approvals: Approval[] } | { kind: "event"; e: OfficeEvent };

function office(s: State | null, a: Action): State | null {
  if (a.kind === "agents") // keep the log across reconnects
    return { agents: Object.fromEntries(a.agents.map((x) => [x.id, { log: [], pendingApproval: null, ...s?.agents[x.id], ...x }])) };
  if (a.kind === "approvals") return s && withApprovals(s, a.approvals);
  return s && reduce(s, a.e);
}

const loadApprovals = (dispatch: Dispatch<Action>) =>
  getPendingApprovals().then((approvals) => dispatch({ kind: "approvals", approvals }), () => {});

type Kit = { layout: Layout; boxes: Box[]; grid: Grid; room: Box; spawn: [number, number] };

async function loadKit(): Promise<Kit> {
  const [layout, manifest] = await Promise.all([
    getJSON<Layout>("/layout.json"),
    getJSON<{ items: { id: string; size_m: { x: number; y: number; z: number } }[] }>("/manifest.json"),
  ]);
  const room = boundsOf(Object.values(layout.zones));
  const r = layout.zones.reception;
  return {
    layout, boxes: boxesFromLayout(layout, manifest.items), grid: buildGrid(layout, Object.fromEntries(manifest.items.map((i) => [i.id, i]))),
    room, spawn: [(r.x[0] + r.x[1]) / 2, (r.z[0] + r.z[1]) / 2] };
}

export function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY));
  useEffect(() => {
    const out = () => setToken(null);
    window.addEventListener("vo:logout", out);
    return () => window.removeEventListener("vo:logout", out);
  }, []);
  return token ? <OfficeView token={token} /> : <Login onLogin={() => setToken(localStorage.getItem(TOKEN_KEY))} />;
}

function Login({ onLogin }: { onLogin: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSending(true);
    setError("");
    try {
      await login(email, password);
      onLogin();
    } catch (err) {
      setError((err as Error).message);
      setSending(false);
    }
  };

  return (
    <div className="app">
      <form className="hud login" onSubmit={submit}>
        <div className="title">Virtual Office</div>
        <input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <input type="password" placeholder="Mật khẩu" value={password} onChange={(e) => setPassword(e.target.value)} required />
        {error && <div className="error">{error}</div>}
        <button className="send" disabled={sending}>Đăng nhập</button>
      </form>
    </div>
  );
}

function OfficeView({ token }: { token: string }) {
  const [kit, setKit] = useState<Kit | null>(null);
  const [kitError, setKitError] = useState("");
  const [state, dispatch] = useReducer(office, null);
  const [online, setOnline] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<"office" | "builder">("office");
  const [editing, setEditing] = useState<string | null>(null);
  const [feed, setFeed] = useState<OfficeEvent[]>([]);
  const positions = useRef<Positions>({});
  const walkRef = useRef<WalkTo | null>(null);
  const openBuilder = (slug: string | null) => { setEditing(slug); setView("builder"); };

  useEffect(() => { loadKit().then(setKit, (e) => setKitError(String(e))); }, []);
  useEffect(() => connectEvents(
    token,
    (e) => { dispatch({ kind: "event", e }); setFeed((f) => mergeFeed(f, [e])); },
    (open) => {
      setOnline(open);
      if (open) getEvents(50).then((events) => setFeed((f) => mergeFeed(f, events)), () => {});
      if (open) getAgents().then((agents) => { dispatch({ kind: "agents", agents }); loadApprovals(dispatch); }, () => {});
    },
  ), [token]);

  const agents = state ? Object.values(state.agents) : [];
  const current = selected && state ? state.agents[selected] : null;
  const taken = new Set<string>();
  const seatOf: Record<string, Seat | undefined> = {};
  for (const a of [...agents].sort((x, y) => x.id.localeCompare(y.id))) {
    const seat = kit ? seatFor(a, a.status, kit.layout.seats, taken) : undefined;
    if (seat) taken.add(seat.id);
    seatOf[a.id] = seat;
  }

  if (view === "builder")
    return (
      <div className="app">
        <Builder key={editing ?? ""} slug={editing} agents={agents} seats={kit?.layout.seats ?? []} onClose={() => setView("office")} />
      </div>
    );

  return (
    <div className="app">
      <Canvas camera={{ fov: 55, near: 0.05, far: 80 }} dpr={[1, 2]}>
        <Suspense fallback={null}>
          {kit && (
            <>
              <Office layout={kit.layout} room={kit.room} />
              <Player boxes={kit.boxes} grid={kit.grid} spawn={kit.spawn} positions={positions} walkRef={walkRef} />
              {agents.map((a) => (
                <AgentAvatar key={a.id} agent={a} seat={seatOf[a.id]} stand={kit.spawn} grid={kit.grid}
                  selected={a.id === selected} onSelect={setSelected} positions={positions} />
              ))}
            </>
          )}
        </Suspense>
      </Canvas>

      <div className="hud top-left">
        <div className="title">Virtual Office <span className={`dot ${online ? "online" : "offline"}`} /></div>
        {kitError && <div className="error">Không tải được kit 3D: {kitError}</div>}
        {!online && <div className="muted">Chưa kết nối backend…</div>}
        {agents.map((a) => (
          <button key={a.id} className={`agent-row ${a.id === selected ? "selected" : ""}`} onClick={() => setSelected(a.id)}>
            <span className={`dot ${a.status}`} /> {a.name} <span className="muted">· {STATUS_LABEL[a.status]}</span>
          </button>
        ))}
        <button className="send" onClick={() => openBuilder(null)}>+ Agent mới</button>
        <Connections />
        <div className="muted hint">WASD: đi · chuột: xoay · cuộn: zoom · click agent: giao việc</div>
      </div>

      <Timeline feed={feed} names={Object.fromEntries(agents.map((a) => [a.id, a.name]))} onSelect={setSelected} />
      {kit && <Minimap layout={kit.layout} bounds={kit.room} positions={positions} selected={selected} shifted={!!current}
        onGo={(p) => walkRef.current?.(p)} />}

      {current && <AgentPanel key={current.id} agent={current} online={online} onClose={() => setSelected(null)}
        onRefresh={() => loadApprovals(dispatch)} onEdit={() => openBuilder(current.id)} />}
    </div>
  );
}

function Connections() {
  const [list, setList] = useState<Connection[]>([]);
  const [name, setName] = useState("");
  const [pat, setPat] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const reload = () => getConnections().then(setList, () => {});
  useEffect(() => { reload(); }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSending(true);
    setError("");
    try {
      await createConnection({ name: name.trim(), token: pat.trim() });
      setName("");
      setPat("");
      reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <form className="connections" onSubmit={submit}>
      <div className="section">Kết nối</div>
      {list.length === 0 && <div className="muted">Chưa có kết nối nào.</div>}
      {list.map((c) => (
        <div key={c.id}>{c.name} <span className="muted">· {c.meta.login} · {c.toolCount} tool</span></div>
      ))}
      <input placeholder="Tên kết nối" aria-label="Tên kết nối" value={name} onChange={(e) => setName(e.target.value)} required />
      <input type="password" placeholder="GitHub token (PAT)" aria-label="Mã truy cập GitHub (PAT)" autoComplete="off" value={pat}
        onChange={(e) => setPat(e.target.value)} required />
      {error && <div className="error">{error}</div>}
      <button className="send" disabled={sending}>Thêm kết nối GitHub</button>
    </form>
  );
}
