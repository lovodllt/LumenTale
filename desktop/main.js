const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { app, BrowserWindow, ipcMain, shell } = require("electron");

let backendServer = null;
let mainWindow = null;
const execFileAsync = promisify(execFile);

const revealFileInLinuxFileManager = async (targetPath) => {
  const targetUri = pathToFileURL(targetPath).href;
  const parentUri = pathToFileURL(path.dirname(targetPath)).href;

  for (const [command, args] of [
    [
      "gdbus",
      [
        "call",
        "--session",
        "--dest",
        "org.freedesktop.FileManager1",
        "--object-path",
        "/org/freedesktop/FileManager1",
        "--method",
        "org.freedesktop.FileManager1.ShowItems",
        `[\"${targetUri}\"]`,
        ""
      ]
    ],
    [
      "dbus-send",
      [
        "--session",
        "--dest=org.freedesktop.FileManager1",
        "--type=method_call",
        "--print-reply",
        "/org/freedesktop/FileManager1",
        "org.freedesktop.FileManager1.ShowItems",
        `array:string:${targetUri}`,
        "string:"
      ]
    ]
  ]) {
    try {
      await execFileAsync(command, args);
      return { ok: true, mode: "reveal" };
    } catch {}
  }

  for (const [command, args] of [
    ["xdg-open", [parentUri]],
    ["gio", ["open", parentUri]]
  ]) {
    try {
      await execFileAsync(command, args);
      return { ok: true, mode: "open-directory" };
    } catch {}
  }

  throw new Error("当前系统缺少可用的文件管理器定位能力。");
};

ipcMain.handle("lumentale:reveal-source-file", async (_event, filePath) => {
  if (typeof filePath !== "string" || !filePath.trim()) {
    throw new Error("无效的本地文件路径。");
  }
  const targetPath = path.normalize(filePath.trim());
  if (!path.isAbsolute(targetPath)) {
    throw new Error("只能打开绝对路径。");
  }

  if (fs.existsSync(targetPath)) {
    const stats = fs.statSync(targetPath);
    if (stats.isDirectory()) {
      const openError = await shell.openPath(targetPath);
      if (openError) {
        throw new Error(openError);
      }
      return { ok: true, mode: "open-directory" };
    }
    if (process.platform === "linux") {
      return revealFileInLinuxFileManager(targetPath);
    }
    shell.showItemInFolder(targetPath);
    return { ok: true, mode: "reveal" };
  }

  const parentDir = path.dirname(targetPath);
  if (!fs.existsSync(parentDir)) {
    throw new Error("本地目录不存在。");
  }

  const openError = await shell.openPath(parentDir);
  if (openError) {
    throw new Error(openError);
  }
  return { ok: true, mode: "open-directory" };
});

const createWindow = async () => {
  const backendPath = path.join(__dirname, "..", "backend", "src", "server.js");
  process.env.LUMENTALE_SERVE_FRONTEND = "1";

  const backendModule = await import(pathToFileURL(backendPath).href);
  backendServer = await backendModule.startServer({ port: 0 });

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 1200,
    minHeight: 800,
    backgroundColor: "#0f1115",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, "preload.js")
    }
  });

  await mainWindow.loadURL(`http://127.0.0.1:${backendServer.port}`);
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
};

const shutdownBackend = () => {
  if (!backendServer?.server) return Promise.resolve();
  return new Promise((resolve) => {
    backendServer.server.close(() => resolve());
  });
};

app.requestSingleInstanceLock();

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(() => {
  void createWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    void app.quit();
  }
});

app.on("before-quit", () => {
  void shutdownBackend();
});
