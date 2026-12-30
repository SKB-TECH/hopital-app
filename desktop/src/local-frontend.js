import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';

function allocateLoopbackPort() {
  return new Promise((resolve, reject) => {
    const socket = createServer();
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => {
      const { port } = socket.address();
      socket.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

export function createLocalFrontend({ directory, fork, fetch, onExit }) {
  let child;
  let startup;
  let closed = false;
  const entry = join(directory, 'server.js');

  function start() {
    if (closed || !existsSync(entry)) return Promise.resolve(null);
    startup ??= launch().catch(() => null).then((origin) => {
      if (!origin) startup = undefined;
      return origin;
    });
    return startup;
  }

  async function launch() {
    const port = await allocateLoopbackPort();
    if (closed) return null;
    const origin = `http://127.0.0.1:${port}`;
    const proof = randomUUID();
    const systemEnv = Object.fromEntries(
      ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'PATH'].flatMap((key) =>
        typeof process.env[key] === 'string' ? [[key, process.env[key]]] : []),
    );
    const processHandle = fork(entry, [], {
      cwd: directory,
      env: { ...systemEnv, HOSTNAME: '127.0.0.1', PORT: String(port), NEXT_TELEMETRY_DISABLED: '1', DOCLYN_DESKTOP_RUNTIME_PROOF: proof },
      stdio: 'ignore',
      serviceName: 'Doclyn Frontend',
    });
    child = processHandle;
    let ready = false;
    processHandle.once('exit', () => {
      if (child === processHandle) {
        child = undefined;
        if (ready) {
          startup = undefined;
          onExit?.(origin);
        }
      }
    });
    for (let attempt = 0; attempt < 40 && !closed && child === processHandle; attempt++) {
      const response = await fetch(`${origin}/api/desktop-health`, {
        redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(1000),
      }).catch(() => null);
      if (response?.ok && await response.text().catch(() => "") === proof && !closed && child === processHandle) {
        ready = true;
        return origin;
      }
      await setTimeout(250);
    }
    if (child === processHandle) {
      child = undefined;
      processHandle.kill();
    }
    return null;
  }

  function close() {
    closed = true;
    const processHandle = child;
    child = undefined;
    startup = undefined;
    processHandle?.kill();
  }

  return { start, close };
}
