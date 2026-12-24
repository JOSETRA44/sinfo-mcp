/**
 * Que queda fuera del bundle de `sinfo-mcp` (lo usa scripts/bundle-mcp.mjs).
 *
 * Separado en su propio modulo para poder probarlo sin esbuild ni Windows:
 * la decision depende de la forma de las rutas, y esa forma cambia con el
 * sistema.
 */
import { posix, win32 } from 'node:path';

/**
 * Si un especificador es una libreria de terceros (externa) o codigo propio
 * que se incrusta.
 *
 * Se incrusta lo relativo (`./x`), lo absoluto y `@sinfo/*`. Lo absoluto hay
 * que reconocerlo en las DOS formas: esbuild pasa por aqui tambien los entry
 * points, que en Windows son `D:\a\...\cli.ts`. El filtro anterior
 * (`/^[^./]/`, «no empieza por punto ni barra») tomaba esa ruta por un paquete
 * llamado `D:`, la marcaba externa y esbuild abortaba con «The entry point ...
 * cannot be marked as external».
 */
export function isThirdParty(specifier) {
  if (specifier.startsWith('.')) return false;
  if (posix.isAbsolute(specifier) || win32.isAbsolute(specifier)) return false;
  if (specifier.startsWith('@sinfo/')) return false;
  return true;
}

/** Nombre de paquete de un especificador: `a/b` -> `a`, `@s/a/b` -> `@s/a`. */
export function packageName(specifier) {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}
