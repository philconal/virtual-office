import { Mesh, MeshStandardMaterial, Object3D } from "three";
import { describe, expect, it } from "vitest";
import { avatarUrl, tintShirt } from "./avatar";

const mesh = (name: string, color: string) => {
  const m = new Mesh();
  m.material = new MeshStandardMaterial({ name, color });
  return m;
};
const hex = (m: Mesh) => (m.material as MeshStandardMaterial).color.getHexString();

describe("avatar", () => {
  it("picks the GLB by avatar kind", () => {
    expect(avatarUrl({ avatar: "robot" })).toBe("/items/CH_Robot/CH_Robot.glb");
    expect(avatarUrl({ avatar: "human" })).toBe("/items/CH_Agent/CH_Agent.glb");
  });

  it("tints only the shirt material and leaves the shared original alone", () => {
    const root = new Object3D();
    const shirt = mesh("MI_ShirtOxford", "#808080"), skin = mesh("MI_Skin", "#808080");
    const original = shirt.material;
    root.add(shirt, skin);
    tintShirt(root, "#ff0000");
    expect(hex(shirt)).toBe("ff0000");
    expect(hex(skin)).toBe("808080");
    expect(shirt.material).not.toBe(original);
    expect((original as MeshStandardMaterial).color.getHexString()).toBe("808080");
  });
});
