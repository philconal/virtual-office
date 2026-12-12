export type KitItem = { glb: string; glb_ktx2?: string };

const GPU_FORMATS = [
  "WEBGL_compressed_texture_astc", "EXT_texture_compression_bptc", "WEBGL_compressed_texture_etc",
  "WEBGL_compressed_texture_etc1", "WEBGL_compressed_texture_s3tc", "WEBGL_compressed_texture_pvrtc",
];

export const assetUrl = (item: KitItem, ktx2Supported: boolean) =>
  `/${ktx2Supported && item.glb_ktx2 ? item.glb_ktx2 : item.glb}`;

export const detectKtx2 = (renderer: { extensions: { has(name: string): boolean } }) =>
  typeof WebAssembly === "object" && GPU_FORMATS.some((f) => renderer.extensions.has(f));
