import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [executable, developmentApp] = process.argv.slice(2);
assert.ok(executable, 'Indiquez le chemin de l’exécutable Doclyn.');
const profile = await mkdtemp(join(tmpdir(), 'doclyn-offline-startup-'));
const { ELECTRON_RUN_AS_NODE: _nodeMode, ...guiEnvironment } = process.env;
const processArguments = [
  ...(developmentApp ? [resolve(developmentApp)] : []),
  `--user-data-dir=${profile}`,
  '--remote-debugging-address=127.0.0.1',
  '--remote-debugging-port=0',
  '--no-proxy-server',
  '--host-resolver-rules=MAP doclyn.app 127.0.0.1, MAP www.doclyn.app 127.0.0.1',
];

const app = spawn(resolve(executable), processArguments, {
  env: guiEnvironment,
  stdio: ['ignore', 'ignore', 'pipe'],
  windowsHide: false,
});
let output = '';
let launchError;
app.stderr.setEncoding('utf8');
app.stderr.on('data', (chunk) => { output = (output + chunk).slice(-6000); });
app.on('error', (error) => { launchError = error; });
const terminated = new Promise((resolve) => app.once('close', resolve));

async function readOfflineWindow() {
  const [port] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/);
  assert.match(port, /^\d+$/);
  const origin = `http://127.0.0.1:${port}`;
  const response = await fetch(origin + '/json/list', { signal: AbortSignal.timeout(1500) });
  const targets = await response.json();
  return {
    target: targets.find(({ type, url }) => type === 'page' && url.startsWith('file:') && url.endsWith('/disconnected.html')),
    portalWindow: targets.some(({ type, url }) => type === 'page' && /^https:\/\/(www\.)?doclyn\.app\//.test(url)),
  };
}

async function readInterface(webSocketDebuggerUrl) {
  const address = new URL(webSocketDebuggerUrl);
  address.hostname = '127.0.0.1';
  const socket = new WebSocket(address);
  try {
    const event = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Lecture de la fenêtre hors connexion expirée.')), 5000);
      socket.addEventListener('open', () => socket.send(JSON.stringify({
        id: 1, method: 'Runtime.evaluate', params: {
          expression: `(async () => {
            if (document.readyState === 'loading') {
              await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
            }
            const snapshot = await window.doclynOffline?.read();
            return {
              notice: document.querySelector('#workspace-connection')?.textContent?.trim(),
              workspace: Boolean(document.querySelector('#workspace-nav')),
              preparedProfile: snapshot?.available,
            };
          })()`,
          returnByValue: true, awaitPromise: true,
        },
      })), { once: true });
      socket.addEventListener('error', () => {
        clearTimeout(timeout);
        reject(new Error('La fenêtre de test ne répond pas.'));
      }, { once: true });
      socket.addEventListener('message', ({ data }) => {
        const response = JSON.parse(data);
        if (response.id !== 1) return;
        clearTimeout(timeout);
        resolve(response);
      });
    });
    assert.equal(event.result?.exceptionDetails, undefined);
    return event.result?.result?.value;
  } finally {
    socket.close();
  }
}

try {
  const deadline = Date.now() + 30000;
  let window;
  while (Date.now() < deadline) {
    if (launchError) throw launchError;
    if (app.exitCode !== null) throw new Error(`Doclyn a quitté au démarrage (${app.exitCode}).`);
    window = await readOfflineWindow().catch(() => null);
    if (window?.target) break;
    await delay(250);
  }
  assert.ok(window?.target, 'L’écran hors connexion doit s’ouvrir alors que le portail est inaccessible.');
  assert.equal(window.portalWindow, false, 'La fenêtre du portail doit avoir basculé vers la vue locale.');
  assert.deepEqual(await readInterface(window.target.webSocketDebuggerUrl), {
    notice: 'Mode hors connexion', workspace: true, preparedProfile: false,
  });
  const database = await readFile(join(profile, 'doclyn-offline.sqlite'));
  assert.equal(database.subarray(0, 16).toString('ascii'), 'SQLite format 3\0');
  console.log('Le programme Doclyn ouvre son écran hors connexion avec la passerelle SQLite active.');
} catch (error) {
  if (output) console.error(output);
  throw error;
} finally {
  if (app.pid && app.exitCode === null) app.kill();
  await Promise.race([terminated, delay(5000)]);
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
