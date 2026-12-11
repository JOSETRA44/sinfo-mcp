#!/usr/bin/env node
import { isDirectRun, startFromCommandLine } from './entry.js';

export { createPorts, createServer, SERVER_NAME, SERVER_VERSION } from './server.js';
export { FileArtifactSink, MemoryArtifactSink } from './adapters/file-sink.js';
export { ALL_TOOLS } from './tools/index.js';
export { ok, toolError, type ToolResult } from './result.js';
export { runStdioServer } from './entry.js';

/**
 * Compatibilidad: `node .../dist/index.js` sigue arrancando el servidor, porque
 * asi lo registraban las instrucciones anteriores. El ejecutable canonico es
 * `dist/cli.js` (el `bin` del paquete). Importar este modulo como libreria no
 * arranca nada.
 */
if (isDirectRun(import.meta.url)) {
  startFromCommandLine();
}
