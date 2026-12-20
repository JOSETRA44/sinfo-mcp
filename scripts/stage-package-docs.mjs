/**
 * Copia README.md y LICENSE de la raiz a packages/mcp antes de empaquetar.
 *
 * npm solo mete en el tarball el README y la LICENSE de la carpeta del
 * paquete, y la pagina de npm muestra ese README. Se copian en `prepack` en
 * vez de duplicarlos en git (asi no pueden divergir) y estan en .gitignore.
 *
 * Los enlaces relativos del README (`sidecar/README.md`, `CHANGELOG.md`...)
 * apuntan a archivos que NO van en el paquete: se reescriben a su URL en
 * GitHub para que no queden rotos en npmjs.com.
 */
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const mcp = join(root, 'packages/mcp');
const BLOB = 'https://github.com/JOSETRA44/sinfo-mcp/blob/main/';

const readme = readFileSync(join(root, 'README.md'), 'utf8').replace(
  /\]\((?!https?:|mailto:|#)([^)\s]+)\)/g,
  (_match, target) => `](${BLOB}${target.replace(/^\.\//, '')})`,
);
writeFileSync(join(mcp, 'README.md'), readme);
copyFileSync(join(root, 'LICENSE'), join(mcp, 'LICENSE'));
console.error('[stage] README.md (enlaces relativos -> GitHub) y LICENSE copiados a packages/mcp');
