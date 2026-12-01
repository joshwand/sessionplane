// Pure helpers for demo-sessions.mjs: path layout and the privacy scan.
import fs from 'node:fs';
import path from 'node:path';

/** Paths derived from the scratch root. */
export function scratchLayout(root) {
  return {
    root,
    homeDir: path.join(root, 'home'),
    claudeDir: path.join(root, 'home', '.claude'),
    sessionsDir: path.join(root, 'home', '.claude', 'projects'),
    projectsDir: path.join(root, 'projects'),
  };
}

/** Directory name Claude Code uses under projects/ for a working directory. */
export function encodeProjectDir(cwd) {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

/** Returns the forbidden strings that occur in text. Empty needles are ignored. */
export function findForbidden(text, forbidden) {
  return forbidden.filter((needle) => needle && text.includes(needle));
}

function looksBinary(buf) {
  return buf.subarray(0, 8000).includes(0);
}

/**
 * Walks dir and returns [{file, hits}] for every file whose name or content
 * contains a forbidden string. Binary files are scanned by name only. Names are
 * checked relative to dir so the scratch root's own path is not flagged.
 * `skipDirs` are directory names that are not descended into.
 */
export function scanTree(dir, forbidden, skipDirs = []) {
  const findings = [];
  const visit = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      const nameHits = findForbidden(path.relative(dir, full), forbidden);
      if (entry.isDirectory()) {
        if (skipDirs.includes(entry.name)) continue;
        if (nameHits.length) findings.push({ file: full, hits: nameHits });
        visit(full);
      } else if (entry.isFile()) {
        const buf = fs.readFileSync(full);
        const hits = new Set(nameHits);
        if (!looksBinary(buf)) {
          for (const h of findForbidden(buf.toString('utf8'), forbidden)) hits.add(h);
        }
        if (hits.size) findings.push({ file: full, hits: [...hits] });
      }
    }
  };
  visit(dir);
  return findings;
}
