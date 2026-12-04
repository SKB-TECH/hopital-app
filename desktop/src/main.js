import { app, BrowserWindow, net } from 'electron';
import squirrelStartup from 'electron-squirrel-startup';
import { fileURLToPath } from 'node:url';

const portalUrl = 'https://doclyn.app/';
const portalOrigins = new Set(['https://doclyn.app', 'https://www.doclyn.app']);
const retryUrl = 'https://doclyn.app/?desktop-retry=1';
const disconnectedPage = fileURLToPath(new URL('./disconnected.html', import.meta.url));
const webPreferences = {
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  webSecurity: true,
};

function isPortal(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && portalOrigins.has(parsed.origin);
  } catch {
    return false;
  }
}

function isPortalPopup(url) {
  if (url === 'about:blank' || isPortal(url)) return true;
  return url.startsWith('blob:') && isPortal(url.slice(5));
}

function securePortalWindow(window, navigate) {
  const contents = window.webContents;
  contents.on('will-navigate', (event) => {
    if (!isPortal(event.url) || navigate?.(event.url) === false) event.preventDefault();
  });
  contents.on('will-redirect', (event) => {
    if (!isPortal(event.url)) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => isPortalPopup(url)
    ? { action: 'allow', overrideBrowserWindowOptions: { webPreferences } }
    : { action: 'deny' });
  contents.on('did-create-window', (child) => securePortalWindow(child));
}

function createWindow() {
  const window = new BrowserWindow({
    title: 'Doclyn',
    width: 1440,
    height: 920,
    minWidth: 760,
    minHeight: 520,
    backgroundColor: '#f4f6f8',
    autoHideMenuBar: true,
    webPreferences,
  });
  const contents = window.webContents;
  let disconnected = false;
  let opening = false;
  let checking = false;

  function showDisconnected() {
    if (window.isDestroyed() || disconnected) return;
    disconnected = true;
    for (const child of BrowserWindow.getAllWindows()) {
      if (child !== window) child.destroy();
    }
    void window.loadFile(disconnectedPage).catch(() => {});
  }

  async function openPortal() {
    if (window.isDestroyed() || opening) return;
    opening = true;
    disconnected = false;
    try {
      if (net.isOnline()) await window.loadURL(portalUrl);
      else showDisconnected();
    } catch {
      showDisconnected();
    } finally {
      opening = false;
    }
  }

  async function checkConnection() {
    if (window.isDestroyed() || disconnected || opening || checking) return;
    if (!net.isOnline()) {
      showDisconnected();
      return;
    }
    checking = true;
    try {
      const response = await net.fetch(portalUrl, {
        method: 'HEAD',
        cache: 'no-store',
        signal: AbortSignal.timeout(6000),
      });
      if (response.status >= 500) showDisconnected();
    } catch {
      showDisconnected();
    } finally {
      checking = false;
    }
  }

  securePortalWindow(window, (url) => {
    if (!disconnected) return true;
    if (url === retryUrl) void openPortal();
    return false;
  });
  contents.on('did-fail-load', (_event, errorCode, _description, url, mainFrame) => {
    if (mainFrame && errorCode !== -3 && isPortal(url)) showDisconnected();
  });
  contents.on('did-navigate', (_event, url, status) => {
    if (isPortal(url) && status >= 500) showDisconnected();
  });

  const timer = setInterval(() => void checkConnection(), 12000);
  window.on('closed', () => clearInterval(timer));
  void openPortal();
}

if (squirrelStartup || !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const window = BrowserWindow.getAllWindows().find((item) => !item.getParentWindow());
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
}
