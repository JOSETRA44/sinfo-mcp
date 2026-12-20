/**
 * Prueba el paquete npm tal como lo recibiria un usuario, sin el workspace.
 *
 *   1. `npm pack` de sinfo-mcp (dispara `prepack`: bundle + README/LICENSE).
 *   2. Revisa el tarball: que traiga el bundle, la skill, README y LICENSE;
 *      que no traiga fuentes ni `dist`; que su package.json no dependa de
 *      ningun `@sinfo/*` ni ejecute scripts al instalarse.
 *   3. Lo instala en un directorio temporal FUERA del repositorio, como lo
 *      haria `npm install sinfo-mcp`, solo con dependencias de produccion.
 *   4. Comprueba que no se instalo ningun `@sinfo/*` y que ningun archivo del
 *      paquete instalado menciona la ruta del repositorio.
 *   5. Habla MCP a mano con el ejecutable instalado (initialize +
 *      tools/list) y compara el numero de herramientas con el que afirma el
 *      README.
 *   6. Pasa la prueba de humo completa (scripts/smoke-mcp.mjs) contra el
 *      paquete instalado: export a MIDI, SVG (Verovio) y WAV (spessasynth).
 *
 * Uso: node scripts/verify-package.mjs [--keep]
 *   --keep  no borra el directorio temporal (para inspeccionarlo).
 *   SINFO_PACK_OUT=<dir>  copia ahi el tarball, solo si TODO pasa (el CI lo
 *                         sube como artefacto: es el tarball verificado).
 *
 * No publica nada.
 */
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const keep = process.argv.includes('--keep');
const work = mkdtempSync(join(tmpdir(), 'sinfo-pack-'));
const failures = [];
const log = (line) => console.error(`[package] ${line}`);
const check = (condition, message) => {
  log(`${condition ? 'ok   ' : 'FALLO'} ${message}`);
  if (!condition) failures.push(message);
};

// Las variables npm_* de un `npm run` envolvente (workspace, prefix, etc.)
// no deben filtrarse a la instalacion limpia.
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^npm_/i.test(key)));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function run(args, cwd) {
  const result = spawnSync(npm, args, { cwd, env: cleanEnv, encoding: 'utf8', shell: process.platform === 'win32' });
  if (result.status !== 0) {
    throw new Error(`npm ${args.join(' ')} fallo (${result.status}):\n${result.stdout}\n${result.stderr}`);
  }
  return result;
}

