import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SERVER_NAME, SERVER_VERSION } from '../src/server.js';

/**
 * `server.json` describe el servidor para el registro MCP. No se publica desde
 * aqui, pero si se publica tiene que decir la verdad: el mismo paquete, la
 * misma version y las variables de entorno que el codigo lee de verdad.
 * La validacion contra el esquema oficial la hace el CI (scripts/validate-server-json.py).
 */
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const json = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));

const server = json('server.json');
const pkg = json('packages/mcp/package.json');
const npmPackage = server.packages[0];

/** Todos los .ts de produccion (sin tests) de todos los paquetes. */
function productionSources(): string[] {
  const files: string[] = [];
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory)) {
      const path = join(directory, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (path.endsWith('.ts') && !path.endsWith('.test.ts')) files.push(path);
    }
  };
  for (const name of readdirSync(join(ROOT, 'packages'))) {
    walk(join(ROOT, 'packages', name, 'src'));
  }
  return files;
}

describe('server.json', () => {
  it('el nombre coincide con mcpName, que es como el registro verifica la autoria en npm', () => {
    expect(pkg.mcpName).toBe(server.name);
    expect(server.name).toMatch(/^io\.github\.JOSETRA44\/[a-zA-Z0-9._-]+$/);
  });

  it('declara el paquete npm y la version que existen en el repositorio', () => {
    expect(npmPackage.registryType).toBe('npm');
    expect(npmPackage.identifier).toBe(pkg.name);
    expect(npmPackage.identifier).toBe(SERVER_NAME);
    expect(npmPackage.version).toBe(pkg.version);
    expect(server.version).toBe(pkg.version);
    expect(SERVER_VERSION).toBe(pkg.version);
    expect(npmPackage.transport).toEqual({ type: 'stdio' });
  });

  it('la descripcion cabe en el limite del registro (100 caracteres)', () => {
    expect(server.description.length).toBeGreaterThan(0);
    expect(server.description.length).toBeLessThanOrEqual(100);
  });

  it('las variables de entorno declaradas son exactamente las que lee el codigo', () => {
    const read = new Set<string>();
    for (const file of productionSources()) {
      for (const match of readFileSync(file, 'utf8').matchAll(/\bSINFO_[A-Z_]+\b/g)) {
        read.add(match[0]);
      }
    }
    const declared = new Set<string>(
      npmPackage.environmentVariables.map((variable: { name: string }) => variable.name),
    );
    expect([...declared].sort()).toEqual([...read].sort());
  });
});

describe('higiene del codigo fuente', () => {
  it('ningun archivo de codigo lleva bytes NUL (git lo trataria como binario y ocultaria sus diffs)', () => {
    const offenders = productionSources().filter((file) => readFileSync(file).includes(0));
    expect(offenders).toEqual([]);
  });
});

describe('README', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');

  it('dice cuantas herramientas expone el servidor, y acierta', async () => {
    // Decia «treinta» cuando ya eran 34.
    const { ALL_TOOLS } = await import('../src/tools/index.js');
    const stated = /expone (\d+) herramientas/.exec(readme)?.[1];
    expect(Number(stated)).toBe(ALL_TOOLS.length);
  });

  it('documenta las mismas variables de entorno que server.json', () => {
    const table = /### Variables de entorno[\s\S]*?\n\n(\|[\s\S]*?)\n\n/.exec(readme)?.[1] ?? '';
    const documented = [...table.matchAll(/^\| `(SINFO_[A-Z_]+)`/gm)].map((match) => match[1]);
    const declared = npmPackage.environmentVariables.map((variable: { name: string }) => variable.name);
    expect(documented.sort()).toEqual([...declared].sort());
  });

  it('registra el ejecutable que declara el paquete', () => {
    // El paquete publicado lleva el bundle (scripts/bundle-mcp.mjs), no `dist`:
    // `dist` importa los @sinfo/* por nombre y esos no existen en npm.
    expect(pkg.bin['sinfo-mcp']).toBe('bundle/cli.js');
    expect(pkg.files).toContain('bundle');
    expect(pkg.files).not.toContain('dist');
    expect(readme).toContain('claude mcp add sinfo -- npx -y sinfo-mcp');
    // Desde una copia del repositorio se sigue lanzando el `dist` compilado.
    expect(readme).toContain('claude mcp add sinfo -- node /ruta/a/sinfo-mcp/packages/mcp/dist/cli.js');
  });

  it('no dice que el paquete ya este en npm mientras la version no se haya publicado', () => {
    // Se publica con una etiqueta v<version> (release.yml). Hasta entonces el
    // README tiene que avisar de que la instalacion desde npm es la prevista.
    expect(readme).toMatch(/todavía \*\*no está publicado en npm\*\*/);
  });
});

describe('paquete npm', () => {
  it('no depende de ningun @sinfo/*: van incrustados en el bundle', () => {
    expect(Object.keys(pkg.dependencies).filter((name: string) => name.startsWith('@sinfo/'))).toEqual([]);
  });

  it('no ejecuta nada al instalarse', () => {
    for (const script of ['preinstall', 'install', 'postinstall', 'prepare']) {
      expect(pkg.scripts?.[script], script).toBeUndefined();
    }
  });

  it('declara el repositorio, que npm exige para publicar con procedencia (provenance)', () => {
    expect(pkg.repository.url).toBe('git+https://github.com/JOSETRA44/sinfo-mcp.git');
    expect(pkg.repository.directory).toBe('packages/mcp');
    expect(server.repository.url).toBe('https://github.com/JOSETRA44/sinfo-mcp');
  });

  it('declara las librerias de terceros que usan los paquetes internos', () => {
    // El bundle deja fuera a los terceros; si un paquete interno usa uno que
    // sinfo-mcp no declara, la instalacion del usuario no lo trae.
    // scripts/bundle-mcp.mjs falla en ese caso; esto lo adelanta a los tests.
    const internal = readdirSync(join(ROOT, 'packages')).filter((name) => name !== 'mcp');
    for (const name of internal) {
      const deps = json(`packages/${name}/package.json`).dependencies ?? {};
      for (const dep of Object.keys(deps)) {
        if (dep.startsWith('@sinfo/')) continue;
        expect(pkg.dependencies[dep], `${dep} (de @sinfo/${name})`).toBe(deps[dep]);
      }
    }
  });
});
