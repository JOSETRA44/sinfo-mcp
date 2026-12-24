import { describe, expect, it } from 'vitest';
import { isThirdParty, packageName } from './bundle-externals.mjs';

/**
 * Lo que decide que se incrusta en el bundle de npm y que queda como
 * dependencia. Las rutas de Windows se prueban aqui como texto: el fallo
 * aparecio en el CI de Windows (`npm pack` abortaba) y no necesita Windows
 * para reproducirse.
 */
describe('isThirdParty', () => {
  it('los entry points en Windows se incrustan, no se marcan externos', () => {
    // Exactamente lo que esbuild recibio en windows-latest.
    const entries = [
      'D:\\a\\sinfo-mcp\\sinfo-mcp\\packages\\mcp\\src\\cli.ts',
      'D:\\a\\sinfo-mcp\\sinfo-mcp\\packages\\mcp\\src\\index.ts',
      'C:/Users/runneradmin/sinfo-mcp/packages/mcp/src/cli.ts',
      '\\\\servidor\\compartido\\sinfo-mcp\\packages\\mcp\\src\\cli.ts',
    ];
    for (const entry of entries) {
      // El filtro anterior, `/^[^./]/`, las tomaba por paquetes de terceros.
      expect(/^[^./]/.test(entry)).toBe(true);
      expect(isThirdParty(entry), entry).toBe(false);
    }
  });

  it('las rutas absolutas de Linux y macOS y las relativas se incrustan', () => {
    for (const path of ['/home/runner/work/sinfo-mcp/packages/mcp/src/cli.ts', './server.js', '../core/index.js']) {
      expect(isThirdParty(path), path).toBe(false);
    }
  });

  it('los paquetes internos @sinfo/* se incrustan', () => {
    expect(isThirdParty('@sinfo/core')).toBe(false);
    expect(isThirdParty('@sinfo/engine/src/index.ts')).toBe(false);
  });

  it('las librerias de terceros y los modulos de Node quedan fuera', () => {
    for (const specifier of [
      'zod',
      'midi-file',
      'verovio/wasm',
      '@modelcontextprotocol/sdk/server/index.js',
      'node:fs',
      'path',
    ]) {
      expect(isThirdParty(specifier), specifier).toBe(true);
    }
  });
});

describe('packageName', () => {
  it('quita la subruta, respetando los scopes', () => {
    expect(packageName('verovio/wasm')).toBe('verovio');
    expect(packageName('@modelcontextprotocol/sdk/server/index.js')).toBe('@modelcontextprotocol/sdk');
    expect(packageName('zod')).toBe('zod');
  });
});
