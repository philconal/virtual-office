export type KitItem = { glb: string; glb_ktx2?: string };

export const KIT: string = import.meta.env.VITE_KIT_URL ?? "/kit";

const GPU_FORMATS = [
  "WEBGL_compressed_texture_astc", "EXT_texture_compression_bptc", "WEBGL_compressed_texture_etc",
  "WEBGL_compressed_texture_etc1", "WEBGL_compressed_texture_s3tc", "WEBGL_compressed_texture_pvrtc",
];
let ktx2Failed = false;

export const assetUrl = (item: KitItem, ktx2Supported: boolean) =>
  `${KIT}/${ktx2Supported && item.glb_ktx2 ? item.glb_ktx2 : item.glb}`;

export const detectKtx2 = (renderer: { extensions: { has(name: string): boolean } }) =>
  !ktx2Failed && typeof WebAssembly === "object" && GPU_FORMATS.some((f) => renderer.extensions.has(f));

export const disableKtx2 = () => {
  const first = !ktx2Failed;
  ktx2Failed = true;
  return first;
};
