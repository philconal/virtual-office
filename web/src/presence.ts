import type { OfficeEvent } from "./officeState";

export type PresenceUser = { userId: string; displayName: string; avatarColor: string; x: number; z: number; rotY: number };
export type Pose = { x: number; z: number; rotY: number };
export const PRESENCE_MS = 100;

export function throttle10Hz<T>(send: (m: T) => void): (m: T) => void {
  let last = -Infinity, pending: { m: T } | null = null, timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    timer = undefined;
    if (!pending) return;
    const { m } = pending;
    pending = null;
    last = Date.now();
    send(m);
  };
  return (m) => {
    pending = { m };
    if (timer) return;
    const wait = last + PRESENCE_MS - Date.now();
    if (wait <= 0) flush();
    else timer = setTimeout(flush, wait);
  };
}

export function interpolate(prev: Pose, next: Pose, t: number): Pose {
  const k = Math.min(1, Math.max(0, t));
  const turn = ((next.rotY - prev.rotY + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  return { x: prev.x + (next.x - prev.x) * k, z: prev.z + (next.z - prev.z) * k, rotY: prev.rotY + turn * k };
}

export type Users = Record<string, PresenceUser>;
export type PresenceFeed = { users: Users; notify: (() => void) | null };

export function reducePresence(users: Users, e: OfficeEvent): Users {
  if (e.type === "USER_PRESENCE") return { ...users, [e.payload.userId]: e.payload as PresenceUser };
  if (e.type === "USER_LEFT") {
    const { [e.payload.userId]: _, ...rest } = users;
    return rest;
  }
  if (e.type === "SNAPSHOT") return Object.fromEntries(((e.payload.users ?? []) as PresenceUser[]).map((u) => [u.userId, u]));
  return users;
}
