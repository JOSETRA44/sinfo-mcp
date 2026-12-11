import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { isDirectRun } from './entry.js';

/**
 * Las dos formas en que fallaba la deteccion anterior, que comparaba nombres
 * de archivo en vez de rutas reales.
 */
describe('isDirectRun', () => {
  const directory = mkdtempSync(join(tmpdir(), 'sinfo-entry-'));
  const module = join(directory, 'index.js');
  writeFileSync(module, '');
  const moduleUrl = pathToFileURL(module).href;

  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  it('reconoce la ejecucion directa del archivo', () => {
    expect(isDirectRun(moduleUrl, module)).toBe(true);
  });

  it('reconoce la ejecucion por el enlace que npm crea para bin', () => {
    // Asi se lanza con `npx sinfo-mcp` o tras una instalacion global: el
    // proceso ve `.bin/sinfo-mcp`, no `index.js`. Antes salia sin arrancar.
    const link = join(directory, 'sinfo-mcp');
    symlinkSync(module, link);
    expect(isDirectRun(moduleUrl, link)).toBe(true);
  });

  it('no arranca cuando otro programa llamado index.js importa la libreria', () => {
    // Mismo nombre de archivo, otro programa: la comparacion por nombre lo
    // confundia con el servidor y levantaba stdio dentro de la aplicacion ajena.
    const foreign = join(mkdtempSync(join(directory, 'ajeno-')), 'index.js');
    writeFileSync(foreign, '');
    expect(isDirectRun(moduleUrl, foreign)).toBe(false);
  });

  it('sin programa principal (REPL, node -e) no arranca', () => {
    expect(isDirectRun(moduleUrl, undefined)).toBe(false);
  });
});
