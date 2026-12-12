// The 3D office: Blender kit props, the walking player and the agent avatars.
import { Environment, Html, OrbitControls, useAnimations, useGLTF } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { Component, createContext, use, useContext, useEffect, useMemo, useRef, type MutableRefObject, type ReactNode } from "react";
import { Group, Object3D, Vector3 } from "three";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import type { GLTFLoader, OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { SkeletonUtils } from "three-stdlib";
import { assetUrl, detectKtx2, disableKtx2, type KitItem } from "./assets";
import { avatarId, tintShirt } from "./avatar";
import { move, type Box } from "./collision";
import { ZONE_LABEL } from "./minimap";
import { findPath, nearestFree, type Grid } from "./navgrid";
import { STATUS_LABEL, type AgentView, type Seat } from "./officeState";

export type Layout = {
  shell: string;
  zones: Record<string, { x: number[]; z: number[] }>;
  walls: { x: number[]; z: number[] }[];
  seats: Seat[];
  instances: { prop: string; position: number[]; rotationY: number }[];
};

export type Positions = Record<string, [number, number]>;
export type WalkTo = (p: [number, number]) => void;

export const KitItems = createContext<Record<string, KitItem>>({});
let ktx2Loader: KTX2Loader | undefined;
let ktx2Ready: Promise<boolean> | undefined;

function useKitGLTF(id: string) {
  const gl = useThree((s) => s.gl);
  const item = useContext(KitItems)[id] ?? { glb: `items/${id}/${id}.glb` };
  const loader = (ktx2Loader ??= new KTX2Loader().detectSupport(gl));
  ktx2Ready ??= detectKtx2(gl)
    ? loader.init().then(() => true, () => {
      disableKtx2();
      return false;
    })
    : Promise.resolve(false);
  const ktx2 = use(ktx2Ready) && detectKtx2(gl);
  return useGLTF(assetUrl(item, ktx2), true, true, (l: GLTFLoader) => l.setKTX2Loader(loader as never));
}

export class KitBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: !disableKtx2() };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function Preload({ id }: { id: string }) {
  useKitGLTF(id);
  return null;
}

const SPEED = 2.2; // m/s
const RADIUS = 0.25;
const WALK_SPEED = 1.2;
type Pt = [number, number];
const UP = new Vector3(0, 1, 0);

function Prop({ id, position, rotationY }: { id: string; position: number[]; rotationY: number }) {
  const { scene } = useKitGLTF(id); // drei decodes the kit's Draco meshes
  const copy = useMemo(() => scene.clone(), [scene]);
  return <primitive object={copy} position={position} rotation-y={rotationY} />;
}

const CEILING = ["Ceiling", "CofferTop", "AcousticPanel", "Reveal", "LedLine", "Spot", "Downlight", "Soffit", "Diffuser"];
const CEILING_Y = 3.0;

/** The room shell with a cutaway: a wall (or the ceiling) between the camera and the room is hidden. */
function Shell({ id, room }: { id: string; room: Box }) {
  const { scene } = useKitGLTF(id);
  const parts = useMemo(() => {
    const named = (test: (n: string) => boolean) => {
      const found: Object3D[] = [];
      scene.traverse((o) => { if (o !== scene && test(o.name)) found.push(o); });
      return found;
    };
    return {
      ceiling: named((n) => CEILING.some((c) => n.startsWith(c))),
      front: named((n) => n.startsWith("FrontWall")),
      back: named((n) => n.startsWith("BackWall")),
      right: named((n) => n.startsWith("RightWall")),
    };
  }, [scene]);
  useFrame(({ camera: { position: p } }) => {
    const show = (objs: Object3D[], visible: boolean) => objs.forEach((o) => { o.visible = visible; });
    show(parts.ceiling, p.y < CEILING_Y);
    show(parts.front, p.z < room.z[1]);
    show(parts.back, p.z > room.z[0]);
    show(parts.right, p.x < room.x[1]);
  });
  return <primitive object={scene} />;
}

export function Office({ layout, room }: { layout: Layout; room: Box }) {
  return (
    <>
      <Shell id={layout.shell} room={room} />
      <Preload id="CH_Robot" />
      {Object.entries(layout.zones).map(([k, z]) => (
        <Html key={k} position={[(z.x[0] + z.x[1]) / 2, 0.05, (z.z[0] + z.z[1]) / 2]} center distanceFactor={9} className="zone-label">
          {ZONE_LABEL[k] ?? k}
        </Html>
      ))}
      {layout.instances.map((e, i) => <Prop key={i} id={e.prop} position={e.position} rotationY={e.rotationY} />)}
      <Environment preset="apartment" environmentIntensity={0.6} />
      <hemisphereLight args={["#fff6ea", "#8a8580", 0.6]} />
      <directionalLight position={[-12, 8, -3]} intensity={1.6} color="#ffe9cc" />
    </>
  );
}

