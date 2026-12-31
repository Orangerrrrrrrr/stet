const { app, BrowserWindow, ipcMain, dialog, safeStorage, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const IS_DEV = process.env.STET_DEV === '1' || !app.isPackaged;
const DEV_SERVER_URL = process.env.STET_DEV_URL || 'http://127.0.0.1:5173';

let mainWindow = null;

function getSecretsFilePath() {
  return path.join(app.getPath('userData'), 'stet-secrets.json');
}

function readSecretsStore() {
  try {
    const filePath = getSecretsFilePath();
    if (!fs.existsSync(filePath)) return {};
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return {};
  }
}

function writeSecretsStore(store) {
  const filePath = getSecretsFilePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(store, null, 2), 'utf8');
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#e9e7e1',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:maximized-changed', true);
  });

  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:maximized-changed', false);
  });

  // Open external links in the user's default browser rather than inside the app window
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  if (IS_DEV) {
    mainWindow.loadURL(DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

// ========== Window Controls IPC ==========
ipcMain.handle('window:minimize', () => {
  mainWindow?.minimize();
});

ipcMain.handle('window:toggleMaximize', () => {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
    return false;
  }
  mainWindow.maximize();
  return true;
});

ipcMain.handle('window:close', () => {
  mainWindow?.close();
});

ipcMain.handle('window:isMaximized', () => {
  return mainWindow ? mainWindow.isMaximized() : false;
});

ipcMain.handle('window:setBackgroundColor', (_event, color) => {
  if (mainWindow && typeof color === 'string') {
    mainWindow.setBackgroundColor(color);
  }
});

// ========== Native CORS-Free LLM Proxy IPC ==========
ipcMain.handle('llm:fetch', async (_event, payload) => {
  const { targetUrl, headers, body } = payload || {};
  if (!targetUrl || typeof targetUrl !== 'string') {
    throw new Error('Missing targetUrl');
  }
  const parsed = new URL(targetUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Disallowed URL protocol');
  }

  const response = await fetch(targetUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(headers || {}),
    },
    body: JSON.stringify(body),
  });

  const text = await response.text();
  return {
    ok: response.ok,
    status: response.status,
    text,
  };
});

// ========== Native OS Save File Dialog IPC ==========
ipcMain.handle('dialog:saveFile', async (_event, options) => {
  const { defaultName, content, filters } = options || {};
  if (!mainWindow) return { canceled: true };

  const result = await dialog.showSaveDialog(mainWindow, {
    defaultPath: defaultName || 'Stet-修订稿.md',
    filters: filters || [
      { name: 'Markdown', extensions: ['md'] },
      { name: 'Text', extensions: ['txt'] },
      { name: 'JSON', extensions: ['json'] },
    ],
  });

  if (result.canceled || !result.filePath) {
    return { canceled: true };
  }

  fs.writeFileSync(result.filePath, String(content ?? ''), 'utf8');
  return { canceled: false, filePath: result.filePath };
});

// ========== Electron safeStorage Encrypted API Keys IPC ==========
ipcMain.handle('secrets:save', (_event, { key, value }) => {
  if (!key || typeof key !== 'string') return { ok: false };
  const store = readSecretsStore();
  if (!value) {
    delete store[key];
    writeSecretsStore(store);
    return { ok: true, encrypted: true };
  }
  if (safeStorage.isEncryptionAvailable()) {
    const enc = safeStorage.encryptString(String(value));
    store[key] = { encrypted: true, data: enc.toString('base64') };
  } else {
    store[key] = { encrypted: false, data: String(value) };
  }
  writeSecretsStore(store);
  return { ok: true, encrypted: safeStorage.isEncryptionAvailable() };
});

ipcMain.handle('secrets:loadAll', () => {
  const store = readSecretsStore();
  const out = {};
  for (const [key, entry] of Object.entries(store)) {
    if (!entry || typeof entry.data !== 'string') continue;
    try {
      if (entry.encrypted && safeStorage.isEncryptionAvailable()) {
        out[key] = safeStorage.decryptString(Buffer.from(entry.data, 'base64'));
      } else {
        out[key] = entry.data;
      }
    } catch {
      // Ignore corrupt or migrated credential entries
    }
  }
  return out;
});

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
