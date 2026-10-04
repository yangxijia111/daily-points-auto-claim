# Daily Points Auto-Claim (WorkBuddy + TraeWork + Qoder)

<div align="center">

[简体中文](README.md) | **English**

[![Platform](https://img.shields.io/badge/platform-Windows-0078D6?logo=windows&logoColor=white)](https://www.microsoft.com/windows)
[![Runtime](https://img.shields.io/badge/Node.js-%3E%3D18-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Protocol](https://img.shields.io/badge/CDP-Chrome%20DevTools%20Protocol-4285F4?logo=googlechrome&logoColor=white)](https://chromedevtools.github.io/devtools-protocol/)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

Zero-dependency Windows automation scripts that inject JS into Electron apps via the Chrome DevTools Protocol to claim daily check-in points for WorkBuddy, TraeWork CN and Qoder CN. **Works even while the screen is locked.**

</div>

---

## 📋 Tasks

| Task | Target App | Reward | Default Schedule | Debug Port |
|---|---|---|---|---|
| WorkBuddy daily points | WorkBuddy | 100 pts/day from the "Buddy Fuel Station" | Daily **09:00** | 9222 |
| TraeWork daily check-in | TraeWork CN (TRAE SOLO CN desktop) | 200 Work-exclusive pts/day | Daily **09:05** | 9223 |
| Qoder daily credits | Qoder CN | 100 general Credits/day from the Rewards campaign | Daily **09:10 & 10:10** | 9224 |

> Qoder credits reset daily at **10:00 (UTC+8)**: 09:10 is the primary run, and 10:10 catches the freshly reset credits. The script is idempotent (skips when already claimed), so multiple runs per day are safe.

## ✨ Features

- **In-page JS clicks**: no simulated mouse/keyboard — works with a locked screen, minimized windows, at any resolution
- **Zero dependencies**: Node.js built-ins only (`fetch` / `WebSocket`), no `npm install` required
- **Idempotent & safe**: automatically skips when already claimed; re-running has no side effects
- **Verified results**: polls button state after clicking to confirm success; failures are logged with reasons
- **Catch-up runs**: with Windows Task Scheduler's `StartWhenAvailable`, missed runs execute at next boot
- **Persistent logs**: every run appends to a log file for easy troubleshooting

## 🔧 How It Works

All tasks share the same mechanism:

1. Launch the target Electron app with `--remote-debugging-port` (restart into debug mode if already running)
2. Find the main page target via the HTTP endpoint `/json` and open a CDP WebSocket connection
3. Inject JS into the page context via `Runtime.evaluate` to locate and click the claim/check-in button (WorkBuddy requires piercing the shadow DOM)
4. Poll the button state to verify the result, then clean up (apps started by the script are closed automatically)

Qoder works slightly differently: its Rewards campaign opens as a **cross-origin iframe** (`openapi.qoder.com.cn`). Since Qoder 0.4.3 the campaign dialog pops up automatically on launch whenever there are unclaimed rewards, so the script waits for it first; if it does not appear, it clicks "View my usage" → "Open Rewards" in the main page to open it. It then finds that iframe's own CDP target via `/json` and connects to it directly to claim (buttons inside the iframe use obfuscated class names, so they are located by text).

## 📦 Requirements

- Windows 10 / 11
- Node.js ≥ 18 (uses global `fetch` and `WebSocket`)
- WorkBuddy and/or TRAE SOLO CN, Qoder CN desktop clients, **logged in**

## 🚀 Quick Start

### 1. Clone the repository

```bash
git clone https://github.com/yangxijia111/daily-points-auto-claim.git
cd daily-points-auto-claim
```

### 2. Configure the app paths

Copy the config template and fill in the install paths on your machine:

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

> `config.json` is gitignored and will never be committed. You can also use the `WORKBUDDY_EXE` / `TRAEWORK_EXE` / `QODER_EXE` environment variables instead (they take precedence). If you only use one of the apps, just fill in the corresponding key.

### 3. Run manually to verify

```bash
node claim_points.mjs              # Claim WorkBuddy points (auto-closes apps it started)
node claim_points.mjs --keep-open  # Keep the app open afterwards

node traework_checkin.mjs              # TraeWork check-in
node traework_checkin.mjs --keep-open  # Keep the app open afterwards

node qoder_checkin.mjs              # Qoder daily 100 Credits
node qoder_checkin.mjs --keep-open  # Keep the app open afterwards
```

Exit codes: `0` success / `1` failure (see logs for the reason).

### 4. Register Windows Scheduled Tasks (daily automation)

Run PowerShell as Administrator:

```powershell
# WorkBuddy: daily at 09:00
$action = New-ScheduledTaskAction -Execute "node.exe" -Argument "claim_points.mjs" -WorkingDirectory "path\to\scripts"
$trigger = New-ScheduledTaskTrigger -Daily -At "09:00"
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable
Register-ScheduledTask -TaskName "WorkBuddy每日领积分" -Action $action -Trigger $trigger -Settings $settings

# TraeWork: daily at 09:05
$action = New-ScheduledTaskAction -Execute "node.exe" -Argument "traework_checkin.mjs" -WorkingDirectory "path\to\scripts"
$trigger = New-ScheduledTaskTrigger -Daily -At "09:05"
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable
Register-ScheduledTask -TaskName "TraeWork每日领积分" -Action $action -Trigger $trigger -Settings $settings

# Qoder: daily at 09:10 and 10:10 (credits reset at 10:00; the 10:10 run catches the new day's credits; idempotent, safe to re-run)
$action = New-ScheduledTaskAction -Execute "node.exe" -Argument "qoder_checkin.mjs" -WorkingDirectory "path\to\scripts"
$trigger1 = New-ScheduledTaskTrigger -Daily -At "09:10"
$trigger2 = New-ScheduledTaskTrigger -Daily -At "10:10"
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable
Register-ScheduledTask -TaskName "Qoder每日领Credits" -Action $action -Trigger $trigger1,$trigger2 -Settings $settings
```

> Make sure `node.exe` is on the system PATH, or use its full path in `-Execute`.

## 🗓️ Managing Scheduled Tasks

```powershell
# Check status
schtasks /Query /TN "WorkBuddy每日领积分"
schtasks /Query /TN "TraeWork每日领积分"
schtasks /Query /TN "Qoder每日领Credits"

# Trigger manually
schtasks /Run /TN "WorkBuddy每日领积分"
schtasks /Run /TN "TraeWork每日领积分"
schtasks /Run /TN "Qoder每日领Credits"

# Change the time (e.g. to 08:30)
$t = New-ScheduledTaskTrigger -Daily -At "08:30"
Set-ScheduledTask -TaskName "WorkBuddy每日领积分" -Trigger $t

# Delete a task
schtasks /Delete /TN "WorkBuddy每日领积分" /F
```

## 📁 File Overview

| File | Purpose |
|---|---|
| `claim_points.mjs` | WorkBuddy points main script (called by the scheduled task) |
| `traework_checkin.mjs` | TraeWork check-in main script (called by the scheduled task) |
| `qoder_checkin.mjs` | Qoder credits main script (called by the scheduled task) |
| `claim_points.log` | WorkBuddy run log — check here first when troubleshooting |
| `traework_checkin.log` | TraeWork run log — check here first when troubleshooting |
| `qoder_checkin.log` | Qoder run log — check here first when troubleshooting |
| `cdp.mjs` | WorkBuddy debug helper (run arbitrary JS over CDP) |
| `trae_cdp.mjs` | TraeWork debug helper (execute a JS file in the TraeWork page) |
| `qoder_cdp.mjs` | Qoder debug helper (execute a JS file in the Qoder main page or the Rewards iframe) |
| `config.example.json` | Config template — copy to `config.json` and fill in your local app paths |

Debug helper usage:

```bash
node cdp.mjs targets                 # List all WorkBuddy page targets
node cdp.mjs eval "<js expression>"  # Evaluate an expression in the WorkBuddy page
node trae_cdp.mjs probe.js           # Execute a JS file in the TraeWork page and print the result
node qoder_cdp.mjs probe.js          # Execute a JS file in the Qoder main page
node qoder_cdp.mjs probe.js iframe   # Execute a JS file in the Rewards iframe (open the dialog first)
```

## ⚠️ Notes

- **Login required**: all clients must stay logged in (normal usage is enough)
- **UI revamp risk**: if an app update changes class names or labels (`fuel-station` / `fuel-btn` for WorkBuddy, `accountTrigger` / `accountCheckinButton` for TraeWork, the "View my usage" / "Open Rewards" / claim-button labels for Qoder), the script logs a failure and leaves the app open — update the selectors in the corresponding `*_JS` constant
- **Port conflicts**: ports 9222 / 9223 / 9224 must be free
- Run logs (`*.log`) and your local config (`config.json`) are gitignored and never committed

## 📄 Disclaimer

This project is for personal learning and technical exchange only. It automates through the official clients' own debugging interface — it does not modify the apps or intercept network traffic. Users must comply with the terms of service of the respective applications and bear all consequences of using this project.

## 📜 License

[MIT](LICENSE)
