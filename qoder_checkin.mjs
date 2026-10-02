// Qoder CN 每日领取 100 Credits 脚本
// 原理：Qoder CN 是 Electron 应用，带 --remote-debugging-port 启动后：
//       1) 通过 CDP 在主页面依次点击"查看我的用量"→"打开 Rewards"，弹出活动弹窗
//       2) 活动弹窗是跨源 iframe（openapi.qoder.com.cn/growth-page/activity-iframe），
//          它自身是独立 CDP target，直接连上去执行领取逻辑
//       3) 活动页按钮使用混淆 class（部署即变），因此全部按文本/aria-label 定位
// 用法：node qoder_checkin.mjs [--keep-open]   （默认：脚本自己启动的 Qoder 领完后自动退出）
import { spawn, execSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const DIR = dirname(fileURLToPath(import.meta.url));
const PORT = 9224; // WorkBuddy 用 9222、TraeWork 用 9223，这里错开

// 应用路径：环境变量 QODER_EXE 优先，其次 config.json 的 qoderExe
function loadExePath() {
  if (process.env.QODER_EXE) return process.env.QODER_EXE;
  const cfgPath = join(DIR, 'config.json');
  if (existsSync(cfgPath)) {
    try {
      const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
      if (cfg.qoderExe) return cfg.qoderExe;
    } catch {}
  }
  console.error('未配置 Qoder CN 路径：请设置环境变量 QODER_EXE，或复制 config.example.json 为 config.json 并填写 qoderExe');
  process.exit(1);
}

const EXE = loadExePath();
const PROC = 'Qoder CN.exe';
const KEEP_OPEN = process.argv.includes('--keep-open');
const LOG_FILE = join(DIR, 'qoder_checkin.log');

const log = (msg) => {
  const line = `[${new Date().toLocaleString('zh-CN', { hour12: false })}] ${msg}`;
  console.log(line);
  try { appendFileSync(LOG_FILE, line + '\n'); } catch {}
};

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// 在主页面执行：打开用量面板 → 点开 Rewards，触发活动弹窗 iframe 创建
const OPEN_REWARDS_JS = `
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const findByLabel = (kw) => [...document.querySelectorAll('button')].find(b =>
    ((b.getAttribute('aria-label') || '') + ' ' + (b.textContent || '')).includes(kw));
  // 等"打开 Rewards"按钮出现（可能是用量面板未打开，点击触发按钮后出现）
  const waitRewards = async (loops) => {
    for (let i = 0; i < loops; i++) {
      const b = findByLabel('打开 Rewards');
      if (b && (b.offsetWidth || b.offsetHeight)) return b;
      await sleep(500);
    }
    return null;
  };

  // 1. 若活动弹窗已打开（主页面只剩"关闭"按钮），或面板已展开，直接拿到 Rewards 按钮
  let rewardsBtn = await waitRewards(4);

  // 2. 等左下角"查看我的用量"按钮出现（应用刚启动时界面需要渲染，最多 60 秒）
  if (!rewardsBtn) {
    let usageBtn = null;
    for (let i = 0; i < 120; i++) {
      usageBtn = findByLabel('查看我的用量');
      if (usageBtn) break;
      await sleep(500);
    }
    if (!usageBtn) return { ok: false, reason: '未找到"查看我的用量"按钮，界面可能未加载完成或未登录' };

    // 3. 打开用量面板等 Rewards 出现；面板是 toggle，偶发点击丢失时补点一次
    for (let attempt = 0; attempt < 2 && !rewardsBtn; attempt++) {
      usageBtn.click();
      rewardsBtn = await waitRewards(20);
    }
  }
  if (!rewardsBtn) return { ok: false, reason: '用量面板已尝试打开，但未找到"打开 Rewards"入口（活动可能已下线）' };

  // 4. 打开活动弹窗（跨源 iframe 由宿主创建，随后脚本从 CDP target 列表里找它）
  rewardsBtn.click();
  return { ok: true };
})()
`;

// 在活动 iframe 里执行：找到"每天领 100 Credits"卡片的领取按钮并领取，完成后关闭弹窗
const CLAIM_JS = `
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // 领取按钮：文本含"领取"（未领时为"立即领取/领取"，已领后为"已领取"且 disabled）
  const findClaimBtn = () => [...document.querySelectorAll('button')].find(b =>
    (b.textContent || '').includes('领取'));

  // 等活动卡片渲染（最多 20 秒）
  let btn = null;
  for (let i = 0; i < 40; i++) {
    btn = findClaimBtn();
    if (btn) break;
    await sleep(500);
  }
  if (!btn) return { ok: false, reason: '活动页未渲染出领取按钮，活动可能已下线或网络异常' };

  const state = () => {
    const b = findClaimBtn();
    if (!b) return null;
    return { txt: (b.textContent || '').trim().replace(/\\s+/g, ' '), disabled: !!b.disabled };
  };

  let s = state();
  if (s.disabled || s.txt.includes('已领取')) {
    closeDialog();
    return { ok: true, claimed: false, msg: '今日已领取（按钮状态：' + s.txt + '）' };
  }

  // 未领取：点击并轮询验证变为"已领取"
  findClaimBtn().click();
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    const after = state();
    if (after && (after.disabled || after.txt.includes('已领取'))) {
      closeDialog();
      return { ok: true, claimed: true, msg: '领取成功 +100 Credits，按钮已变为：' + after.txt };
    }
  }
  return { ok: false, reason: '点击已执行，但 20 秒内未见按钮变为已领取状态，请人工确认', before: s };

  // 关闭活动弹窗（失败不影响结果）
  function closeDialog() {
    try {
      const close = [...document.querySelectorAll('button')].find(b =>
        (b.getAttribute('aria-label') || '').includes('关闭活动'));
      if (close) close.click();
    } catch {}
  }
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

// 调试端口已就绪时，等待 Qoder 主页面 target 出现
async function findMainTarget(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const targets = await fetchJSON('/json');
      const t = targets.find(x => x.type === 'page' && x.url.includes('index.html'));
      if (t) return t;
    } catch {}
    await sleep(1000);
  }
  return null;
}

// 等待活动弹窗 iframe target 出现（点击"打开 Rewards"后由宿主创建）
async function findActivityIframe(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const targets = await fetchJSON('/json');
      const t = targets.find(x => (x.type === 'iframe' || x.type === 'page') && x.url.includes('activity-iframe'));
      if (t) return t;
    } catch {}
    await sleep(1000);
  }
  return null;
}

function isRunning() {
  try {
    const out = execSync(`tasklist /FI "IMAGENAME eq ${PROC}" /NH`, { encoding: 'utf8' });
    return out.toLowerCase().includes('qoder cn.exe');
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
  log('=== 开始执行 Qoder 每日领取 Credits 任务 ===');

  // 优先复用已处于调试模式的实例（避免无谓重启用户正在用的窗口）
  let reused = false;
  let target = null;
  if (await waitCDPReady(3000)) {
    target = await findMainTarget(20000);
    if (target) {
      reused = true;
      log('检测到 Qoder 已处于调试模式，直接复用当前实例');
    }
  }

  let weLaunched = false;
  if (!target) {
    const wasRunning = isRunning();
    log(wasRunning ? '检测到 Qoder 正在运行，将重启为调试模式' : 'Qoder 未运行，将以调试模式启动');
    if (wasRunning) {
      // 已运行的实例没有调试端口时无法注入，统一重启为带端口模式
      killApp();
      await sleep(3000);
    }
    launchApp();
    weLaunched = true;

    if (!(await waitCDPReady(60000))) {
      log('失败：调试端口 60 秒内未就绪（若 9224 端口被其他应用占用也会导致此情况）');
      process.exitCode = 1;
      return;
    }
    target = await findMainTarget(60000);
    if (!target) {
      log('失败：未找到 Qoder 主页面 target');
      process.exitCode = 1;
      return;
    }
  }

  log('已连接 Qoder 主页面');

  // 第一步：若活动弹窗已打开（复用实例时可能残留），直接跳到领取步骤
  let iframe = await findActivityIframe(2000);

  // 第二步：在主页面打开 Rewards 活动弹窗
  if (!iframe) {
    let opened;
    try {
      const r = await cdpSend(target.webSocketDebuggerUrl, 'Runtime.evaluate', {
        expression: OPEN_REWARDS_JS,
        returnByValue: true,
        awaitPromise: true,
        userGesture: true,
      });
      opened = r.result?.value;
    } catch (e) {
      log(`失败：打开 Rewards 出错 - ${e.message}`);
      process.exitCode = 1;
      return;
    }
    if (!opened?.ok) {
      log(`❌ ${opened?.reason ?? '未知错误'}`);
      process.exitCode = 1;
      return;
    }

    // 等活动弹窗 iframe 出现并连接
    iframe = await findActivityIframe(30000);
    if (!iframe) {
      log('❌ 未出现活动弹窗 iframe（点击已执行，可能是网络问题或活动下线）');
      process.exitCode = 1;
      return;
    }
  }
  log('已连接 Rewards 活动页');

  // 第三步：在活动页里领取
  let result;
  try {
    const r = await cdpSend(iframe.webSocketDebuggerUrl, 'Runtime.evaluate', {
      expression: CLAIM_JS,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    });
    result = r.result?.value;
  } catch (e) {
    log(`失败：执行领取脚本出错 - ${e.message}`);
    process.exitCode = 1;
    return;
  }

  if (result?.ok) {
    log(`✅ ${result.msg}`);
  } else {
    log(`❌ ${result?.reason ?? '未知错误'}${result?.before ? '（点击前按钮状态：' + result.before.txt + '）' : ''}`);
  }

  // 自己启动的实例，领完关闭（复用的实例和 --keep-open 除外）
  if (weLaunched && !reused && !KEEP_OPEN) {
    await sleep(2000);
    killApp();
    log('已关闭自动启动的 Qoder');
  }
  log('=== 任务结束 ===\n');
  // 不用 process.exit 强退：WebSocket 未清理完时强退会触发 Windows 上 libuv 断言
  process.exitCode = result?.ok ? 0 : 1;
}

main();
