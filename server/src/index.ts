/**
 * The dashboard server.
 *
 *   npm run dashboard     builds the dashboard, then serves it and the API on http://localhost:8787
 *
 * Set PORT to use another port.
 */
import path from "node:path";
import { serve } from "@hono/node-server";
import { runAudit } from "./agent/runner.js";
import { closeInterruptedRuns, createApp } from "./api/app.js";
import { loadConfig } from "./config/schema.js";
import { createRunStore } from "./store/runStore.js";

const root = path.resolve(import.meta.dirname, "../..");
const port = Number(process.env.PORT ?? 8787);
const store = createRunStore(path.join(root, "data", "runs"));

closeInterruptedRuns(store);

const app = createApp({
  store,
  loadConfig: () => loadConfig(process.env.AUDIT_CONFIG ?? path.join(root, "audit.config.json")),
  runAudit,
  webDir: path.join(root, "web", "dist"),
});

// 127.0.0.1 only: the API has no login and must not be reachable from the network.
serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, () => {
  console.log(`Store Health Detective is running at http://localhost:${port}`);
  console.log("Press Ctrl+C to stop.");
});
