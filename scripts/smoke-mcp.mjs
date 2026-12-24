/**
 * Prueba de humo del servidor COMPILADO, hablando el protocolo MCP de verdad.
 *
 * Los tests de vitest corren contra `src` con alias, asi que no ven lo que
 * recibe quien instala el paquete: el `dist` compilado, lanzado por el enlace
 * que npm crea para `bin`. Ahi vivian dos fallos que ningun test detectaba
 * (el servidor no arrancaba por el enlace, y arrancaba solo al importarlo).
 * Esta sonda cubre exactamente ese hueco.
 *
 * Requiere haber compilado antes (`npm run build` o `npm run typecheck`).
 *
 * Variables:
 *   SINFO_SMOKE_EXPECT_SIDECAR=1  exige que mir_status vea el sidecar de Python
 *                                 (lo usa el CI tras instalarlo).
 *   SINFO_SMOKE_PACKAGE_DIR=<dir> prueba el paquete npm INSTALADO en <dir>
 *                                 (node_modules/sinfo-mcp) en vez del `dist`
 *                                 del repositorio: su bundle, su enlace de bin
 *                                 y sus dependencias. Lo usa
 *                                 scripts/verify-package.mjs.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const packageDir = process.env.SINFO_SMOKE_PACKAGE_DIR;
const dist = packageDir === undefined ? join(root, 'packages/mcp/dist') : join(packageDir, 'bundle');
const cli = join(dist, 'cli.js');
const index = join(dist, 'index.js');
// El catalogo esperado sale del mismo codigo que se prueba: el `dist` del
// repositorio, o la libreria del paquete instalado (bundle/index.js).
const catalog = packageDir === undefined ? join(dist, 'tools/index.js') : index;
// Enlace de bin: el que creo npm al instalar, o uno hecho aqui para el repo.
// En Windows npm no crea enlaces sino lanzadores, y el que usan `npx` y los
// clientes MCP es `sinfo-mcp.cmd` (el `sinfo-mcp` sin extension es un script
// de sh que node no puede ejecutar).
const windows = process.platform === 'win32';
const npmBin =
  packageDir === undefined ? undefined : join(packageDir, '..', '.bin', windows ? 'sinfo-mcp.cmd' : 'sinfo-mcp');

if (!existsSync(cli)) {
  console.error(
    packageDir === undefined
      ? `[smoke] falta ${cli}: compila antes con "npm run build".`
      : `[smoke] falta ${cli}: el paquete instalado no trae su bundle.`,
  );
  process.exit(1);
}
if (npmBin !== undefined && !existsSync(npmBin)) {
  console.error(`[smoke] falta ${npmBin}: npm no creo el enlace de bin al instalar.`);
  process.exit(1);
}

const work = mkdtempSync(join(tmpdir(), 'sinfo-smoke-'));
const failures = [];
const check = (condition, message) => {
  if (condition) console.error(`[smoke] ok   ${message}`);
  else {
    console.error(`[smoke] FALLO ${message}`);
    failures.push(message);
  }
};

/**
 * Abre una sesion MCP contra `entry` lanzado con node, o contra el lanzador
 * `.cmd` de npm tal cual (el SDK lo arranca con cross-spawn, como en Windows
 * lo arrancaria cualquier cliente MCP).
 */
async function connect(entry) {
  const launcher = entry.toLowerCase().endsWith('.cmd');
  const transport = new StdioClientTransport({
    command: launcher ? entry : process.execPath,
    args: launcher ? [] : [entry],
    env: {
      ...process.env,
      SINFO_OUT_DIR: join(work, 'out'),
      SINFO_CACHE_DIR: join(work, 'cache'),
      SINFO_QUIET: '1',
    },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'sinfo-smoke', version: '0.0.0' });
  await client.connect(transport);
  return client;
}

/** Llama a una herramienta y devuelve su JSON ya parseado. */
async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content?.[0]?.text ?? '';
  if (result.isError) throw new Error(`${name} devolvio error: ${text}`);
  return JSON.parse(text);
}