/** A skinned clone of CH_Agent or CH_Robot playing one clip at a time (plain clone() breaks the bones). */
export function useAvatar(clipFor: () => string, look: { avatar: "human" | "robot"; avatarColor?: string } = { avatar: "human" }) {
  const { scene, animations } = useKitGLTF(avatarId(look));
  const { avatarColor } = look;
  const avatar = useMemo(() => {
    const a = SkeletonUtils.clone(scene);
    if (avatarColor) tintShirt(a, avatarColor);
    return a;
  }, [scene, avatarColor]);
  const { actions } = useAnimations(animations, avatar);
  const playing = useRef({ clip: "", root: avatar });
  useFrame(() => {
    const wanted = clipFor(), clip = actions[wanted] ? wanted : "Idle", was = playing.current;
    // a new clone (hot reload, robot toggle) needs its clip started again, or it stands in a T-pose
    if ((clip === was.clip && was.root === avatar) || !actions[clip]) return;
    if (was.root === avatar) actions[was.clip]?.fadeOut(0.3);
    actions[clip]!.reset().fadeIn(0.3).play();
    playing.current = { clip, root: avatar };
  });
  return avatar;
}

function useKeys() {
  const keys = useRef(new Set<string>());
  useEffect(() => {
    const typing = (e: KeyboardEvent) => e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    const down = (e: KeyboardEvent) => { if (!typing(e)) keys.current.add(e.code); };
    const up = (e: KeyboardEvent) => keys.current.delete(e.code);
    const clear = () => keys.current.clear();
    addEventListener("keydown", down);
    addEventListener("keyup", up);
    addEventListener("blur", clear);
    return () => { removeEventListener("keydown", down); removeEventListener("keyup", up); removeEventListener("blur", clear); };
  }, []);
  return keys;
}

/** Third-person player: WASD relative to the camera, mouse orbits, wheel zooms (walls in the way are cut away). */
export function Player({ boxes, grid, spawn, positions, walkRef, onMove }: {
  boxes: Box[]; grid: Grid; spawn: [number, number]; positions: MutableRefObject<Positions>; walkRef: MutableRefObject<WalkTo | null>;
  onMove?: (pose: { x: number; z: number; rotY: number }) => void;
}) {
  const body = useRef<Group>(null!);
  const controls = useRef<OrbitControlsImpl>(null!);
  const keys = useKeys();
  const { camera } = useThree();
  const moving = useRef(false);
  const goal = useRef<Pt[]>([]);
  useEffect(() => {
    walkRef.current = (p) => {
      const from: Pt = [body.current.position.x, body.current.position.z];
      goal.current = findPath(grid, from, p, [from])?.slice(1) ?? [p];
    };
    return () => { walkRef.current = null; };
  }, [walkRef, grid]);
  const avatar = useAvatar(() => "Idle"); // shortcut: no walk clip in the kit yet, so the player glides
  const fwd = useMemo(() => new Vector3(), []), right = useMemo(() => new Vector3(), []), v = useMemo(() => new Vector3(), []);

  useEffect(() => {
    camera.position.set(spawn[0] + 0.5, 2.3, spawn[1] + 3);
    controls.current.target.set(spawn[0], 1.2, spawn[1]);
    positions.current.player = spawn;
    onMove?.({ x: spawn[0], z: spawn[1], rotY: 0 });
  }, [camera, spawn]);

  useFrame((_, dt) => {
    const k = keys.current, g = body.current;
    camera.getWorldDirection(fwd).setY(0).normalize();
    right.crossVectors(fwd, UP);
    v.set(0, 0, 0);
    if (k.has("KeyW") || k.has("ArrowUp")) v.add(fwd);
    if (k.has("KeyS") || k.has("ArrowDown")) v.sub(fwd);
    if (k.has("KeyD") || k.has("ArrowRight")) v.add(right);
    if (k.has("KeyA") || k.has("ArrowLeft")) v.sub(right);
    positions.current.player = [g.position.x, g.position.z];
    if (v.lengthSq() > 0) goal.current = [];
    else if (goal.current.length) {
      const dx = goal.current[0][0] - g.position.x, dz = goal.current[0][1] - g.position.z;
      if (Math.hypot(dx, dz) < 0.15) goal.current.shift();
      else v.set(dx, 0, dz);
    }
    moving.current = v.lengthSq() > 0;
    if (!moving.current) return;
    v.normalize().multiplyScalar(SPEED * Math.min(dt, 0.1));
    const [x, z] = move([g.position.x, g.position.z], [v.x, v.z], RADIUS, boxes);
    if (goal.current.length && Math.hypot(x - g.position.x, z - g.position.z) < 1e-4) goal.current = [];
    camera.position.x += x - g.position.x;
    camera.position.z += z - g.position.z;
    g.position.set(x, 0, z);
    g.rotation.y = Math.atan2(v.x, v.z); // the avatar's front is +Z
    controls.current.target.set(x, 1.2, z);
    onMove?.({ x, z, rotY: g.rotation.y });
  });

  return (
    <>
      <group ref={body} position={[spawn[0], 0, spawn[1]]}>
        <primitive object={avatar} />
        <Html position={[0, 2.05, 0]} center distanceFactor={5} className="tag">Bạn</Html>
      </group>
      <OrbitControls ref={controls} makeDefault enablePan={false} minDistance={1.5} maxDistance={9}
        minPolarAngle={0.15} maxPolarAngle={1.5} />
    </>
  );
}

