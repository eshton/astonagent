// @ts-check
import node from "@astrojs/node";
import react from "@astrojs/react";
import { defineConfig } from "astro/config";

export default defineConfig({
  // The chat endpoint is a real server route, so the site can't be fully
  // static. Pages stay prerendered; only /api/chat runs on demand.
  output: "static",
  adapter: node({ mode: "standalone" }),
  integrations: [react()],
});
