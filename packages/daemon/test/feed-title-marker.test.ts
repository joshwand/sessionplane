// SessionFeed reports title marker lines (custom-title, ai-title, summary)
// appended while it is live, once per drain pass, and ignores those already
// in the file when the feed starts.

import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it, vi } from 'vitest';

import { SessionFeed } from '../src/feed.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-feed-title-'));
const SESSION_ID = 'bbbbbbbb-1111-2222-3333-555555555555';
let fileCounter = 0;

afterAll(() => {
  rmSync(fixtureRoot, { recursive: true, force: true });
});

function userLine(uuid: string, parent: string | null, text: string): string {
  return (
    JSON.stringify({
      type: 'user',
      uuid,
      parentUuid: parent,
      sessionId: SESSION_ID,
      cwd: fixtureRoot,
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: text },
    }) + '\n'
  );
}

function customTitle(title: string): string {
  return JSON.stringify({ type: 'custom-title', customTitle: title, sessionId: SESSION_ID }) + '\n';
}

function aiTitle(title: string): string {
  return JSON.stringify({ type: 'ai-title', aiTitle: title, sessionId: SESSION_ID }) + '\n';
}

function newTranscript(initial: string): string {
  const path = join(fixtureRoot, `t${fileCounter++}.jsonl`);
  writeFileSync(path, initial);
  return path;
}

describe('SessionFeed title markers', () => {
  it('fires once for a marker appended after start', async () => {
    const path = newTranscript(userLine('u1', null, 'hi'));
    const onTitleMarker = vi.fn();
    const feed = new SessionFeed(path, { onTitleMarker });
    await feed.start();
    appendFileSync(path, customTitle('renamed'));
    await feed.drain();
    expect(onTitleMarker).toHaveBeenCalledTimes(1);
    feed.dispose();
  });

  it('does not fire for markers already present at start', async () => {
    const path = newTranscript(userLine('u1', null, 'hi') + customTitle('old') + aiTitle('older'));
    const onTitleMarker = vi.fn();
    const feed = new SessionFeed(path, { onTitleMarker });
    await feed.start();
    await feed.drain();
    expect(onTitleMarker).not.toHaveBeenCalled();
    feed.dispose();
  });

  it('does not fire for ordinary record lines', async () => {
    const path = newTranscript(userLine('u1', null, 'hi'));
    const onTitleMarker = vi.fn();
    const feed = new SessionFeed(path, { onTitleMarker });
    await feed.start();
    appendFileSync(path, userLine('u2', 'u1', 'more'));
    await feed.drain();
    expect(onTitleMarker).not.toHaveBeenCalled();
    feed.dispose();
  });

  it('fires once when several markers arrive in one append', async () => {
    const path = newTranscript(userLine('u1', null, 'hi'));
    const onTitleMarker = vi.fn();
    const feed = new SessionFeed(path, { onTitleMarker });
    await feed.start();
    appendFileSync(path, aiTitle('auto') + customTitle('manual'));
    await feed.drain();
    expect(onTitleMarker).toHaveBeenCalledTimes(1);
    feed.dispose();
  });
});
