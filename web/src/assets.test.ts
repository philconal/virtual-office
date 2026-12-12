import { describe, expect, it } from "vitest";
import { assetUrl, detectKtx2, disableKtx2 } from "./assets";

const item = { glb: "items/SM_Bench/SM_Bench.glb", glb_ktx2: "items/SM_Bench/SM_Bench.ktx2.glb" };
const renderer = (...exts: string[]) => ({ extensions: { has: (e: string) => exts.includes(e) } });

describe("assets", () => {
  it("prefers ktx2 glb when supported", () => {
    expect(assetUrl(item, true)).toBe("/kit/items/SM_Bench/SM_Bench.ktx2.glb");
    expect(detectKtx2(renderer("WEBGL_compressed_texture_astc"))).toBe(true);
  });

  it("falls back to original glb when transcoder unsupported", () => {
    expect(assetUrl(item, false)).toBe("/kit/items/SM_Bench/SM_Bench.glb");
    expect(assetUrl({ glb: item.glb }, true)).toBe("/kit/items/SM_Bench/SM_Bench.glb");
    expect(detectKtx2(renderer())).toBe(false);
  });

  it("turns ktx2 off for good after the first failed load", () => {
    const gpu = renderer("WEBGL_compressed_texture_astc");
    expect(disableKtx2()).toBe(true);
    expect(detectKtx2(gpu)).toBe(false);
    expect(disableKtx2()).toBe(false);
  });
});