/** An agent: walks a path around the furniture to its desk when working (stands there while waiting for approval) and to the lounge when idle; click to select. */
export function AgentAvatar({ agent, seat, stand, grid, selected, onSelect, positions }: {
  agent: AgentView; seat: Seat | undefined; stand: Pt; grid: Grid; selected: boolean; onSelect: (id: string) => void;
  positions: MutableRefObject<Positions>;
}) {
  const g = useRef<Group>(null!);
  const spot = seat ?? { position: [stand[0], 0, stand[1]], rotationY: 0 };
  const arrived = useRef(false), walking = useRef(false);
  const route = useRef<{ to: Pt; pts: Pt[] }>({ to: [spot.position[0], spot.position[2]], pts: [] });
  const avatar = useAvatar(
    () => (walking.current ? "Walk" : !arrived.current || !seat || agent.status === "waiting" ? "Idle" : agent.status === "working" ? "Sit_Typing" : "Sit_Idle"),
    agent,
  );
  const start = useRef(spot.position); // first frame: appear seated, no walk

  useEffect(() => () => { delete positions.current[agent.id]; }, [positions, agent.id]);

  useFrame((_, dt) => {
    const p = g.current.position, [tx, , tz] = spot.position, r = route.current;
    positions.current[agent.id] = [p.x, p.z];
    if (r.to[0] !== tx || r.to[1] !== tz) {
      const from: Pt = [p.x, p.z], to: Pt = [tx, tz];
      let pts = findPath(grid, from, to, [from, to]);
      if (!pts) {
        console.warn(`agent ${agent.id}: no path to (${tx.toFixed(2)}, ${tz.toFixed(2)}), standing at the nearest free spot`);
        pts = findPath(grid, from, nearestFree(grid, to), [from]) ?? [from];
      }
      route.current = { to, pts: pts.slice(1) };
    }
    const next = route.current.pts[0];
    walking.current = !!next;
    if (next) {
      const d = Math.hypot(next[0] - p.x, next[1] - p.z), step = WALK_SPEED * Math.min(dt, 0.1);
      g.current.rotation.y = Math.atan2(next[0] - p.x, next[1] - p.z);
      if (d <= step) { p.x = next[0]; p.z = next[1]; route.current.pts.shift(); }
      else { p.x += ((next[0] - p.x) * step) / d; p.z += ((next[1] - p.z) * step) / d; }
    }
    arrived.current = !route.current.pts.length && Math.hypot(tx - p.x, tz - p.z) < 0.02;
    if (arrived.current) {
      p.set(tx, spot.position[1], tz);
      g.current.rotation.y = spot.rotationY;
    }
  });

  return (
    <group ref={g} position={start.current as [number, number, number]} rotation-y={spot.rotationY}
      onClick={(e) => { e.stopPropagation(); onSelect(agent.id); }}>
      <primitive object={avatar} />
      <Html position={[0, 2.05, 0]} center distanceFactor={5} className={`tag ${selected ? "selected" : ""}`}>
        <span className={`dot ${agent.status}`} role="img" aria-label={STATUS_LABEL[agent.status]} /> {agent.name}
      </Html>
    </group>
  );
}
