import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const api = process.env.API_URL ?? "http://localhost:8080";

export default defineConfig(({ command }) => ({
  plugins: [react()],
  // dev serves the Blender kit as-is under /kit/ (../blender/out/kit); the build leaves it out, prod has its own kit service
  publicDir: command === "serve" ? "../blender/out" : false,
  server: {
    proxy: {
      "/api": api,
      "/ws": { target: api, ws: true },
    },
  },
}));
