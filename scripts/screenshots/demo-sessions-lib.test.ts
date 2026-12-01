import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encodeProjectDir, findForbidden, scanTree, scratchLayout } from './demo-sessions-lib.mjs';

describe('demo-sessions-lib', () => {
  it('derives the scratch layout', () => {
    const l = scratchLayout('/tmp/x');
    expect(l.claudeDir).toBe('/tmp/x/home/.claude');
    expect(l.projectsDir).toBe('/tmp/x/projects');
  });

  it('encodes project dirs like Claude Code', () => {
    expect(encodeProjectDir('/tmp/a_b/c.d')).toBe('-tmp-a-b-c-d');
  });

  it('finds forbidden strings and ignores empty needles', () => {
    expect(findForbidden('key sk-ant-123', ['sk-ant', '', 'zzz'])).toEqual(['sk-ant']);
  });

  it('scans a tree and reports offending files only', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-'));
    fs.writeFileSync(path.join(dir, 'ok.txt'), 'clean');
    fs.writeFileSync(path.join(dir, 'bad.txt'), 'path /Users/someone/x');
    fs.mkdirSync(path.join(dir, 'node_modules'));
    fs.writeFileSync(path.join(dir, 'node_modules', 'skip.txt'), '/Users/someone');
    const found = scanTree(dir, ['/Users/someone'], ['node_modules']);
    expect(found.map((f: { file: string }) => path.basename(f.file))).toEqual(['bad.txt']);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
