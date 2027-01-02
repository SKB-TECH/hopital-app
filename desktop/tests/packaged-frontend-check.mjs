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
  const localAssets = new Set();
  const views = [
    ['patients', /Chargement du répertoire/],
    ['patients/e004e142-e4bc-4512-b174-fe89be636c46', /Chargement du dossier local/],
    ['lists', /Chargement depuis SQLite/],
    ['cashier', /Chargement de la caisse locale/],
    ['consultations', /Chargement de la file locale/],
  ];
  const requestOptions = { redirect: 'error' };
  for (const [view, content] of views) {
    const pageUrl = new URL('/fr/desktop/' + view, origin);
    const response = await fetch(pageUrl, { ...requestOptions, signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, 200, view);
    const html = await response.text();
    assert.match(html, content, view);
    const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)];
    assert.ok(scripts.length, `Scripts embarqués manquants pour ${view}.`);
    for (const [, source] of scripts) {
      const url = new URL(source, pageUrl);
      assert.equal(url.origin, origin, view);
      localAssets.add(url.href);
    }
  }
  for (const url of localAssets) {
    const response = await fetch(url, { ...requestOptions, signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, 200, url);
    assert.match(response.headers.get('content-type') ?? '', /javascript/i, url);
    assert.ok((await response.arrayBuffer()).byteLength > 0, url);
  }
  console.log('Les cinq écrans Desktop et leurs scripts sont servis sur la boucle locale.');
} finally {
  frontend.close();
}
