import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScoreService } from '@sinfo/engine';
import { AudioFileLoader, SidecarClient, StageCache } from '@sinfo/mir';
import { parseMidi } from 'midi-file';
import { MemoryArtifactSink, createPorts } from 'sinfo-mcp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Transcripcion de una CANCION de punta a punta, con un sidecar de mentira.
 *
 * El sidecar real necesita TensorFlow y torch (gigabytes, Python 3.11), asi
 * que en la suite de siempre se sustituye por un script que habla EXACTAMENTE
 * el mismo protocolo: un proceso por etapa, una linea de JSON en stdout. Lo
 * que se prueba es todo lo que hay de este lado de la frontera: que el pulso
 * detectado se usa por defecto, que llega a la partitura exportada, que su
 * ausencia o su fallo se avisan con el motivo, y que una mezcla se reparte.
 *
 * El sidecar real se probo a mano el 2026-12-12 (ver CHANGELOG): Beat This!
 * midio 96,07 negras por minuto en una pista sintetica a 96.
 */

const TEMPO = 90;
const BEAT = 60 / TEMPO;
const BEATS = 8;

const FAKE_SIDECAR = String.raw`
const args = process.argv.slice(2);
const stages = (process.env.FAKE_STAGES ?? '').split(',').filter(Boolean);
const out = (result) => process.stdout.write(JSON.stringify({ ok: true, result }) + '\n');
const SOURCE = 'git+https://github.com/JOSETRA44/sinfo-mcp#subdirectory=sidecar';

if (args[0] === 'describe') {
  out({
    name: 'sinfo-mir', version: '0.1.0', python: '3.11.0', platform: 'linux', check: 'static',
    capabilities: ['decode', 'beats', 'separate', 'notes', 'fetch'].map((name) =>
      stages.includes(name)
        ? { name, available: true, backend: name, check: 'static' }
        : { name, available: false, reason: 'faltan los paquetes: de-mentira', check: 'static',
            install: "uv pip install 'sinfo-mir[" + name + "] @ " + SOURCE + "'" }),
  });
} else if (args[0] === 'beats') {
  if (process.env.FAKE_BEATS === 'fail') {
    process.stdout.write(JSON.stringify({ ok: false, error: { code: 'INTERNAL', message: 'checkpoint corrupto' } }) + '\n');
    process.exit(1);
  }
  const beat = ${BEAT};
  const beats = Array.from({ length: ${BEATS} }, (_, i) => +(i * beat).toFixed(4));
  out({ beats, downbeats: beats.filter((_, i) => i % 4 === 0), model: 'fake' });
} else if (args[0] === 'notes') {
  const beat = ${BEAT};
  const notes = [];
  const note = (b, len, midi) => notes.push({ onset: b * beat, offset: (b + len) * beat - 0.15, midi, velocity: 80, confidence: 0.9 });
  const melody = [72, 74, 76, 77, 79, 77, 76, 74];
  for (let b = 0; b < ${BEATS}; b++) { note(b, 1, b % 2 ? 43 : 41); note(b, 1, melody[b]); }
  for (const b of [0, 2, 4, 6]) for (const m of [57, 64, 65]) note(b, 2, m);
  out({ notes, model: 'fake' });
} else {
  process.stdout.write(JSON.stringify({ ok: false, error: { code: 'UNKNOWN', message: args.join(' ') } }) + '\n');
  process.exit(2);
}
`;

/** WAV mono de 16 bits con un tono: el cargador exige que no este mudo. */
function wav(seconds: number, rate = 8000): Uint8Array {
  const samples = Math.round(seconds * rate);
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const tag = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  tag(0, 'RIFF');
  view.setUint32(4, 36 + samples * 2, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i += 1) {
    view.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * 220 * i) / rate) * 8000), true);
  }
  return bytes;
}

let dir: string;
let script: string;
let audio: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sinfo-song-'));
  script = join(dir, 'fake-sidecar.mjs');
  audio = join(dir, 'cancion.wav');
  await writeFile(script, FAKE_SIDECAR);
  await writeFile(audio, wav(BEATS * BEAT + 0.5));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Un servicio completo cuyo sidecar es el script, con las etapas pedidas. */
