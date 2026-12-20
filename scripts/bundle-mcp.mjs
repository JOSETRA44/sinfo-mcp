/**
 * Empaqueta `sinfo-mcp` para npm: un solo paquete con el codigo de los
 * paquetes internos `@sinfo/*` DENTRO.
 *
 * Por que: `@sinfo/*` no existe en npm (y el scope es de otra persona), asi
 * que un `sinfo-mcp` que los declare como dependencias no se puede instalar.
 * En vez de publicar nueve paquetes, se incrustan los internos en el bundle y
 * las librerias de terceros (SDK de MCP, zod, midi-file, spessasynth_core,
 * verovio) siguen siendo dependencias normales que npm instala.
 *
 * Salida: packages/mcp/bundle/{cli.js,index.js} + un trozo compartido.
 * Se lee el fuente TypeScript directamente (condicion `source` de cada
 * paquete), asi que no depende de haber compilado `dist` antes.
 *
 * Guardas (fallan el empaquetado, no se descubren al instalar):
 *   - ninguna importacion a `@sinfo/*` puede quedar sin incrustar;
 *   - toda importacion externa que quede en el bundle tiene que estar
 *     declarada en `dependencies` de packages/mcp/package.json.
 */
import { readFileSync, rmSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const mcp = join(root, 'packages/mcp');
const outdir = join(mcp, 'bundle');
const pkg = JSON.parse(readFileSync(join(mcp, 'package.json'), 'utf8'));

const declared = new Set(Object.keys(pkg.dependencies ?? {}));
const builtins = new Set(builtinModules);

/** Nombre de paquete de un especificador: `a/b` -> `a`, `@s/a/b` -> `@s/a`. */
const packageName = (specifier) => {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
};

/** Todo lo que no sea relativo ni `@sinfo/*` queda fuera del bundle. */
const externalize = {
  name: 'externalize-third-party',
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.path.startsWith('@sinfo/')) return undefined; // se incrusta
      return { path: args.path, external: true };
    });
  },
};

rmSync(outdir, { recursive: true, force: true });

const result = await build({
  absWorkingDir: root,
  entryPoints: { cli: join(mcp, 'src/cli.ts'), index: join(mcp, 'src/index.ts') },
  outdir,
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  target: 'node20.10',
  conditions: ['source'],
  mainFields: ['source', 'module', 'main'],
  plugins: [externalize],
  sourcemap: false,
  legalComments: 'inline',
  metafile: true,
  logLevel: 'warning',
});

const problems = [];
const externals = new Set();
for (const [file, output] of Object.entries(result.metafile.outputs)) {
  for (const imported of output.imports) {
    if (!imported.external) continue;
    const spec = imported.path;
    if (spec.startsWith('node:') || builtins.has(spec)) continue;
    const name = packageName(spec);
    externals.add(name);
    if (name.startsWith('@sinfo/')) problems.push(`${file}: ${spec} quedo sin incrustar`);
    else if (!declared.has(name)) {
      problems.push(`${file}: importa "${spec}" pero "${name}" no esta en dependencies de packages/mcp`);
    }
  }
}
for (const input of Object.keys(result.metafile.inputs)) {
  if (input.includes('node_modules/') && !input.includes('node_modules/@sinfo/')) {
    problems.push(`se incrusto codigo de terceros (${input}): deberia ser una dependencia externa`);
  }
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`[bundle] ${problem}`);
  process.exit(1);
}

const unused = [...declared].filter((name) => !externals.has(name));
const inputs = Object.keys(result.metafile.inputs).length;
console.error(
  `[bundle] ok: ${inputs} modulos incrustados -> packages/mcp/bundle; externas: ${[...externals].sort().join(', ')}` +
    (unused.length > 0 ? ` (declaradas y no importadas: ${unused.join(', ')})` : ''),
);
