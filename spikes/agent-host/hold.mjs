// Holds an AHP connection open, pinging once a second and logging replies and close events.
// usage: node hold.mjs <ws-url> <seconds>
const [url, secs] = process.argv.slice(2);
const ws = new WebSocket(url);
let id = 0;
const t0 = Date.now();
const log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', ...a);
ws.onclose = (e) => { log('CLOSE code=' + e.code); process.exit(0); };
ws.onmessage = (e) => { const m = JSON.parse(e.data); log('MSG', m.id ?? m.method, m.error ? 'error' : 'ok'); };
ws.onopen = () => {
  ws.send(JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'initialize', params: { channel: 'ahp-root://', protocolVersions: ['1.0.0'], clientId: 'hold' } }));
  setInterval(() => ws.send(JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'ping', params: {} })), 1000);
};
setTimeout(() => { log('DONE'); process.exit(0); }, Number(secs) * 1000);
