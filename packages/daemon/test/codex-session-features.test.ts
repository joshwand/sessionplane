import { describe, expect, it } from 'vitest';
import { codexContextUsage, codexPermissionPolicies, codexUserInput, CodexTaskTracker, validateCodexNativeInputs } from '../src/codex-session-features.js';
import { loadCodexPage } from '../src/codex-history.js';
import { mergeProviderSearch, searchCodex } from '../src/codex-search.js';

describe('Codex session features', () => {
  it('preserves images and native references and refuses documents before turn/start', () => {
    expect(codexUserInput('', [{type: 'image', source: {type: 'base64', media_type: 'image/png', data: 'YWJj'}},
      ...validateCodexNativeInputs([{type:'localImage',path:'/tmp/a.png'}, {type:'mention',name:'file',path:'/tmp/a'}, {type:'skill',name:'test',path:'/skills/test'}])]))
      .toEqual([{type:'image',url:'data:image/png;base64,YWJj'}, {type:'localImage',path:'/tmp/a.png'}, {type:'mention',name:'file',path:'/tmp/a'}, {type:'skill',name:'test',path:'/skills/test'}]);
    expect(() => codexUserInput('hi', [{type:'document',source:{type:'text',media_type:'text/plain',data:'x'}}])).toThrow('does not support');
    expect(() => validateCodexNativeInputs([{type:'audio',path:'/tmp/a'}])).toThrow();
  });
  it('never turns auto or dontAsk into full access; plan is read-only', () => {
    expect(codexPermissionPolicies('auto')).toMatchObject({approvalPolicy:'on-request',approvalsReviewer:'auto_review',sandbox:'workspace-write'});
    for (const mode of ['default', 'dontAsk', 'plan', 'acceptEdits', 'bypassPermissions']) expect(codexPermissionPolicies(mode).approvalsReviewer).toBe('user');
    expect(codexPermissionPolicies('dontAsk')).toMatchObject({approvalPolicy:'never',sandbox:'workspace-write'});
    expect(codexPermissionPolicies('plan')).toMatchObject({approvalPolicy:'never',sandbox:'read-only'});
    expect(codexPermissionPolicies('acceptEdits').approvalPolicy).toBe('on-request');
    expect(codexPermissionPolicies('bypassPermissions').sandbox).toBe('danger-full-access');
  });
  it('uses last-turn context occupancy and retains cumulative usage with all cache counters', () => {
    const usage = codexContextUsage({total:{totalTokens:1000,inputTokens:700,cachedInputTokens:300,cacheWriteInputTokens:10,outputTokens:300,reasoningOutputTokens:20},last:{totalTokens:80,inputTokens:60},modelContextWindow:100});
    expect(usage.usedTokens).toBe(80);
    expect(usage.total?.cacheWriteInputTokens).toBe(10);
    expect(usage.maxTokens).toBe(100);
  });
  it('keeps one lane per agent across distinct activity item ids and removes it', () => {
    const tracker = new CodexTaskTracker();
    tracker.update({type:'subAgentActivity',id:'a',agentThreadId:'agent',agentPath:'/root/test',kind:'started'});
    expect(tracker.update({type:'subAgentActivity',id:'b',agentThreadId:'agent',agentPath:'/root/test',kind:'completed'})).toHaveLength(1);
    expect(tracker.snapshot()[0]?.state).toBe('ok');
    expect(tracker.remove('agent')).toEqual([]);
  });
  it('uses opaque descending paging cursor and returns chronological items', async () => {
    let sent: unknown;
    const page = await loadCodexPage(async (_method, params) => {sent=params;return {data:[{item:{type:'agentMessage',id:'b',text:'new'}},{item:{type:'userMessage',id:'a',content:[]}}],nextCursor:'older',backwardsCursor:'newer'};},'thread','opaque',2);
    expect(sent).toMatchObject({cursor:'opaque',sortDirection:'desc'});
    expect(page.items.map(i=>i.id)).toEqual(['a','b']);
    expect(page.earlierCursor).toBe('older');
    expect((await loadCodexPage(async()=>null,'thread')).items).toEqual([]);
  });
  it('pages Codex thread search, respects scope and avoids fictional item jump ids', async () => {
    let calls=0;
    const result = await searchCodex(async()=> ++calls===1 ? {data:[{thread:{id:'other',cwd:'/other'},snippet:'needle'}],nextCursor:'next'}
      : {data:[{thread:{id:'match',cwd:'/repo',name:'title'},snippet:'needle here'}],nextCursor:null}, {query:'needle',scope:{projectPath:'/repo'}});
    expect(calls).toBe(2);
    expect(result.hits).toMatchObject([{provider:'codex',sessionId:'match',uuid:'',cursor:'',ranges:[[0,6]]}]);
    const merged = mergeProviderSearch({...result,hits:result.hits.map(hit=>({...hit,sessionId:'claude'}))},result,2);
    expect(merged.hits.map(hit=>hit.provider)).toEqual(['claude','codex']);
  });
});
