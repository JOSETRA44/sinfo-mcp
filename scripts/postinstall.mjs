/**
 * Aviso tras instalar el paquete.
 *
 * Deliberadamente NO instala la skill por su cuenta. Un `postinstall` que
 * escribe en la configuracion global del usuario hace tres cosas malas:
 * modifica archivos fuera del paquete sin permiso, falla de formas raras en
 * CI y en contenedores, y es exactamente el patron que se vigila en los
 * ataques de cadena de suministro. Que la instalacion de una dependencia
 * cambie el comportamiento del agente del usuario tiene que ser una decision
 * suya, tomada a proposito.
 *
 * Asi que esto solo informa. El comando queda a un copiar y pegar.
 *
 * Solo corre en una COPIA DEL REPOSITORIO: lo lanza el `postinstall` del
 * package.json raiz, que es privado y nunca se publica. El paquete de npm no
 * ejecuta nada al instalarse (antes declaraba `node ../../scripts/... || true`,
 * una ruta que no existe dentro del paquete y que el `|| true` habria
 * silenciado); su equivalente alli es `sinfo-mcp --help`.
 */

import { fileURLToPath } from 'node:url';

// A stderr, no a stdout: si alguien encadena la salida de npm, no la ensucia.
const write = (line) => process.stderr.write(`${line}\n`);

// En CI nadie lee esto y solo anade ruido a los registros.
if (process.env['CI'] === 'true' || process.env['SINFO_QUIET'] === '1') {
  process.exit(0);
}

write('');
write('  sinfo-mcp instalado.');
write('');
// La ruta real del ejecutable de ESTA copia. No se recomienda `npx -y sinfo-mcp`:
// el paquete no esta publicado en npm, y `npx -y` instalaria y ejecutaria sin
// preguntar lo que alguien publicara bajo ese nombre.
const cli = fileURLToPath(new URL('../packages/mcp/dist/cli.js', import.meta.url));

write('  1. Compila (npm run build) y registra el servidor en tu agente:');
write(`       claude mcp add sinfo -- node "${cli}"`);
write('');
write('  2. Instala la skill para que el agente sepa usarlo bien:');
write('       npx skills add JOSETRA44/sinfo-mcp@sinfo-mcp');
write('');
write('  3. Opcional, para que el WAV suene a instrumentos, descarga el');
write('     SoundFont libre (MIT, 23,7 MB, verificado por SHA-256):');
write('       npm run soundfont');
write('');
