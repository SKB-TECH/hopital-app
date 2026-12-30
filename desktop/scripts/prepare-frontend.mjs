import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const next = join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
const output = join(root, '.next-desktop');
const standalone = join(output, 'standalone');
const destination = join(root, 'desktop', '.desktop-frontend');

if (!existsSync(next)) throw new Error('Les dépendances du frontend doivent être installées.');

const result = spawnSync(process.execPath, [next, 'build', '--webpack'], {
  cwd: root,
  env: { ...process.env, DOCLYN_DESKTOP_BUILD: '1' },
  stdio: 'inherit',
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
if (!existsSync(join(standalone, 'server.js'))) throw new Error('Le serveur autonome Next.js est introuvable.');

const pending = `${destination}.tmp`;
rmSync(pending, { recursive: true, force: true });
try {
  cpSync(standalone, pending, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (path) => !/^\.env(?:$|\.)/.test(path.split(/[\\/]/).at(-1)),
  });
  cpSync(join(output, 'static'), join(pending, '.next-desktop', 'static'), { recursive: true });
  const publicAssets = join(root, 'public');
  if (existsSync(publicAssets)) cpSync(publicAssets, join(pending, 'public'), { recursive: true });
  if (!readdirSync(join(pending, '.next-desktop', 'static')).length) throw new Error('Les ressources du frontend sont introuvables.');
  rmSync(destination, { recursive: true, force: true });
  renameSync(pending, destination);
} finally {
  rmSync(pending, { recursive: true, force: true });
}
