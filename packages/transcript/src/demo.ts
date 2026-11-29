// Manual smoke harness: prints real projects/sessions from ~/.claude.
// Run with: pnpm --filter @sessionplane/transcript demo

import { ClaudeStore } from './store.js';

const store = new ClaudeStore();
const started = Date.now();
const sessions = await store.listAllSessions();
const projects = store.groupByProject(sessions);
const elapsed = Date.now() - started;

const sorted = [...projects.values()].sort((a, b) => b.lastActivityMs - a.lastActivityMs);
for (const project of sorted.slice(0, 15)) {
  console.log(`\n${project.name}  (${project.rootPath})  — ${project.sessionCount} sessions`);
  for (const s of project.sessions.slice(0, 5)) {
    const when = new Date(s.mtimeMs).toISOString().slice(0, 16);
    const size = (s.sizeBytes / 1024).toFixed(0).padStart(6);
    const ctx = s.contextTokens !== undefined ? ` ctx=${Math.round(s.contextTokens / 1000)}k` : '';
    console.log(`  ${when}  ${size}KB  ${s.sessionId.slice(0, 8)}  ${s.title.slice(0, 70)}${ctx}`);
  }
}
console.log(`\n${sessions.length} sessions in ${projects.size} projects, scanned in ${elapsed}ms`);
