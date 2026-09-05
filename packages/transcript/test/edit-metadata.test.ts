import { expect, it } from 'vitest';
import { ChainReducer } from '../src/reduce.js';
import { parseLine } from '../src/parser.js';
import { isRecordLine } from '../src/tree.js';

it.each([false, true])('preserves create metadata and file-result diagnostics (error=%s)', isError => {
  const reducer = new ChainReducer();
  const feed = (value: object) => {
    const parsed = parseLine(JSON.stringify(value));
    if (parsed === null || !isRecordLine(parsed)) throw new Error('invalid fixture');
    reducer.feed(parsed);
  };
  feed({ type: 'assistant', uuid: 'a', message: { role: 'assistant', content: [
    { type: 'tool_use', id: 'write', name: 'Write', input: { file_path: '/repo/new.ts' } },
  ] } });
  feed({ type: 'user', uuid: 'u', parentUuid: 'a', toolUseResult: { type: 'create', filePath: '/repo/new.ts', structuredPatch: [] },
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'write', is_error: isError, content: isError ? 'Permission denied: no file written' : 'File created' }] } });
  expect(reducer.items[0]).toMatchObject({ kind: 'tool', file: { filePath: '/repo/new.ts', changeKind: 'add' }, status: isError ? 'error' : 'ok' });
  if (isError) expect(reducer.items[0]).toMatchObject({ result: { text: 'Permission denied: no file written' } });
});
