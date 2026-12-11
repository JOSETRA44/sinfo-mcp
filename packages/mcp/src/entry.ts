import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';

/**
 * Arranque por stdio.
 *
 * Nada de lo que corre aqui puede escribir en stdout: ese canal ES el
 * protocolo, y un `console.log` de mas corrompe la conversacion con el
 * cliente. Los avisos van siempre a stderr.
 */
export async function runStdioServer(): Promise<void> {
  const server = createServer();
  await server.connect(new StdioServerTransport());
  process.stderr.write(`[sinfo-mcp] servidor listo en stdio\n`);
}

/** Lanza el servidor y convierte un fallo de arranque en codigo de salida. */
export function startFromCommandLine(): void {
  runStdioServer().catch((error: unknown) => {
    process.stderr.write(`[sinfo-mcp] fallo al arrancar: ${String(error)}\n`);
    process.exitCode = 1;
  });
}

/**
 * Si el modulo `moduleUrl` es el programa que Node esta ejecutando.
 *
 * Compara rutas REALES, no nombres de archivo. La version anterior comparaba
 * el final de la URL con el nombre del ejecutable y fallaba en los dos
 * sentidos: lanzado por el enlace que npm crea para `bin` (`.bin/sinfo-mcp`,
 * que es lo que ejecuta `npx sinfo-mcp`) el nombre no coincidia y el proceso
 * salia en silencio con codigo 0; y cualquier programa ajeno llamado
 * `index.js` que importara la libreria levantaba un servidor stdio sin
 * pedirlo, apropiandose de su salida estandar.
 */
export function isDirectRun(moduleUrl: string, argv1: string | undefined = process.argv[1]): boolean {
  if (argv1 === undefined) return false;
  try {
    return realpathSync(argv1) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}