/** Sesion MCP minima escrita a mano: JSON-RPC por lineas sobre stdio. */
async function handshake(bin) {
  const child = spawn(process.execPath, [bin], {
    cwd: work,
    env: { ...cleanEnv, SINFO_OUT_DIR: join(work, 'out'), SINFO_CACHE_DIR: join(work, 'cache') },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buffer = '';
  const pending = new Map();
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      const message = JSON.parse(line);
      pending.get(message.id)?.(message);
    }
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => (stderr += chunk));
  let next = 1;
  const request = (method, params) =>
    new Promise((resolve, reject) => {
      const id = next++;
      const timer = setTimeout(() => reject(new Error(`${method}: sin respuesta en 30 s. stderr:\n${stderr}`)), 30_000);
      pending.set(id, (message) => {
        clearTimeout(timer);
        resolve(message);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  try {
    const init = await request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'sinfo-verify-package', version: '0.0.0' },
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    const list = await request('tools/list', {});
    return { init, list, stderr };
  } finally {
    child.kill();
  }
}

/** Todos los archivos de un arbol. */
function walk(directory) {
  const files = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) files.push(...walk(path));
    else files.push(path);
  }
  return files;
}

let tarball;
try {
  // 1. Empaquetar.
  const packed = JSON.parse(run(['pack', '-w', 'sinfo-mcp', '--pack-destination', work, '--json'], root).stdout)[0];
  tarball = join(work, packed.filename);
  log(
    `tarball ${packed.filename}: ${(packed.size / 1024).toFixed(1)} kB comprimido, ` +
      `${(packed.unpackedSize / 1024).toFixed(1)} kB descomprimido, ${packed.entryCount} archivos`,
  );
  for (const file of packed.files) log(`      ${String(file.size).padStart(8)}  ${file.path}`);

  // 2. Contenido del tarball.
  const paths = packed.files.map((file) => file.path);
  for (const required of ['package.json', 'README.md', 'LICENSE', 'bundle/cli.js', 'bundle/index.js', 'skills/sinfo-mcp/SKILL.md']) {
    check(paths.includes(required), `el tarball incluye ${required}`);
  }
  check(!paths.some((path) => path.startsWith('src/') || path.startsWith('dist/')), 'el tarball no lleva src/ ni dist/');

  // 3. Instalacion limpia fuera del repositorio.
  const app = join(work, 'app');
  mkdirSync(app);
  writeFileSync(join(app, 'package.json'), '{ "name": "sinfo-clean-install", "private": true }\n');
  run(['install', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock', tarball], app);
  const installed = join(app, 'node_modules', 'sinfo-mcp');
  check(existsSync(installed), `instalado en ${installed}`);
  check(!relative(root, app).match(/^[^.]/), 'el directorio de instalacion esta fuera del repositorio');

  const manifest = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'));
  const deps = Object.keys(manifest.dependencies ?? {});
  check(!deps.some((name) => name.startsWith('@sinfo/')), `dependencies sin @sinfo/*: ${deps.join(', ')}`);
  const lifecycle = ['preinstall', 'install', 'postinstall', 'prepare'].filter((name) => manifest.scripts?.[name]);
  check(lifecycle.length === 0, `no ejecuta scripts al instalarse (${lifecycle.join(', ') || 'ninguno'})`);

  // 4. Nada de @sinfo/* ni rutas del repositorio.
  check(!existsSync(join(app, 'node_modules', '@sinfo')), 'no se instalo ningun paquete @sinfo/*');
  const mentions = walk(installed).filter((file) => {
    const text = readFileSync(file, 'utf8');
    return text.includes(root) || /from ["']@sinfo\//.test(text) || /import\(["']@sinfo\//.test(text);
  });
  check(mentions.length === 0, `ningun archivo instalado menciona el repo ni importa @sinfo/* (${mentions.join(', ') || 'ninguno'})`);

  // 5. Handshake MCP a mano con el ejecutable que creo npm.
  const bin = join(app, 'node_modules', '.bin', 'sinfo-mcp');
  check(existsSync(bin), 'npm creo el enlace node_modules/.bin/sinfo-mcp');
  const { init, list } = await handshake(bin);
  const info = init.result?.serverInfo;
  log(`initialize -> ${JSON.stringify({ protocolVersion: init.result?.protocolVersion, serverInfo: info })}`);
  check(info?.name === 'sinfo-mcp' && info?.version === manifest.version, `serverInfo ${info?.name} ${info?.version}`);
  const tools = list.result?.tools ?? [];
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const claimed = Number(/expone (\d+) herramientas/.exec(readme)?.[1]);
  log(`tools/list -> ${tools.length} herramientas: ${tools.map((tool) => tool.name).join(', ')}`);
  check(tools.length === claimed, `tools/list devuelve ${tools.length}; el README afirma ${claimed}`);

  // 6. Humo completo contra el paquete instalado.
  const smoke = spawnSync(process.execPath, [join(root, 'scripts/smoke-mcp.mjs')], {
    env: { ...cleanEnv, SINFO_SMOKE_PACKAGE_DIR: installed },
    encoding: 'utf8',
    timeout: 180_000,
  });
  process.stderr.write(smoke.stderr);
  check(smoke.status === 0, 'prueba de humo contra el paquete instalado');
} catch (error) {
  failures.push(String(error?.stack ?? error));
  log(`FALLO ${String(error?.stack ?? error)}`);
} finally {
  const out = process.env.SINFO_PACK_OUT;
  if (out && failures.length === 0 && tarball !== undefined) {
    mkdirSync(out, { recursive: true });
    copyFileSync(tarball, join(out, tarball.split(/[\\/]/).pop()));
    log(`tarball verificado copiado a ${out}`);
  }
  if (keep) log(`directorio conservado: ${work}`);
  else rmSync(work, { recursive: true, force: true });
}

if (failures.length > 0) {
  log(`${failures.length} comprobacion(es) fallida(s).`);
  process.exit(1);
}
log('el paquete se instala y arranca sin el workspace.');
