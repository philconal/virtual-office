import { Color, Mesh, MeshStandardMaterial, type Material, type Object3D } from "three";

export const SHIRT = "MI_ShirtOxford";

export const avatarUrl = ({ avatar }: { avatar: "human" | "robot" }) => {
  const id = avatar === "robot" ? "CH_Robot" : "CH_Agent";
  return `/items/${id}/${id}.glb`;
};

export function tintShirt(scene: Object3D, color: string) {
  scene.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    const swap = (mat: Material) => {
      if (mat.name !== SHIRT) return mat;
      const c = mat.clone() as MeshStandardMaterial;
      c.color = new Color(color);
      return c;
    };
    m.material = Array.isArray(m.material) ? m.material.map(swap) : swap(m.material);
  });
}
