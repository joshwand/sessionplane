// What a SessionFeed keeps and what it drops.
//
// The feed owns the ChainReducer, and the reducer owns the inline-image budget
// for everything it emits, so the reducer's lifetime decides how long a spent
// budget follows a user around. A feed with no listeners left is reaped by the
// server; this checks that disposing it really does drop the reduced state,
// rather than leaving a spent budget behind for the next subscription.

import { mkdirSync, mkdtempSync, appendFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { SessionFeed } from '../src/feed.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-feed-life-'));
const SESSION_ID = 'aaaaaaaa-1111-2222-3333-555555555555';
const transcriptPath = join(fixtureRoot, `${SESSION_ID}.jsonl`);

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

mkdirSync(fixtureRoot, { recursive: true });
writeFileSync(transcriptPath, userLine('u1', null, 'first prompt'));

afterAll(() => {
  rmSync(fixtureRoot, { recursive: true, force: true });
});

describe('SessionFeed lifetime', () => {
  it('drops its reduced state on dispose so a restart reduces the transcript again', async () => {
    const feed = new SessionFeed(transcriptPath);
    const first = await feed.start();
    expect(first).toHaveLength(1);

    // Idempotent while alive: the same reduce, the same items.
    expect(await feed.start()).toBe(first);

    feed.dispose();
    appendFileSync(transcriptPath, userLine('u2', 'u1', 'second prompt'));

    const second = await feed.start();
    // Re-reduced rather than replayed from the retained reducer: the appended
    // record is there, and the items are freshly built objects.
    expect(second).toHaveLength(2);
    expect(second[0]).not.toBe(first[0]);
    feed.dispose();
  });
});
