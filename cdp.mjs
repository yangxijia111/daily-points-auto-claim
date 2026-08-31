// CDP 工具：连接 WorkBuddy 调试端口，在目标页面执行 JS
// 用法: node cdp.mjs eval "<js表达式>"
//       node cdp.mjs targets
const PORT = 9222;

async function getTargets() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json`);
  return res.json();
}

// 找到目标页面：优先 workbuddy.cn 的 iframe；可用第 3 个参数传 URL 关键字覆盖
async function pickTarget(kw) {
  const targets = await getTargets();
  const pages = targets.filter(t => t.type === 'page' || t.type === 'iframe');
  if (kw) return pages.find(t => t.url.includes(kw)) || pages[0];
  return pages.find(t => t.url.includes('workbuddy.cn')) || pages[0];
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    ws.onopen = () => resolve({
      send(method, params = {}) {
        return new Promise((res, rej) => {
          const msgId = ++id;
          pending.set(msgId, { res, rej });
          ws.send(JSON.stringify({ id: msgId, method, params }));
        });
      },
      close() { ws.close(); },
    });
    ws.onmessage = e => {
      const msg = JSON.parse(e.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
      }
    };
    ws.onerror = reject;
  });
}

const [cmd, ...rest] = process.argv.slice(2);

if (cmd === 'targets') {
  console.log(JSON.stringify(await getTargets(), null, 2));
} else if (cmd === 'eval') {
  // 用法: node cdp.mjs eval "<js>" [targetURL关键字]
  const expr = rest[0];
  const t = await pickTarget(rest[1]);
  const c = await connect(t.webSocketDebuggerUrl);
  // waitUntil: none 保证立即返回，由脚本自行轮询
  const r = await c.send('Runtime.evaluate', {
    expression: expr,
    returnByValue: true,
    awaitPromise: true,
  });
  console.log(JSON.stringify(r.result?.value ?? r.result, null, 2));
  c.close();
} else {
  console.log('用法: node cdp.mjs targets | eval "<js>"');
}
