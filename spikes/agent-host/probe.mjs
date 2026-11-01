// Minimal AHP client: connects, initializes, then calls any extra methods.
// usage: node probe.mjs <ws-url> <clientId> [method paramsJson]...
const [url, clientId, ...rest] = process.argv.slice(2);
const ws = new WebSocket(url);
let id = 0;
const pending = new Map();
const send = (method, params) => new Promise((res) => {
  const i = ++id; pending.set(i, res);
  ws.send(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }));
});
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id !== undefined && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  else console.log('NOTIFY', JSON.stringify(m).slice(0, 400));
};
ws.onerror = (e) => { console.log('ERR', e.message); process.exit(1); };
ws.onopen = async () => {
  // RECONNECT=<json> sends `reconnect` as the first message instead of `initialize`.
  const init = process.env.RECONNECT ? await send('reconnect', JSON.parse(process.env.RECONNECT)) : await send('initialize', { channel: 'ahp-root://', protocolVersions: ['1.0.0'], clientId, clientInfo: { name: 'vsagent-probe', version: '0' } });
  console.log('INIT', JSON.stringify(init).slice(0, 1500));
  for (let i = 0; i < rest.length; i += 2) {
    const r = await send(rest[i], JSON.parse(rest[i + 1]));
    console.log(rest[i], JSON.stringify(r).slice(0, 1500));
  }
  setTimeout(() => process.exit(0), 1500);
};
