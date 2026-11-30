import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ChatPanels } from '../src/chat-panel.js';
import { MAX_INLINE_IMAGE_BYTES, readImageAsDataUri } from '../src/image-reader.js';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sessionplane-image-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('readImageAsDataUri', () => {
  it('returns a data: URI with the MIME type for the extension', async () => {
    const file = join(dir, 'a.PNG');
    await writeFile(file, Buffer.from([1, 2, 3]));
    expect(await readImageAsDataUri(file)).toEqual({ ok: true, dataUri: 'data:image/png;base64,AQID' });
    const svg = join(dir, 'b.svg');
    await writeFile(svg, '<svg/>');
    expect(await readImageAsDataUri(svg)).toMatchObject({ ok: true, dataUri: expect.stringMatching(/^data:image\/svg\+xml;base64,/) });
  });

  it('refuses non-image extensions without reading the file', async () => {
    const file = join(dir, 'notes.txt');
    await writeFile(file, 'hi');
    expect(await readImageAsDataUri(file)).toEqual({ ok: false, reason: 'not an image file' });
  });

  it('refuses UNC and network paths before touching the filesystem', async () => {
    expect(await readImageAsDataUri('\\\\host\\share\\a.png')).toMatchObject({ ok: false });
    expect(await readImageAsDataUri('//host/share/a.png')).toMatchObject({ ok: false, reason: 'network paths are not loaded' });
  });

  it('refuses a symlink named like an image that points at a non-image', async () => {
    await writeFile(join(dir, 'secret.txt'), 'secret');
    await symlink(join(dir, 'secret.txt'), join(dir, 'link.png'));
    expect(await readImageAsDataUri(join(dir, 'link.png'))).toEqual({ ok: false, reason: 'not an image file' });
  });

  it('reports a missing file', async () => {
    expect(await readImageAsDataUri(join(dir, 'missing.png'))).toEqual({ ok: false, reason: 'file not found' });
  });

  it('refuses files over the size cap', async () => {
    const file = join(dir, 'big.jpg');
    await writeFile(file, Buffer.alloc(11));
    expect(await readImageAsDataUri(file, 10)).toMatchObject({ ok: false, reason: expect.stringContaining('limit') });
    expect(MAX_INLINE_IMAGE_BYTES).toBe(10 * 1024 * 1024);
  });
});

describe('readImage message handler', () => {
  type Handler = (sessionId: string, panel: unknown, requestId: string, path: string) => Promise<void>;

  function setup(root: string | undefined) {
    const panels = new ChatPanels({} as never, {} as never, () => undefined);
    const internals = panels as unknown as { sessionRoots: Map<string, string>; stillOpen: () => boolean; readImage: Handler };
    if (root !== undefined) internals.sessionRoots.set('s1', root);
    internals.stillOpen = () => true;
    const sent: unknown[] = [];
    const panel = { webview: { postMessage: async (m: unknown) => { sent.push(m); return true; } } };
    return { run: (path: string) => internals.readImage.call(panels, 's1', panel, 'req-1', path), sent };
  }

  it('resolves a relative path against the session root', async () => {
    await writeFile(join(dir, 'rel.gif'), Buffer.from([1]));
    const { run, sent } = setup(dir);
    await run('rel.gif');
    expect(sent).toEqual([{ type: 'imageResult', requestId: 'req-1', ok: true, dataUri: 'data:image/gif;base64,AQ==' }]);
  });

  it('reads an absolute path without a session root', async () => {
    await writeFile(join(dir, 'abs.webp'), Buffer.from([1]));
    const { run, sent } = setup(undefined);
    await run(join(dir, 'abs.webp'));
    expect(sent[0]).toMatchObject({ ok: true });
  });

  it('refuses UNC paths in the handler', async () => {
    const { run, sent } = setup(dir);
    await run('//host/share/a.png');
    expect(sent).toEqual([{ type: 'imageResult', requestId: 'req-1', ok: false, reason: 'network paths are not loaded' }]);
  });

  it('answers a relative path with a reason when the session root is unknown', async () => {
    const { run, sent } = setup(undefined);
    await run('x.png');
    expect(sent).toEqual([{ type: 'imageResult', requestId: 'req-1', ok: false, reason: 'the session directory is not available yet' }]);
  });
});
