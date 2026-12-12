/**
 * Prueba de extremo a extremo: transcribe un fragmento corto de audio y
 * exporta la partitura (SVG, MusicXML, MIDI) y el audio tocado desde ella
 * (WAV), dejando las metricas en proof-metrics.json.
 *
 *   SINFO_OUT_DIR=proof-out node scripts/proof-transcribe.mjs <audio.wav> [titulo]
 *
 * Pensado para el workflow manual .github/workflows/proof-transcribe.yml,
 * que recorta el audio a un maximo de 20 s antes de llamar aqui. Este
 * script no descarga nada: recibe un archivo local ya recortado.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { ScoreService } from '../packages/engine/dist/index.js';
import { createPorts } from '../packages/mcp/dist/server.js';
import { ALL_TOOLS } from '../packages/mcp/dist/tools/index.js';

const [input, title] = process.argv.slice(2);
if (!input) {
  console.error('Uso: node scripts/proof-transcribe.mjs <audio.wav> [titulo]');
  process.exit(1);
}

const outDir = resolve(process.env['SINFO_OUT_DIR'] ?? 'proof-out');
await mkdir(outDir, { recursive: true });

const service = new ScoreService(createPorts());
const context = { service };

async function runTool(name, args) {
  const tool = ALL_TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`Tool ${name} not found`);
  console.log(`\n--- ${name} ---`);
  const result = await tool.handler(args, context);
  console.log(JSON.stringify(result, null, 2));
  return result;
}

const metrics = { input, title: title ?? null, startedAt: new Date().toISOString() };

metrics.mirStatus = await runTool('mir_status', {});

const started = Date.now();
const imported = await runTool('import_audio', {
  path: resolve(input),
  ...(title ? { title } : {}),
});
metrics.transcribeSeconds = (Date.now() - started) / 1000;
metrics.import = imported;

const scoreId = imported.scoreId;
metrics.describe = await runTool('score_describe', { scoreId });

metrics.exports = {};
for (const format of ['svg', 'musicxml', 'midi', 'wav']) {
  metrics.exports[format] = await runTool('export', { scoreId, format });
}

metrics.finishedAt = new Date().toISOString();
const metricsPath = join(outDir, 'proof-metrics.json');
await writeFile(metricsPath, JSON.stringify(metrics, null, 2) + '\n');
console.log(`\nmetricas escritas en ${metricsPath}`);
