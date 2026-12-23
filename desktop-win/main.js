// CloneX for Windows: opens one window and starts the picture engine (Python) inside the app folder.
// The engine listens only on 127.0.0.1 with a secret token that changes on every launch, so nothing outside this PC can reach it.
const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require("electron");
const path = require("path");
const { spawn } = require("child_process");
const fs = require("fs");

// Everything the engine prints goes to <app data>/clonex.log (kept small), so a problem on any PC can be read without a debugger.
let logFile = "";
function logPath() { const dir = app.getPath("userData"); try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* exists */ } return path.join(dir, "clonex.log"); }
function log(line) { try { if (!logFile) { const dir = app.getPath("userData"); fs.mkdirSync(dir, { recursive: true }); logFile = path.join(dir, "clonex.log"); try { if (fs.statSync(logFile).size > 1e6) fs.writeFileSync(logFile, ""); } catch (_) { /* new file */ } } fs.appendFileSync(logFile, new Date().toISOString() + " " + String(line).replace(/\s+$/, "") + "\n"); } catch (_) { /* never block the app for a log */ } }

const TITLE = "CloneX \u2022 Duplicate Finder";
let win = null, engine = null, origin = "", quitting = false;

if (!app.requestSingleInstanceLock()) { app.quit(); } else {
  app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
}

const backendDir = () => (app.isPackaged ? path.join(process.resourcesPath, "backend") : path.join(__dirname, "build", process.platform === "linux" ? "linux-backend" : "backend"));

function startEngine() {
  return new Promise((resolve, reject) => {
    const dir = backendDir(), root = path.join(dir, "app_root");
    const py = process.platform === "win32" ? path.join(dir, "python", "python.exe") : (process.env.CLONEX_PY || (app.isPackaged ? path.join(dir, "python", "bin", "python3") : path.join(__dirname, "..", ".venv", "bin", "python")));
    const args = [path.join(root, "desktop_server.py"), "--data-dir", path.join(app.getPath("userData"), "data"), "--parent-pid", String(process.pid)];
    let err = "", out = "", done = false;
    engine = spawn(py, args, { cwd: root, windowsHide: true, env: { ...process.env, DIF_LOG_FILE: logPath(), PYTHONUTF8: "1", PYTHONDONTWRITEBYTECODE: "1", DIF_SUGGEST: "0", DIF_DEEP: "0" } });
    const fail = (m) => { if (!done) { done = true; clearTimeout(timer); reject(new Error(m)); } };
    const timer = setTimeout(() => fail("The engine did not answer within 60 seconds.\n" + err), 60000);
    engine.on("error", (e) => fail("Could not start the engine: " + e.message + "\n(" + py + ")"));
    engine.stderr.on("data", (d) => { err = (err + d).slice(-4000); log("engine output: " + d); });
    engine.stdout.on("data", (d) => {
      out += d; const nl = out.indexOf("\n");
      if (nl >= 0 && !done) { try { const hello = JSON.parse(out.slice(0, nl)); done = true; clearTimeout(timer); resolve(hello); } catch (e) { fail("The engine sent something unexpected: " + out.slice(0, 300)); } }
    });
    engine.on("exit", (code) => { if (!done) fail("The engine stopped (code " + code + ").\n" + err); else if (!quitting) { dialog.showErrorBox("CloneX", "The engine stopped. CloneX will close."); app.quit(); } });
  });
}

