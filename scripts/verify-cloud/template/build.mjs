#!/usr/bin/env node
// Build the sessionplane-verify E2B template.
// Usage: node --env-file="$HOME/.apikeys" scripts/verify-cloud/template/build.mjs
import { Template, defaultBuildLogger } from "e2b";
import { template, TEMPLATE_NAME, CPU_COUNT, MEMORY_MB } from "./template.mjs";

if (!process.env.E2B_API_KEY) throw new Error("E2B_API_KEY is not set");
const t = Date.now();
const info = await Template.build(template, TEMPLATE_NAME, {
  cpuCount: CPU_COUNT,
  memoryMB: MEMORY_MB,
  onBuildLogs: defaultBuildLogger(),
});
console.log(JSON.stringify(info), `built in ${((Date.now() - t) / 1000).toFixed(1)}s`);
