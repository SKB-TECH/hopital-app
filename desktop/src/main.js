import { app, BrowserWindow, dialog, Menu, net } from 'electron';
import squirrelStartup from 'electron-squirrel-startup';
import { fileURLToPath } from 'node:url';

const portalUrl = 'https://doclyn.app/';
const portalOrigins = new Set(['https://doclyn.app', 'https://www.doclyn.app']);
const retryUrl = 'https://doclyn.app/?desktop-retry=1';
const disconnectedPage = fileURLToPath(new URL('./disconnected.html', import.meta.url));
const windowsIcon = fileURLToPath(new URL('../assets/doclyn.ico', import.meta.url));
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

function isPortalBlob(url) {
  return url.startsWith('blob:') && isPortal(url.slice(5));
}

function isDocumentPreview(url) {
  return isPortalBlob(url) || (isPortal(url) && /\/pdf(?:[?#]|$)/i.test(url));
}

function securePortalWindow(window, navigate) {
  const contents = window.webContents;
  const allowedNavigation = (url) => isPortal(url) || (!navigate && isPortalBlob(url));

  contents.on('will-navigate', (event) => {
    if (!allowedNavigation(event.url) || navigate?.(event.url) === false) event.preventDefault();
  });
  contents.on('will-redirect', (event) => {
    if (!allowedNavigation(event.url)) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    const preview = isDocumentPreview(url);
    if (!preview && url !== 'about:blank' && !isPortal(url)) return { action: 'deny' };
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        ...(preview ? { width: 1024, height: 780, backgroundColor: '#fff' } : {}),
        webPreferences: { ...webPreferences, plugins: preview },
      },
    };
  });
  contents.on('did-create-window', (child, { url }) => {
    securePortalWindow(child);
    if (!isPortalBlob(url) || !url.endsWith('#doclyn-report-preview')) return;
    const print = () => {
      if (child.isDestroyed() || !isPortalBlob(child.webContents.getURL())) return;
      child.webContents.print({ silent: false, printBackground: true }, (success, reason) => {
        if (!success && reason !== 'Print job canceled' && !child.isDestroyed()) {
          dialog.showErrorBox('Impression indisponible', 'Vérifiez que votre imprimante est disponible, puis réessayez.');
        }
      });
    };
    child.setMenu(Menu.buildFromTemplate([{
      label: 'Document',
      submenu: [{ label: 'Imprimer…', accelerator: 'CommandOrControl+P', click: print }, { role: 'close', label: 'Fermer' }],
    }]));
  });
}

function createWindow() {
  const window = new BrowserWindow({
    title: 'Doclyn',
    ...(process.platform === 'win32' ? { icon: windowsIcon } : {}),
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
