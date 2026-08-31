// 临时探测工具：连上 TRAE 调试端口，在 TraeWork 页面执行传入的 JS 文件
// 用法: node explore_cdp.mjs <js文件>
import { readFileSync } from 'node:fs';

const PORT = 9223;
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = targets.find(t => t.type === 'page' && t.title.includes('TraeWork')) || targets.find(t => t.type === 'page');
if (!page) { console.error('未找到 TraeWork 页面'); process.exit(1); }

const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); } };

const expr = readFileSync(process.argv[2], 'utf8');
const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
if (r.exceptionDetails) console.log('异常:', JSON.stringify(r.exceptionDetails.exception?.description ?? r.exceptionDetails, null, 2));
else console.log(JSON.stringify(r.result?.value, null, 2));
ws.close();
