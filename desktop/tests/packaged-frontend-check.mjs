import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { createLocalFrontend } from '../src/local-frontend.js';

const resourceDirectory = process.argv[2];
assert.ok(resourceDirectory, 'Indiquez le dossier du frontend embarqué.');

const frontend = createLocalFrontend({
  directory: resolve(resourceDirectory),
  fetch,
  fork: (entry, args, options) => fork(entry, args, {
    ...options,
    env: { ...options.env, ELECTRON_RUN_AS_NODE: process.env.ELECTRON_RUN_AS_NODE },
  }),
});

try {
  const origin = await frontend.start();
  assert.ok(origin, 'Le frontend embarqué doit démarrer sur la boucle locale.');
  for (const view of ['patients', 'lists', 'cashier', 'consultations']) {
    const response = await fetch(new URL('/fr/desktop/' + view, origin), {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(response.status, 200, view);
    assert.match(await response.text(), /<html/);
  }
  console.log('Les quatre écrans Desktop répondent sans serveur distant.');
} finally {
  frontend.close();
}
