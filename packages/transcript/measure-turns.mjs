// Throwaway corpus measurement for the archive thresholds; read-only over
// ~/.claude/projects. Delete after reporting.
import { homedir } from 'node:os';

import { ClaudeStore } from './dist/store.js';

const store = new ClaudeStore({ claudeDir: `${homedir()}/.claude` });
const metas = await store.listAllSessions();
const scanned = metas.filter((m) => m.turnCount !== undefined);
const noEdits = (m) => (m.diffStat?.added ?? 0) === 0 && (m.diffStat?.removed ?? 0) === 0;
const base = scanned.filter((m) => m.turnCount < 2 && noEdits(m));
const under2 = base.filter((m) => (m.assistantTurnCount ?? 0) < 2);
const under3 = base.filter((m) => (m.assistantTurnCount ?? 0) < 3);
const band = base.filter((m) => (m.assistantTurnCount ?? 0) === 2);

console.log('read to end:', scanned.length, 'of', metas.length);
console.log('archivable, turns<2 + no edits, no assistant gate:', base.length);
console.log('  with assistantTurnCount < 2:', under2.length);
console.log('  with assistantTurnCount < 3:', under3.length);
console.log('  band (exactly 2 assistant responses):', band.length);

const dist = new Map();
for (const m of base) {
  const n = m.assistantTurnCount ?? 0;
  dist.set(n, (dist.get(n) ?? 0) + 1);
}
console.log(
  'assistant-response distribution within the archivable base:',
  [...dist.entries()].sort((a, b) => a[0] - b[0]).map(([n, c]) => `${n}:${c}`).join(' '),
);

console.log('\n--- the band, newest first ---');
for (const m of band.sort((a, b) => b.mtimeMs - a.mtimeMs)) {
  const age = Math.round((Date.now() - m.mtimeMs) / 86400000);
  console.log(
    `${m.sessionId.slice(0, 8)}  ${String(m.sizeBytes).padStart(7)}B  ${String(age).padStart(3)}d  ` +
      `turns=${m.turnCount}  ${JSON.stringify(m.title).slice(0, 96)}`,
  );
}
