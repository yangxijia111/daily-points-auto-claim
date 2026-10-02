// 调试辅助工具：连上 Qoder 调试端口，在指定 target 执行传入的 JS 文件
// 用法: node qoder_cdp.mjs <js文件> [main|iframe]
//   main   —— Qoder 主页面（默认）
//   iframe —— Rewards 活动弹窗（需先在主页面打开用量面板和 Rewards）
import { readFileSync } from 'node:fs';

const PORT = 9224;
const which = process.argv[3] || 'main';
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = which === 'iframe'
  ? targets.find(t => t.url.includes('activity-iframe'))
  : targets.find(t => t.type === 'page' && t.url.includes('index.html')) || targets.find(t => t.type === 'page');
if (!page) { console.error(`未找到 Qoder ${which} 页面`); process.exit(1); }
console.log('目标:', page.url);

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
