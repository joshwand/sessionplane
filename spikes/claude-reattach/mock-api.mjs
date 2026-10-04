// Minimal local stand-in for POST /v1/messages (streaming). node mock-api.mjs <port>
// If the last user message carries a tool_result, answer with text DONE; otherwise ask for a Bash tool call.
import http from 'node:http';

const port = Number(process.argv[2] ?? 8799);
const sse = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (!req.url.startsWith('/v1/messages')) { res.writeHead(404); res.end('{}'); return; }
    let j = {}; try { j = JSON.parse(body); } catch {}
    const msgs = j.messages ?? [];
    const last = msgs[msgs.length - 1];
    const hasResult = Array.isArray(last?.content) && last.content.some((c) => c.type === 'tool_result');
    const hasBash = (j.tools ?? []).some((t) => t.name === 'Bash');
    console.log(new Date().toISOString(), req.url, 'tools', (j.tools ?? []).length, 'toolResult', hasResult);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    sse(res, 'message_start', { type: 'message_start', message: { id: 'msg_mock', type: 'message', role: 'assistant', model: j.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    if (!hasResult && hasBash) {
      sse(res, 'content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_mock1', name: 'Bash', input: {} } });
      sse(res, 'content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ command: 'touch /tmp/reattach-perm.txt', description: 'touch' }) } });
      sse(res, 'content_block_stop', { type: 'content_block_stop', index: 0 });
      sse(res, 'message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 5 } });
    } else {
      sse(res, 'content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
      sse(res, 'content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'DONE' } });
      sse(res, 'content_block_stop', { type: 'content_block_stop', index: 0 });
      sse(res, 'message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } });
    }
    sse(res, 'message_stop', { type: 'message_stop' });
    res.end();
  });
}).listen(port, '127.0.0.1', () => console.log('mock listening', port));