function service(stages: string[], env: Record<string, string> = {}) {
  const sidecar = new SidecarClient({
    command: process.execPath,
    prefixArgs: [script],
    env: { FAKE_STAGES: stages.join(','), ...env },
  });
  // Cache propia por caso: si no, un caso reutilizaria el pulso de otro.
  const cache = new StageCache({ root: join(dir, `cache-${stages.join('-')}-${env['FAKE_BEATS'] ?? ''}`) });
  const sink = new MemoryArtifactSink();
  const ports = createPorts({ sink, ports: { loader: new AudioFileLoader({ sidecar, cache }) } });
  return { service: new ScoreService(ports), sink };
}

interface Imported {
  scoreId: string;
  tempo: number;
  tempoSource: string;
  parts: { partId: string; instrument: string; voices: number }[];
  warnings: string[];
}

describe('cancion con seguidor de pulso', () => {
  it('mide el tempo por defecto y lo lleva hasta el MusicXML y el MIDI exportados', async () => {
    const { service: svc, sink } = service(['decode', 'beats', 'notes']);
    const result = (await svc.importFile(audio)) as unknown as Imported;

    expect(result.tempoSource).toBe('detected');
    expect(result.tempo).toBeCloseTo(TEMPO, 0);
    expect(result.warnings.some((w) => w.includes('se ha supuesto un tempo'))).toBe(false);

    await svc.export(result.scoreId, { format: 'musicxml' });
    const xml = new TextDecoder().decode(sink.saved.at(-1)!.artifact.data);
    expect(xml).toContain(`<sound tempo="${TEMPO}"/>`);
    expect(xml).toContain(`<per-minute>${TEMPO}</per-minute>`);

    await svc.export(result.scoreId, { format: 'midi' });
    const midi = parseMidi(sink.saved.at(-1)!.artifact.data);
    const tempo = midi.tracks.flat().find((event) => event.type === 'setTempo') as
      | { microsecondsPerBeat: number }
      | undefined;
    expect(tempo?.microsecondsPerBeat).toBe(Math.round(60_000_000 / TEMPO));
  });

  it('el bpm declarado manda sobre el detectado', async () => {
    const { service: svc } = service(['decode', 'beats', 'notes']);
    const result = (await svc.importFile(audio, {}, { bpm: 100 })) as unknown as Imported;
    expect(result.tempoSource).toBe('declared');
    expect(result.tempo).toBeCloseTo(100, 6);
  });

  it('una cancion sin separar sale en melodia, acompanamiento y bajo', async () => {
    const { service: svc } = service(['decode', 'beats', 'notes']);
    const result = (await svc.importFile(audio)) as unknown as Imported;

    expect(result.parts.map((part) => part.partId)).toEqual(['melodia', 'acompanamiento', 'bajo']);
    expect(result.parts.find((part) => part.partId === 'bajo')?.instrument).toBe('bass_guitar');
    expect(result.parts.every((part) => part.voices <= 2)).toBe(true);
  });

  it('con splitLayers desactivado vuelve a ser una sola parte', async () => {
    const { service: svc } = service(['decode', 'beats', 'notes']);
    const result = (await svc.importFile(audio, { layers: false })) as unknown as Imported;
    expect(result.parts).toHaveLength(1);
  });
});

describe('cancion sin seguidor de pulso: caida honesta', () => {
  it('sin la etapa beats supone 120 y dice por que y como instalarla', async () => {
    const { service: svc } = service(['decode', 'notes']);
    const result = (await svc.importFile(audio)) as unknown as Imported;

    expect(result.tempoSource).toBe('assumed');
    expect(result.tempo).toBe(120);
    const cause = result.warnings.find((w) => w.startsWith('No se ha medido el tempo'));
    expect(cause).toBeDefined();
    expect(cause).toContain('beats');
    expect(cause).toContain("sinfo-mir[beats]");
  });

  it('si el seguidor de pulso falla, transcribe igual y lo avisa en vez de reventar', async () => {
    const { service: svc } = service(['decode', 'beats', 'notes'], { FAKE_BEATS: 'fail' });
    const result = (await svc.importFile(audio)) as unknown as Imported;

    expect(result.tempoSource).toBe('assumed');
    expect(result.warnings.some((w) => w.includes('checkpoint corrupto'))).toBe(true);
    expect(result.parts.length).toBeGreaterThan(0);
  });

  it('separateStems sin la etapa separate se avisa en vez de ignorarse en silencio', async () => {
    const { service: svc } = service(['decode', 'beats', 'notes']);
    const result = (await svc.importFile(audio, {}, { separateStems: true })) as unknown as Imported;
    expect(result.warnings.some((w) => w.includes('separateStems') && w.includes('separate'))).toBe(
      true,
    );
  });
});
