# 每日积分自动领取（WorkBuddy + TraeWork + Qoder）

<div align="center">

**简体中文** | [English](README_EN.md)

[![Platform](https://img.shields.io/badge/platform-Windows-0078D6?logo=windows&logoColor=white)](https://www.microsoft.com/windows)
[![Runtime](https://img.shields.io/badge/Node.js-%3E%3D18-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Protocol](https://img.shields.io/badge/CDP-Chrome%20DevTools%20Protocol-4285F4?logo=googlechrome&logoColor=white)](https://chromedevtools.github.io/devtools-protocol/)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

零依赖的 Windows 定时自动化脚本：通过 Chrome DevTools Protocol 在 Electron 应用页面内注入 JS，每天自动领取 WorkBuddy、TraeWork CN 和 Qoder CN 的签到积分。**锁屏也能正常运行。**

</div>

---

## 📋 任务一览

| 任务 | 目标应用 | 收益 | 默认定时 | 调试端口 |
|---|---|---|---|---|
| WorkBuddy 每日领积分 | WorkBuddy | “Buddy 加油站”每日 100 积分 | 每天 **09:00** | 9222 |
| TraeWork 每日签到 | TraeWork CN（TRAE SOLO CN 桌面端） | 每日签到 200 Work 专属积分 | 每天 **09:05** | 9223 |
| Qoder 每日领 Credits | Qoder CN | Rewards 活动每日 100 通用 Credits | 每天 **09:10 及 10:10** | 9224 |

> Qoder 的 Credits 每日 **10:00（UTC+8）刷新**：09:10 为主运行时间，10:10 兜底补领当天刷新后的额度。脚本幂等（已领取自动跳过），一天多次运行无副作用。

## ✨ 特性

- **页面内 JS 点击**：不是模拟鼠标/键盘，锁屏、窗口最小化、任意分辨率下都能正常领取
- **零依赖**：只使用 Node.js 内置 API（`fetch` / `WebSocket`），无需 `npm install`
- **幂等安全**：已领取/已签到时自动跳过，重复运行不会产生副作用
- **结果验证**：点击后轮询按钮状态确认领取成功，失败时写出带原因的日志
- **自动补跑**：配合 Windows 计划任务的 `StartWhenAvailable`，到点时电脑没开机，开机后自动补跑
- **日志留存**：每次运行追加写入日志文件，排查问题有据可查

## 🔧 工作原理

三个任务原理相同：

1. 目标应用（Electron）以 `--remote-debugging-port` 调试模式启动（已运行则重启为调试模式）
2. 通过 HTTP 端点 `/json` 找到主页面 target，用 WebSocket 建立 CDP 连接
3. 通过 `Runtime.evaluate` 在页面上下文注入 JS，定位领取/签到按钮并点击（WorkBuddy 需穿透 shadow DOM）
4. 轮询按钮状态变化验证结果，随后恢复现场（脚本自己启动的应用自动关闭）

Qoder 略有不同：其 Rewards 活动弹窗是**跨源 iframe**（`openapi.qoder.com.cn`）。Qoder 0.4.3+ 在有待领取权益时启动后会自动弹出该活动，脚本优先等待弹窗出现；未自动弹出时再在主页面点击“查看我的用量”→“打开 Rewards”触发。随后从 `/json` 里找到该 iframe 自身的 CDP target 直连进去领取（iframe 内按钮使用混淆 class，故按文本定位）。

## 📦 环境要求

- Windows 10 / 11
- Node.js ≥ 18（用到全局 `fetch` 和 `WebSocket`）
- WorkBuddy 和/或 TRAE SOLO CN、Qoder CN 桌面端，且**保持已登录状态**

## 🚀 快速开始

### 1. 克隆仓库

```bash
git clone https://github.com/yangxijia111/daily-points-auto-claim.git
cd daily-points-auto-claim
```

### 2. 配置应用路径

复制配置模板并填入你本机的应用安装路径：

```bash
cp config.example.json config.json
```

```json
{
  "workbuddyExe": "C:\\Path\\To\\WorkBuddy.exe",
  "traeworkExe": "C:\\Path\\To\\TRAE SOLO CN.exe",
  "qoderExe": "C:\\Path\\To\\Qoder CN.exe"
}
```

> `config.json` 已在 `.gitignore` 中，不会被提交。也可以用环境变量 `WORKBUDDY_EXE` / `TRAEWORK_EXE` / `QODER_EXE` 代替（优先级更高）。只用一个应用的话，只填对应的键即可。

### 3. 手动运行验证

```bash
node claim_points.mjs              # WorkBuddy 领积分（脚本自己启动的应用领完自动关闭）
node claim_points.mjs --keep-open  # 领完后保持应用打开

node traework_checkin.mjs              # TraeWork 签到
node traework_checkin.mjs --keep-open  # 签完后保持应用打开

node qoder_checkin.mjs              # Qoder 领取每日 100 Credits
node qoder_checkin.mjs --keep-open  # 领完后保持应用打开
```

退出码：`0` 成功 / `1` 失败（失败原因见日志）。

### 4. 注册 Windows 计划任务（每天自动运行）

以管理员身份运行 PowerShell：

```powershell
# WorkBuddy：每天 09:00
$action = New-ScheduledTaskAction -Execute "node.exe" -Argument "claim_points.mjs" -WorkingDirectory "脚本所在目录"
$trigger = New-ScheduledTaskTrigger -Daily -At "09:00"
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable
Register-ScheduledTask -TaskName "WorkBuddy每日领积分" -Action $action -Trigger $trigger -Settings $settings

# TraeWork：每天 09:05
$action = New-ScheduledTaskAction -Execute "node.exe" -Argument "traework_checkin.mjs" -WorkingDirectory "脚本所在目录"
$trigger = New-ScheduledTaskTrigger -Daily -At "09:05"
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable
Register-ScheduledTask -TaskName "TraeWork每日领积分" -Action $action -Trigger $trigger -Settings $settings

# Qoder：每天 09:10 与 10:10（Credits 每日 10:00 刷新，10:10 兜底补领，脚本幂等可重复运行）
$action = New-ScheduledTaskAction -Execute "node.exe" -Argument "qoder_checkin.mjs" -WorkingDirectory "脚本所在目录"
$trigger1 = New-ScheduledTaskTrigger -Daily -At "09:10"
$trigger2 = New-ScheduledTaskTrigger -Daily -At "10:10"
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable
Register-ScheduledTask -TaskName "Qoder每日领Credits" -Action $action -Trigger $trigger1,$trigger2 -Settings $settings
```

> 需确保 `node.exe` 在系统 PATH 中，或在 `-Execute` 中写 Node 的完整路径。

## 🗓️ 计划任务管理

```powershell
# 查看状态
schtasks /Query /TN "WorkBuddy每日领积分"
schtasks /Query /TN "TraeWork每日领积分"
schtasks /Query /TN "Qoder每日领Credits"

# 手动触发
schtasks /Run /TN "WorkBuddy每日领积分"
schtasks /Run /TN "TraeWork每日领积分"
schtasks /Run /TN "Qoder每日领Credits"

# 修改时间（例如改成 08:30）
$t = New-ScheduledTaskTrigger -Daily -At "08:30"
Set-ScheduledTask -TaskName "WorkBuddy每日领积分" -Trigger $t

# 删除任务
schtasks /Delete /TN "WorkBuddy每日领积分" /F
```

## 📁 文件说明

| 文件 | 作用 |
|---|---|
| `claim_points.mjs` | WorkBuddy 领积分主脚本（计划任务调用） |
| `traework_checkin.mjs` | TraeWork 签到主脚本（计划任务调用） |
| `qoder_checkin.mjs` | Qoder 领 Credits 主脚本（计划任务调用） |
| `claim_points.log` | WorkBuddy 运行日志，排查问题先看这里 |
| `traework_checkin.log` | TraeWork 运行日志，排查问题先看这里 |
| `qoder_checkin.log` | Qoder 运行日志，排查问题先看这里 |
| `cdp.mjs` | WorkBuddy 调试辅助工具（手动连 CDP 执行任意 JS） |
| `trae_cdp.mjs` | TraeWork 调试辅助工具（在 TraeWork 页面执行指定 JS 文件） |
| `qoder_cdp.mjs` | Qoder 调试辅助工具（在 Qoder 主页面或 Rewards 活动页执行指定 JS 文件） |
| `config.example.json` | 配置模板，复制为 `config.json` 后填写本机应用路径 |

调试工具用法：

```bash
node cdp.mjs targets            # 列出 WorkBuddy 所有页面 target
node cdp.mjs eval "<js表达式>"   # 在 WorkBuddy 页面执行表达式
node trae_cdp.mjs 探测脚本.js    # 在 TraeWork 页面执行任意 JS 文件并打印结果
node qoder_cdp.mjs 探测脚本.js           # 在 Qoder 主页面执行 JS 文件
node qoder_cdp.mjs 探测脚本.js iframe    # 在 Rewards 活动页 iframe 执行 JS 文件（需先打开活动弹窗）
```

## ⚠️ 注意事项

- **依赖登录态**：三个客户端需保持已登录（平时正常使用即可）
- **界面改版风险**：若应用更新导致定位失效（WorkBuddy 的 `fuel-station` / `fuel-btn`，TraeWork 的 `accountTrigger` / `accountCheckinButton`，Qoder 的“查看我的用量”/“打开 Rewards”/“领取”按钮文案），脚本会写失败日志并保留现场，需更新脚本中对应的选择器/文案
- **端口冲突**：9222 / 9223 / 9224 被其他应用占用会导致启动失败
- 运行日志（`*.log`）与本地配置（`config.json`）已在 `.gitignore` 中，不会被提交

## 📄 免责声明

本项目仅供个人学习与技术交流使用，通过官方客户端自身的调试接口完成自动化，不修改应用本体、不拦截网络请求。使用者需自行遵守相关应用的用户协议，因使用本项目产生的任何后果由使用者自行承担。

## 📜 License

[MIT](LICENSE)
