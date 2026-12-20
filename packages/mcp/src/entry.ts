import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { DEFAULT_SOUNDFONT, type DownloadResult, downloadSoundfont } from '@sinfo/render';
import { createServer, SERVER_NAME, SERVER_VERSION } from './server.js';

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

/**
 * Lanza el servidor, o el subcomando pedido, y convierte un fallo en codigo
 * de salida. Sin argumentos es el servidor stdio, como siempre.
 */
export function startFromCommandLine(argv: readonly string[] = process.argv.slice(2)): void {
  if (argv[0] === '--version' || argv[0] === '-v') {
    process.stdout.write(`${SERVER_VERSION}\n`);
    return;
  }
  if (argv[0] === '--help' || argv[0] === '-h' || argv[0] === 'help') {
    process.stdout.write(`${helpText()}\n`);
    return;
  }
  if (argv[0] === 'soundfont') {
    soundfontCommand().catch((error: unknown) => {
      process.stderr.write(`[sinfo-mcp] ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
    return;
  }
  runStdioServer().catch((error: unknown) => {
    process.stderr.write(`[sinfo-mcp] fallo al arrancar: ${String(error)}\n`);
    process.exitCode = 1;
  });
}

/**
 * Ayuda de `sinfo-mcp --help`.
 *
 * Sustituye al aviso que antes daba el `postinstall`, que se elimino: dentro
 * del paquete publicado apuntaba a una ruta inexistente, y npm 7+ oculta la
 * salida de los scripts de instalacion, asi que nadie lo leia. El paquete no
 * ejecuta nada al instalarse (un script de instalacion es justo lo que se
 * vigila en los ataques de cadena de suministro); los pasos se piden aqui.
 */
export function helpText(): string {
  return [
    `${SERVER_NAME} ${SERVER_VERSION}: servidor MCP para componer musica (stdio).`,
    '',
    'Uso:',
    `  ${SERVER_NAME}              arranca el servidor MCP por stdio (lo lanza tu cliente MCP)`,
    `  ${SERVER_NAME} soundfont    descarga el SoundFont General MIDI libre para el WAV (23,7 MB)`,
    `  ${SERVER_NAME} --version    imprime la version`,
    `  ${SERVER_NAME} --help       esta ayuda`,
    '',
    'Registro en Claude Code (instalado con npm install -g sinfo-mcp):',
    `  claude mcp add sinfo -- ${SERVER_NAME}`,
    '',
    'Skill para que el agente sepa usarlo (no se instala sola, a proposito):',
    '  npx skills add JOSETRA44/sinfo-mcp@sinfo-mcp',
    '',
    'Transcripcion polifonica y audio comprimido: sidecar de Python opcional (sinfo-mir).',
    '  https://github.com/JOSETRA44/sinfo-mcp/blob/main/sidecar/README.md',
  ].join('\n');
}

/**
 * `sinfo-mcp soundfont`: descarga el SoundFont General MIDI libre para que el
 * WAV suene con instrumentos de verdad.
 *
 * Es un comando aparte y no algo que el servidor haga solo: traer 23 MB de
 * internet tiene que ser una decision de quien lo ejecuta. Una vez descargado,
 * el exportador WAV lo encuentra sin configurar nada.
 */
export async function soundfontCommand(
  download: () => Promise<DownloadResult> = () => downloadSoundfont(),
  write: (line: string) => void = (line) => process.stdout.write(`${line}\n`),
): Promise<DownloadResult> {
  write(`SoundFont: ${DEFAULT_SOUNDFONT.file} (${(DEFAULT_SOUNDFONT.bytes / 1e6).toFixed(1)} MB)`);
  write(`Licencia ${DEFAULT_SOUNDFONT.license}: ${DEFAULT_SOUNDFONT.credit}.`);
  write(`  ${DEFAULT_SOUNDFONT.licenseUrl}`);
  write(`Origen: ${DEFAULT_SOUNDFONT.url}`);
  const result = await download();
  write(
    result.reused
      ? `Ya estaba descargado y verificado: ${result.path}`
      : `Descargado y verificado (sha256 ${result.sha256}): ${result.path}`,
  );
  write('El export a WAV lo usara sin configurar nada (SINFO_SOUNDFONT, si la defines, manda).');
  return result;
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