try {
  const { ALL_TOOLS } = await import(pathToFileURL(catalog).href);
  const expected = ALL_TOOLS.map((tool) => tool.name).sort();

  // 1. Por el enlace de `bin`, que es como lo lanza `npx sinfo-mcp`.
  let link = npmBin;
  if (link === undefined) {
    link = join(work, 'sinfo-mcp');
    symlinkSync(cli, link);
  }
  const client = await connect(link);

  const info = client.getServerVersion();
  check(info?.name === 'sinfo-mcp', `arranca por el enlace de bin (servidor: ${info?.name})`);

  const { tools } = await client.listTools();
  const names = tools.map((tool) => tool.name).sort();
  check(
    JSON.stringify(names) === JSON.stringify(expected),
    `expone las ${expected.length} herramientas del catalogo (recibidas: ${names.length})`,
  );
  check(
    tools.every((tool) => typeof tool.description === 'string' && tool.description.length > 0),
    'todas las herramientas tienen descripcion',
  );

  // 2. Un ciclo real: crear, escribir, verificar y exportar a disco.
  const { scoreId } = await call(client, 'score_create', {
    title: 'Humo',
    instruments: ['piano'],
  });
  const written = await call(client, 'part_write', {
    scoreId,
    partId: 'piano',
    notation: 'mf c4/q e4/q g4/q c5/q | [c4,e4,g4]/w',
  });
  check(written.eventsWritten === 5, `part_write escribe 5 eventos (escribio ${written.eventsWritten})`);

  const ranges = await call(client, 'check_ranges', { scoreId });
  check(ranges !== null && typeof ranges === 'object', 'check_ranges responde');

  const exported = await call(client, 'export', { scoreId, format: 'midi' });
  const file = typeof exported.path === 'string' ? exported.path : undefined;
  check(file !== undefined && existsSync(file), `export deja el archivo en disco (${file})`);
  if (file !== undefined && existsSync(file)) {
    const header = readFileSync(file).subarray(0, 4).toString('latin1');
    check(header === 'MThd', `el archivo exportado es MIDI (cabecera ${JSON.stringify(header)})`);
  }

  // SVG (Verovio, WebAssembly) y WAV (spessasynth_core): las dos librerias
  // pesadas de terceros que el paquete instalado tiene que resolver solo.
  for (const [format, magic] of [
    ['svg', '<svg'],
    ['wav', 'RIFF'],
  ]) {
    const out = await call(client, 'export', { scoreId, format });
    const path = typeof out.path === 'string' ? out.path : undefined;
    const ok = path !== undefined && existsSync(path);
    const head = ok ? readFileSync(path).subarray(0, 4096).toString('latin1') : '';
    check(ok && head.includes(magic), `export ${format} deja un archivo valido (${path})`);
  }

  // 3. Estado de la entrada de audio, y del sidecar si el CI lo instalo.
  const status = await call(client, 'mir_status', {});
  const audio = status.sources?.find((source) => source.kind === 'audio');
  check(audio !== undefined, 'mir_status informa del lector de audio');
  if (process.env.SINFO_SMOKE_EXPECT_SIDECAR === '1') {
    check(audio?.sidecar?.installed === true, 'mir_status encuentra el sidecar de Python');
    const decode = audio?.sidecar?.capabilities?.find((entry) => entry.name === 'decode');
    check(decode?.available === true, 'el sidecar ofrece la etapa decode');
  }

  await client.close();

  // 4. Compatibilidad: `node dist/index.js` (o `bundle/index.js`) sigue arrancando.
  const legacy = await connect(index);
  check(legacy.getServerVersion()?.name === 'sinfo-mcp', `node ${index} sigue arrancando`);
  await legacy.close();

  // 5. Importar la libreria desde un programa que tambien se llama index.js
  //    no puede levantar un servidor ni quedarse escuchando stdin.
  const app = mkdtempSync(join(work, 'app-'));
  writeFileSync(join(app, 'package.json'), '{"type":"module"}');
  writeFileSync(
    join(app, 'index.js'),
    `const lib = await import(${JSON.stringify(pathToFileURL(index).href)});\n` +
      `process.stdout.write(typeof lib.createServer);\n`,
  );
  const run = spawnSync(process.execPath, [join(app, 'index.js')], {
    input: '',
    encoding: 'utf8',
    timeout: 20_000,
  });
  check(
    run.status === 0 && run.stdout === 'function' && !run.stderr.includes('servidor listo'),
    'importar la libreria no arranca el servidor',
  );
} catch (error) {
  failures.push(String(error?.stack ?? error));
  console.error(`[smoke] FALLO ${String(error?.stack ?? error)}`);
} finally {
  // Reintentos: en Windows un proceso recien cerrado puede retener la carpeta.
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}

if (failures.length > 0) {
  console.error(`[smoke] ${failures.length} comprobacion(es) fallida(s).`);
  process.exit(1);
}
console.error('[smoke] todo correcto.');
