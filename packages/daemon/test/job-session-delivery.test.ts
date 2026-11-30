import type { ChatItem } from '@sessionplane/protocol';
import { describe, expect, it, vi } from 'vitest';
import { JobSessionDelivery, JobSessionDeliveryError, type JobMessageFeedLease } from '../src/job-session-delivery.js';

const baseRunner = (send: (text: string) => void) => ({ kind: 'fake', status: 'idle' as const, send, start: async () => {}, interrupt: async () => {}, setPermissionMode: async () => {}, respondPermission: () => false });

function fixture(knownItemIds = new Set<string>()) {
  let listener: { onAppend(item: ChatItem): void; onReplace(item: ChatItem): void } | undefined;
  let runner = baseRunner(() => {}); let switching = false; let released = 0;
  const lease: JobMessageFeedLease = { knownItemIds, subscribe: (events) => { listener = events; return () => { listener = undefined; }; }, release: () => { released++; } };
  const delivery = new JobSessionDelivery({ sessionId: 'target', provider: 'claude', runner: () => runner, switching: () => switching, acquireFeed: async () => lease, timeoutMs: 30 });
  return { delivery, emit: (item: ChatItem) => listener?.onAppend(item), setRunner: (next: typeof runner) => { runner = next; }, setSwitching: (next: boolean) => { switching = next; }, released: () => released, listener: () => listener };
}

describe('job session observable delivery', () => {
  it('registers before send and accepts only its exact authoritative user item', async () => {
    const f = fixture(); let sent = '';
    f.setRunner(baseRunner((text) => { sent = text; f.emit({ kind: 'user', id: 'receipt', text }); }));
    const prepared = await f.delivery.prepare('hello');
    await expect(prepared.dispatch()).resolves.toMatchObject({ deliveryId: prepared.deliveryId, sessionId: 'target', provider: 'claude', itemId: 'receipt', text: sent });
    expect(sent).toContain(`[sessionplane-delivery:${prepared.deliveryId}]`); expect(f.released()).toBe(1); expect(f.listener()).toBeUndefined();
  });

  it('ignores assistant echoes and wrong user text', async () => {
    const f = fixture(); let sent = '';
    f.setRunner(baseRunner((text) => { sent = text; f.emit({ kind: 'assistant-text', id: 'echo', text }); f.emit({ kind: 'user', id: 'other', text: 'hello' }); }));
    const prepared = await f.delivery.prepare('hello');
    await expect(prepared.dispatch()).rejects.toMatchObject({ code: 'Ambiguous' });
    expect(sent).toContain(prepared.deliveryId); expect(f.released()).toBe(1);
  });

  it('does not accept a replay before dispatch and dispatches each preparation once', async () => {
    const f = fixture(); let sent = '';
    f.setRunner(baseRunner((text) => { sent = text; f.emit({ kind: 'user', id: 'new', text }); }));
    const prepared = await f.delivery.prepare('hello');
    f.emit({ kind: 'user', id: 'old', text: prepared.text });
    await expect(prepared.dispatch()).resolves.toMatchObject({ itemId: 'new' });
    await expect(prepared.dispatch()).rejects.toMatchObject({ code: 'Refused', dispatched: false });
  });

  it('refuses replaced, busy, and switching targets before invoking send', async () => {
    const f = fixture(); const send = vi.fn(); const first = baseRunner(send);
    f.setRunner(first); const prepared = await f.delivery.prepare('hello');
    f.setRunner({ ...first, status: 'running' });
    await expect(prepared.dispatch()).rejects.toMatchObject({ code: 'Refused' }); expect(send).not.toHaveBeenCalled();
    f.setRunner({ ...first, status: 'idle' }); f.setSwitching(true);
    await expect(f.delivery.prepare('hello')).rejects.toMatchObject({ code: 'Refused' });
  });

  it('treats send failures and missing post-send observation as ambiguous', async () => {
    const f = fixture(); f.setRunner(baseRunner(() => { throw new Error('provider closed'); }));
    await expect((await f.delivery.prepare('hello')).dispatch()).rejects.toMatchObject({ code: 'Ambiguous' });
    f.setRunner(baseRunner(() => {}));
    await expect((await f.delivery.prepare('hello')).dispatch()).rejects.toBeInstanceOf(JobSessionDeliveryError);
  });

  it('expires an undispatched lease and cleans up an aborted observation', async () => {
    const f = fixture();
    await f.delivery.prepare('hello');
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(f.released()).toBe(1);

    const controller = new AbortController();
    const prepared = await f.delivery.prepare('hello', { signal: controller.signal });
    controller.abort();
    await expect(prepared.dispatch()).rejects.toMatchObject({ code: 'Refused', dispatched: false });
    expect(f.released()).toBe(2);

    const afterSend = new AbortController();
    f.setRunner(baseRunner(() => afterSend.abort()));
    const dispatched = await f.delivery.prepare('hello');
    await expect(dispatched.dispatch(afterSend.signal)).rejects.toMatchObject({ code: 'Ambiguous', dispatched: true });
    expect(f.released()).toBe(3);
  });

  it('cannot match an earlier message with the same body because every preparation has a fresh visible id', async () => {
    const f = fixture();
    const first = await f.delivery.prepare('hello');
    first.dispose();
    let sent = '';
    f.setRunner(baseRunner((text) => { sent = text; f.emit({ kind: 'user', id: 'old', text: first.text }); f.emit({ kind: 'user', id: 'new', text }); }));
    const second = await f.delivery.prepare('hello');
    await expect(second.dispatch()).resolves.toMatchObject({ itemId: 'new' });
    expect(second.deliveryId).not.toBe(first.deliveryId);
    expect(sent).toBe(second.text);
  });

  it('rejects a replayed snapshot item after dispatch and accepts the new authoritative item', async () => {
    const f = fixture(new Set(['old']));
    f.setRunner(baseRunner((text) => { f.emit({ kind: 'user', id: 'old', text }); f.emit({ kind: 'user', id: 'new', text }); }));
    const prepared = await f.delivery.prepare('hello');
    await expect(prepared.dispatch()).resolves.toMatchObject({ itemId: 'new' });
  });

  it('abandons a late-acquired lease when preparation is aborted', async () => {
    let resolveLease!: (lease: JobMessageFeedLease) => void;
    let released = 0;
    const lease: JobMessageFeedLease = { knownItemIds: new Set(), subscribe: () => () => {}, release: () => { released++; } };
    const runner = baseRunner(() => {});
    const delivery = new JobSessionDelivery({ sessionId: 'target', provider: 'claude', runner: () => runner, switching: () => false, acquireFeed: () => new Promise((resolve) => { resolveLease = resolve; }), timeoutMs: 30 });
    const controller = new AbortController();
    const preparing = delivery.prepare('hello', { signal: controller.signal });
    controller.abort();
    await expect(preparing).rejects.toMatchObject({ code: 'Refused', dispatched: false });
    resolveLease(lease);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(released).toBe(1);
  });

  it('settles an in-flight dispatch when its prepared lease is disposed', async () => {
    const f = fixture();
    const prepared = await f.delivery.prepare('hello');
    const pending = prepared.dispatch();
    prepared.dispose();
    await expect(pending).rejects.toMatchObject({ code: 'Ambiguous', dispatched: true });
    expect(f.released()).toBe(1);
  });
});
