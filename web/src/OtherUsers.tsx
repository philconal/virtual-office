import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type { Group } from "three";
import { interpolate, PRESENCE_MS, type Pose, type PresenceFeed, type PresenceUser } from "./presence";
import { useAvatar } from "./Scene";

function OtherUser({ user }: { user: PresenceUser }) {
  const g = useRef<Group>(null!);
  const leg = useRef({ from: { x: user.x, z: user.z, rotY: user.rotY } as Pose, to: user as Pose, at: performance.now() });
  const avatar = useAvatar(() => "Idle", { avatar: "human", avatarColor: user.avatarColor });
  useEffect(() => {
    const now = performance.now(), l = leg.current;
    leg.current = { from: interpolate(l.from, l.to, (now - l.at) / PRESENCE_MS), to: user, at: now };
  }, [user]);
  useFrame(() => {
    const l = leg.current, p = interpolate(l.from, l.to, (performance.now() - l.at) / PRESENCE_MS);
    g.current.position.set(p.x, 0, p.z);
    g.current.rotation.y = p.rotY;
  });
  return (
    <group ref={g} position={[user.x, 0, user.z]}>
      <primitive object={avatar} />
      <Html position={[0, 2.05, 0]} center distanceFactor={5} className="tag">{user.displayName}</Html>
    </group>
  );
}

export function OtherUsers({ feed }: { feed: MutableRefObject<PresenceFeed> }) {
  const [users, setUsers] = useState(feed.current.users);
  useEffect(() => {
    feed.current.notify = () => setUsers(feed.current.users);
    setUsers(feed.current.users);
    return () => { feed.current.notify = null; };
  }, [feed]);
  return <>{Object.values(users).map((u) => <OtherUser key={u.userId} user={u} />)}</>;
}
