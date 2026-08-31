// TraeWork CN（TRAE SOLO CN 桌面端）每日签到自动领取脚本
// 原理：TRAE SOLO CN 是 Electron 应用，带 --remote-debugging-port 启动后
//       通过 CDP 在 TraeWork 工作台页面执行 JS：
//       点开头像菜单 → 找到"每日签到领 200 积分"的签到按钮 → 点击 → 验证变为"今日已签"
// 用法：node traework_checkin.mjs [--keep-open]   （默认：脚本自己启动的应用领完后自动退出）
import { spawn, execSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const DIR = dirname(fileURLToPath(import.meta.url));
const PORT = 9223; // WorkBuddy 脚本占用 9222，这里错开

// 应用路径：环境变量 TRAEWORK_EXE 优先，其次 config.json 的 traeworkExe
function loadExePath() {
  if (process.env.TRAEWORK_EXE) return process.env.TRAEWORK_EXE;
  const cfgPath = join(DIR, 'config.json');
  if (existsSync(cfgPath)) {
    try {
      const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
      if (cfg.traeworkExe) return cfg.traeworkExe;
    } catch {}
  }
  console.error('未配置 TRAE SOLO CN 路径：请设置环境变量 TRAEWORK_EXE，或复制 config.example.json 为 config.json 并填写 traeworkExe');
  process.exit(1);
}

const EXE = loadExePath();
const PROC = 'TRAE SOLO CN.exe';
const KEEP_OPEN = process.argv.includes('--keep-open');
const LOG_FILE = join(DIR, 'traework_checkin.log');

const log = (msg) => {
  const line = `[${new Date().toLocaleString('zh-CN', { hour12: false })}] ${msg}`;
  console.log(line);
  try { appendFileSync(LOG_FILE, line + '\n'); } catch {}
};

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// 注入 TraeWork 工作台页面执行的签到逻辑
const PAGE_JS = `
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const q = (sel) => document.querySelector(sel);
  const docText = () => document.body.innerText || '';

  // 1. 等待头像账户按钮出现（应用刚启动时界面需要渲染，最多 30 秒）
  let trigger = null;
  for (let i = 0; i < 60; i++) {
    trigger = q('button[class*=accountTrigger]') || q('[class*=accountTrigger]');
    if (trigger) break;
    await sleep(500);
  }
  if (!trigger) return { ok: false, reason: '未找到头像账户按钮，界面可能未加载完成或未登录' };

  // 2. 点开头像菜单（若菜单本来就是展开的，第一次点击会收起，所以最多尝试两次）
  const findBtn = () => q('button[class*=accountCheckinButton]');
  let opened = false;
  for (let attempt = 0; attempt < 2 && !opened; attempt++) {
    trigger.click();
    for (let i = 0; i < 8; i++) { await sleep(500); if (findBtn()) { opened = true; break; } }
  }
  if (!opened) return { ok: false, reason: '无法打开头像菜单（未出现签到按钮）' };

  const btnLabel = () => (q('[class*=accountCheckinButtonLabel]')?.textContent || '').trim();

  // 3. 尚未签到时点击签到按钮（已签状态按钮文本为"今日已签"）
  let label = btnLabel();
  if (label && !label.includes('已签')) {
    findBtn().click();
    // 点击后轮询验证：按钮变为"今日已签"或出现成功提示
    for (let i = 0; i < 30; i++) {
      await sleep(500);
      label = btnLabel();
      if (label.includes('已签')) break;
      const t = docText();
      if (t.includes('签到成功') || t.includes('已获得 200')) break;
    }
  }
  if (!label) return { ok: false, reason: '菜单已打开但未找到签到按钮文本，界面可能改版' };

  // 4. 从弹窗内容里尽力读取积分余额（第一个千分位数字；用 textContent 避免动画期间 innerText 为空）
  let extra = '';
  try {
    const popText = q('[class*=accountPopoverContent]')?.textContent || '';
    const m = popText.match(/\\d{1,3}(?:,\\d{3})+/);
    if (m) extra = '，积分余额 ' + m[0];
  } catch {}

  // 5. 收起菜单（Esc，失败也不影响结果）
  try {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, which: 27, bubbles: true }));
  } catch {}

  if (label.includes('已签')) {
    return { ok: true, msg: '已签到（' + label + extra + '）' };
  }
  return { ok: false, reason: '点击已执行，但未见"今日已签"状态，请人工确认', labelAfter: label };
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

// 调试端口已就绪时，等待 TraeWork 页面 target 出现
async function findTraeWorkTarget(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const targets = await fetchJSON('/json');
      const t = targets.find(x => x.type === 'page'
        && (x.title.includes('TraeWork') || x.url.includes('solo-lite.html')));
      if (t) return t;
    } catch {}
    await sleep(1000);
  }
  return null;
}

function isRunning() {
  try {
    const out = execSync(`tasklist /FI "IMAGENAME eq ${PROC}" /NH`, { encoding: 'utf8' });
    return out.toLowerCase().includes('trae solo cn.exe');
  } catch { return false; }
}

function killApp() {
  try { execSync(`taskkill /IM "${PROC}" /F /T`, { stdio: 'ignore' }); } catch {}
}

function launchApp() {
  // detached 启动，脚本退出后应用继续运行
  spawn(EXE, [`--remote-debugging-port=${PORT}`], { detached: true, stdio: 'ignore' }).unref();
}

async function main() {
  log('=== 开始执行 TraeWork 每日签到任务 ===');

  // 优先复用已处于调试模式的应用实例（避免无谓重启用户正在用的窗口）
  let reused = false;
  let target = null;
  if (await waitCDPReady(3000)) {
    target = await findTraeWorkTarget(20000);
    if (target) {
      reused = true;
      log('检测到 TRAE 已处于调试模式，直接复用当前实例');
    }
  }

  let weLaunched = false;
  if (!target) {
    const wasRunning = isRunning();
    log(wasRunning ? '检测到 TRAE 正在运行，将重启为调试模式' : 'TRAE 未运行，将以调试模式启动');
    if (wasRunning) {
      // 已运行的实例没有调试端口时无法注入，统一重启为带端口模式
      killApp();
      await sleep(3000);
    }
    launchApp();
    weLaunched = true;

    if (!(await waitCDPReady(60000))) {
      log('失败：调试端口 60 秒内未就绪（若 9223 端口被其他应用占用也会导致此情况）');
      process.exit(1);
    }
    target = await findTraeWorkTarget(60000);
    if (!target) {
      log('失败：未找到 TraeWork 主页面 target');
      process.exit(1);
    }
  }

  log('已连接 TraeWork 主页面');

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
    log(`❌ ${result?.reason ?? '未知错误'}${result?.labelAfter ? '（按钮文本：' + result.labelAfter + '）' : ''}`);
  }

  // 自己启动的实例，签完关闭（复用的实例和 --keep-open 除外）
  if (weLaunched && !reused && !KEEP_OPEN) {
    await sleep(1500);
    killApp();
    log('已关闭自动启动的 TRAE');
  }
  log('=== 任务结束 ===\n');
  process.exit(result?.ok ? 0 : 1);
}

main();
