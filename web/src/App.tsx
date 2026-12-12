import { Canvas } from "@react-three/fiber";
import { Suspense, type FormEvent, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { connectEvents, getAgents, getJSON, login, sendTask, TOKEN_KEY } from "./api";
import { boxesFromLayout, type Box } from "./collision";
import { initState, reduce, type Agent, type OfficeEvent, type State } from "./officeState";
import { AgentAvatar, Office, Player, type Layout } from "./Scene";
import "./ui.css";

type Action = { kind: "agents"; agents: Agent[] } | { kind: "event"; e: OfficeEvent };

function office(s: State | null, a: Action): State | null {
  if (a.kind === "agents") return s ?? initState(a.agents); // keep the log across reconnects
  return s && reduce(s, a.e);
}

type Kit = { layout: Layout; boxes: Box[]; room: Box; spawn: [number, number] };

async function loadKit(): Promise<Kit> {
  const [layout, manifest] = await Promise.all([
    getJSON<Layout>("/layout.json"),
    getJSON<{ items: { id: string; size_m: { x: number; y: number; z: number } }[] }>("/manifest.json"),
  ]);
  const zones = Object.values(layout.zones);
  const room: Box = {
    x: [Math.min(...zones.map((z) => z.x[0])), Math.max(...zones.map((z) => z.x[1]))],
    z: [Math.min(...zones.map((z) => z.z[0])), Math.max(...zones.map((z) => z.z[1]))],
  };
  const r = layout.zones.reception;
  return { layout, boxes: boxesFromLayout(layout, manifest.items), room, spawn: [(r.x[0] + r.x[1]) / 2, (r.z[0] + r.z[1]) / 2] };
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

  useEffect(() => { loadKit().then(setKit, (e) => setKitError(String(e))); }, []);
  useEffect(() => connectEvents(
    token,
    (e) => dispatch({ kind: "event", e }),
    (open) => {
      setOnline(open);
      if (open) getAgents().then((agents) => dispatch({ kind: "agents", agents }), () => {});
    },
  ), [token]);

  const agents = state ? Object.values(state.agents) : [];
  const current = selected && state ? state.agents[selected] : null;

  return (
    <div className="app">
      <Canvas camera={{ fov: 55, near: 0.05, far: 80 }} dpr={[1, 2]}>
        <Suspense fallback={null}>
          {kit && (
            <>
              <Office layout={kit.layout} room={kit.room} />
              <Player boxes={kit.boxes} spawn={kit.spawn} />
              {agents.map((a, i) => (
                <AgentAvatar key={a.id} agent={a} index={i} seats={kit.layout.seats}
                  selected={a.id === selected} onSelect={setSelected} />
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
            <span className={`dot ${a.status}`} /> {a.name} <span className="muted">· {a.status === "working" ? "đang làm" : "rảnh"}</span>
          </button>
        ))}
        <div className="muted hint">WASD: đi · chuột: xoay · cuộn: zoom · click agent: giao việc</div>
      </div>

      {current && <AgentPanel key={current.id} agent={current} onClose={() => setSelected(null)} />}
    </div>
  );
}

function AgentPanel({ agent, onClose }: { agent: State["agents"][string]; onClose: () => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  // braces matter: scrollIntoView returns a Promise in recent Chrome, which React would call as cleanup
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth" }); }, [agent.log.length]);

  const submit = async () => {
    if (!text.trim()) return;
    setSending(true);
    setError("");
    try {
      await sendTask(agent.id, text.trim());
      setText("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };
  const busy = agent.status === "working";
  const log = useMemo(() => agent.log.slice(-200), [agent.log]);

  return (
    <div className="hud panel">
      <div className="panel-head">
        <div>
          <div className="title">{agent.avatar === "robot" ? "🤖" : "🧑‍💻"} {agent.name}</div>
          <div className="muted">{agent.role}</div>
        </div>
        <button className="close" onClick={onClose} aria-label="Đóng">×</button>
      </div>
      <div className="log">
        {log.length === 0 && <div className="muted">Chưa có việc nào. Giao việc ở ô bên dưới.</div>}
        {log.map((l, i) => <div key={i} className={`entry ${l.kind}`}>{l.kind === "tool" ? `🔧 ${l.text}` : l.text}</div>)}
        {busy && <div className="muted">⏳ đang làm việc…</div>}
        <div ref={end} />
      </div>
      {error && <div className="error">{error}</div>}
      <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={`Giao việc cho ${agent.name}…`}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(); }} rows={3} />
      <button className="send" disabled={sending || busy || !text.trim()} onClick={submit}>
        {busy ? "Đang bận" : "Giao việc (⌘↵)"}
      </button>
    </div>
  );
}
