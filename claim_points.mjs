// WorkBuddy 每日积分自动领取脚本
// 原理：WorkBuddy 是 Electron 应用，带 --remote-debugging-port 启动后
//       通过 CDP 在其壳层页面执行 JS，找到"Buddy 加油站"的领取按钮并点击。
// 用法：node claim_points.mjs [--keep-open]   （默认：脚本自己启动的 WorkBuddy 领完后自动退出）
import { spawn, execSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const DIR = dirname(fileURLToPath(import.meta.url));
const PORT = 9222;

// 应用路径：环境变量 WORKBUDDY_EXE 优先，其次 config.json 的 workbuddyExe
function loadExePath() {
  if (process.env.WORKBUDDY_EXE) return process.env.WORKBUDDY_EXE;
  const cfgPath = join(DIR, 'config.json');
  if (existsSync(cfgPath)) {
    try {
      const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
      if (cfg.workbuddyExe) return cfg.workbuddyExe;
    } catch {}
  }
  console.error('未配置 WorkBuddy 路径：请设置环境变量 WORKBUDDY_EXE，或复制 config.example.json 为 config.json 并填写 workbuddyExe');
  process.exit(1);
}

const EXE = loadExePath();
const KEEP_OPEN = process.argv.includes('--keep-open');
const LOG_FILE = join(DIR, 'claim_points.log');

const log = (msg) => {
  const line = `[${new Date().toLocaleString('zh-CN', { hour12: false })}] ${msg}`;
  console.log(line);
  try { appendFileSync(LOG_FILE, line + '\n'); } catch {}
};

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// 穿透 shadow DOM 的深度查询 + 领取逻辑，注入壳层页面执行
const PAGE_JS = `
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const deepAll = (sel) => {
    const out = [];
    const walk = (root) => {
      for (const el of root.querySelectorAll('*')) {
        if (el.matches(sel)) out.push(el);
        if (el.shadowRoot) walk(el.shadowRoot);
      }
    };
    walk(document);
    return out;
  };
  // 等待加油站组件渲染（最多 30 秒）
  let station = null;
  for (let i = 0; i < 60; i++) {
    station = deepAll('.fuel-station')[0];
    if (station) break;
    await sleep(500);
  }
  if (!station) return { ok: false, reason: '未找到积分组件 fuel-station，界面可能未登录或改版' };

  const findClaimBtn = () =>
    deepAll('.fuel-actions .fuel-btn').find(b => !b.classList.contains('fuel-secondary'));

  const state = () => {
    const btn = findClaimBtn();
    if (!btn) return null;
    return {
      txt: (btn.textContent || '').trim(),
      disabled: !!btn.disabled,
      visible: !!(btn.offsetWidth || btn.offsetHeight),
    };
  };

  // 若按钮不可见（面板收起），先展开：依次尝试胶囊按钮 / 展开箭头
  let s = state();
  if (s && !s.visible) {
    const capsule = deepAll('.growth-capsule')[0];
    if (capsule) capsule.click();
    await sleep(800);
    if (!state()?.visible) {
      const exp = deepAll('.fuel-expand-btn')[0];
      if (exp) exp.click();
      await sleep(800);
    }
    s = state();
  }
  if (!s) return { ok: false, reason: '未找到领取按钮' };
  if (s.disabled) return { ok: true, claimed: true, msg: '今日已领（按钮状态：' + s.txt + '）' };

  s = state();
  if (!s.visible) return { ok: false, reason: '领取按钮存在但不可见，无法点击' };

  findClaimBtn().click();

  // 点击后轮询验证：按钮变为 disabled（文本变为"今日已领"）即成功
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    const after = state();
    if (after?.disabled) return { ok: true, claimed: true, msg: '领取成功，按钮已变为：' + after.txt };
  }
  return { ok: false, reason: '点击已执行，但 10 秒内未见按钮变为已领状态，请人工确认', before: s };
})()
`;

async function cdpSend(wsUrl, method, params = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const id = 1;
    ws.onopen = () => ws.send(JSON.stringify({ id, method, params }));
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.id === id) {
        ws.close();
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      }
    };
    ws.onerror = () => reject(new Error('WebSocket 连接失败'));
  });
}

const fetchJSON = async (path) => {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`);
  return res.json();
};

async function waitCDPReady(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { await fetchJSON('/json/version'); return true; } catch {}
    await sleep(1000);
  }
  return false;
}

function isRunning() {
  try {
    const out = execSync('tasklist /FI "IMAGENAME eq WorkBuddy.exe" /NH', { encoding: 'utf8' });
    return out.toLowerCase().includes('workbuddy.exe');
  } catch { return false; }
}

function killApp() {
  try { execSync('taskkill /IM WorkBuddy.exe /F /T', { stdio: 'ignore' }); } catch {}
}

function launchApp() {
  // detached 启动，脚本退出后应用继续运行
  spawn(EXE, [`--remote-debugging-port=${PORT}`], { detached: true, stdio: 'ignore' }).unref();
}

async function main() {
  log('=== 开始执行 WorkBuddy 积分领取任务 ===');
  const wasRunning = isRunning();
  log(wasRunning ? '检测到 WorkBuddy 正在运行' : 'WorkBuddy 未运行，将以调试模式启动');

  if (wasRunning) {
    // 已运行的实例没有调试端口时无法注入，统一重启为带端口模式
    killApp();
    await sleep(3000);
  }
  launchApp();

  if (!(await waitCDPReady(60000))) {
    log('失败：调试端口 60 秒内未就绪');
    process.exit(1);
  }

  // 等待壳层页面 target 出现
  let target = null;
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const targets = await fetchJSON('/json');
    target = targets.find(t => t.type === 'page' && t.url.includes('index.html'));
    if (target) break;
    await sleep(1000);
  }
  if (!target) {
    log('失败：未找到 WorkBuddy 主页面 target');
    process.exit(1);
  }
  log('已连接 WorkBuddy 主页面');

  let result;
  try {
    const r = await cdpSend(target.webSocketDebuggerUrl, 'Runtime.evaluate', {
      expression: PAGE_JS,
      returnByValue: true,
      awaitPromise: true,
    });
    result = r.result?.value;
  } catch (e) {
    log(`失败：执行页面脚本出错 - ${e.message}`);
    process.exit(1);
  }

  if (result?.ok) {
    log(`✅ ${result.msg}`);
  } else {
    log(`❌ ${result?.reason ?? '未知错误'}`);
  }

  // 自己启动的实例，领完关闭（除非 --keep-open）
  if (!wasRunning && !KEEP_OPEN) {
    await sleep(1500);
    killApp();
    log('已关闭自动启动的 WorkBuddy');
  }
  log('=== 任务结束 ===\n');
  process.exit(result?.ok ? 0 : 1);
}

main();
