/**
 * Comprueba que la version es la misma en todos los sitios que la llevan.
 *
 * Uso:
 *   node scripts/check-version.mjs            coherencia interna
 *   node scripts/check-version.mjs v0.1.0     ademas, que la etiqueta coincida
 *
 * Sitios: package.json raiz y de cada paquete del workspace, las referencias
 * internas entre paquetes (`@sinfo/*` y la de sinfo-mcp a ellos), server.json
 * (version del servidor y del paquete npm), SERVER_VERSION del codigo, el
 * pyproject.toml del sidecar y su VERSION en capabilities.py. Lo usa el CI y,
 * antes de publicar, release.yml.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path) => readFileSync(join(root, path), 'utf8');
const json = (path) => JSON.parse(read(path));

const found = [];
const add = (where, version) => found.push({ where, version });

const rootPkg = json('package.json');
add('package.json', rootPkg.version);
const expected = rootPkg.version;

for (const name of readdirSync(join(root, 'packages')).sort()) {
  const path = `packages/${name}/package.json`;
  const pkg = json(path);
  add(path, pkg.version);
  for (const field of ['dependencies', 'devDependencies']) {
    for (const [dep, range] of Object.entries(pkg[field] ?? {})) {
      if (dep.startsWith('@sinfo/')) add(`${path} ${field}.${dep}`, range);
    }
  }
}

const server = json('server.json');
add('server.json version', server.version);
for (const [index, entry] of server.packages.entries()) add(`server.json packages[${index}].version`, entry.version);

const code = /SERVER_VERSION = '([^']+)'/.exec(read('packages/mcp/src/server.ts'))?.[1];
add('packages/mcp/src/server.ts SERVER_VERSION', code);

const pyproject = /^version\s*=\s*"([^"]+)"/m.exec(read('sidecar/pyproject.toml'))?.[1];
add('sidecar/pyproject.toml', pyproject);
const capabilities = /^VERSION\s*=\s*"([^"]+)"/m.exec(read('sidecar/src/sinfo_mir/capabilities.py'))?.[1];
add('sidecar/src/sinfo_mir/capabilities.py VERSION', capabilities);

const tag = process.argv[2];
if (tag !== undefined) add(`etiqueta ${tag}`, tag.replace(/^v/, ''));

const wrong = found.filter((entry) => entry.version !== expected);
for (const entry of found) {
  console.error(`${entry.version === expected ? 'ok   ' : 'FALLO'} ${entry.where}: ${entry.version}`);
}
if (wrong.length > 0) {
  console.error(`\nVersion incoherente: se esperaba ${expected} en ${wrong.length} sitio(s).`);
  process.exit(1);
}
console.error(`\nVersion ${expected} coherente en ${found.length} sitios.`);