function makeWindow() {
  win = new BrowserWindow({
    width: 1344, height: 780, minWidth: 960, minHeight: 600, show: false, frame: false, backgroundColor: "#0e0f0f", title: TITLE,
    icon: path.join(__dirname, "build", "icon.ico"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  win.once("ready-to-show", () => win.show());
  win.on("page-title-updated", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));          // no pop-up windows
  win.webContents.on("will-navigate", (e, url) => { if (origin && !url.startsWith(origin)) e.preventDefault(); });
  win.on("closed", () => { win = null; });
  return win;
}

// Only our own page may use these.
const trusted = (e) => !!origin && !!e.senderFrame && e.senderFrame.url.startsWith(origin);
ipcMain.handle("win:minimize", (e) => { if (trusted(e)) win?.minimize(); });
ipcMain.handle("win:toggleMaximize", (e) => { if (trusted(e) && win) (win.isMaximized() ? win.unmaximize() : win.maximize()); });
ipcMain.handle("win:close", (e) => { if (trusted(e)) win?.close(); });
ipcMain.handle("win:isMaximized", (e) => (trusted(e) && win ? win.isMaximized() : false));
ipcMain.handle("pickFolder", async (e, title, startIn) => {
  if (!trusted(e) || !win) return null;
  const r = await dialog.showOpenDialog(win, { title, defaultPath: startIn || undefined, properties: ["openDirectory"] });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
});


// ---- Automatic updates (from GitHub Releases) ------------------------------------------------------------------------------------
// Works only in an installed app that was built with an update address (electron-builder writes resources/app-update.yml).
// It looks for a newer version on start and every 6 hours, downloads it quietly, and asks before restarting. Nothing is ever installed without a question.
let updating = false;
function setupUpdates(win) {
  if (!app.isPackaged) return;
  if (!fs.existsSync(path.join(process.resourcesPath, "app-update.yml"))) { log("updates: this build has no update address (local build), so it will not update itself"); return; }
  let autoUpdater;
  try { ({ autoUpdater } = require("electron-updater")); } catch (e) { log("updates: updater not available: " + e.message); return; }
  autoUpdater.logger = { info: (m) => log("updates: " + m), warn: (m) => log("updates: " + m), error: (m) => log("updates ERROR: " + m), debug: () => {} };
  autoUpdater.autoDownload = true; autoUpdater.autoInstallOnAppQuit = true; autoUpdater.allowPrerelease = false;
  autoUpdater.on("update-available", (i) => log("updates: version " + i.version + " found, downloading"));
  autoUpdater.on("update-not-available", () => log("updates: already the newest version (" + app.getVersion() + ")"));
  autoUpdater.on("error", (e) => log("updates ERROR: " + (e && e.message || e)));
  autoUpdater.on("update-downloaded", async (i) => {
    log("updates: version " + i.version + " is ready");
    const r = await dialog.showMessageBox(win, { type: "info", title: "CloneX", buttons: ["Restart now", "Later"], defaultId: 0, cancelId: 1,
      message: "A new version of CloneX (" + i.version + ") is ready.", detail: "Restart now to use it. Your folders, scans and classes stay as they are. If you choose Later, it installs the next time you close CloneX." });
    if (r.response === 0) { updating = true; autoUpdater.quitAndInstall(); }
  });
  const check = () => autoUpdater.checkForUpdates().catch((e) => log("updates: check failed: " + (e && e.message || e)));
  setTimeout(check, 20000); setInterval(check, 6 * 3600 * 1000);
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  const w = makeWindow();
  try {
    const hello = await startEngine();
    origin = "http://127.0.0.1:" + hello.port;
    log("engine started v" + hello.version + " on " + process.platform + " " + process.arch + "; self-test: " + JSON.stringify(hello.selftest || null));
    await w.loadURL(origin + "/auth?token=" + encodeURIComponent(hello.token));
    setupUpdates(w);
    const t = hello.selftest;
    if (t && !t.ok) {
      const r = await dialog.showMessageBox(w, { type: "warning", title: "CloneX", buttons: ["Open the log folder", "Continue"], defaultId: 1, cancelId: 1,
        message: "CloneX found a problem on this computer.",
        detail: "Matching pictures may not work correctly here:\n\n- " + (t.problems || []).join("\n- ") + "\n\nPlease send the file clonex.log to support. The button below opens its folder." });
      if (r.response === 0) shell.showItemInFolder(logFile || app.getPath("userData"));
    }
  } catch (e) {
    log("start failed: " + (e && e.message || e));
    origin = "";
    await w.loadFile(path.join(__dirname, "error.html"), { hash: encodeURIComponent(String(e.message || e)) });
    w.show();
  }
});
function stopEngine() { quitting = true; try { if (engine && !engine.killed) engine.kill(); } catch (_) { /* already gone */ } }
app.on("before-quit", stopEngine);
app.on("window-all-closed", () => { stopEngine(); app.quit(); });
