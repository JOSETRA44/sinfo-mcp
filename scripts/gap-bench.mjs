/**
 * Banco de medida de `import_audio` SIN sidecar y de las politicas de huecos.
 *
 *   npm run build && npm run bench:gaps [-- --sweep] [-- --json] [-- --keep]
 *
 * --sweep: barrido exploratorio. --json: resultados crudos. --keep: deja los
 * WAV en out/gap-bench para escucharlos.
 *
 * Genera audio sintetico con verdad conocida (alturas, ataques, duraciones y
 * silencios escritos), lo pasa por la misma cadena que `import_audio` cuando
 * no hay sidecar (YIN + segmentacion, con bpm declarado) y lo convierte en
 * partitura con cada `gapPolicy`. Despues compara la partitura con lo escrito.
 *
 * La regla del experimento (casos, metricas y criterio) se fijo ANTES de
 * medir y esta en docs/experimentos/2026-12-24-gappolicy-sin-sidecar.md.
 *
 * El modulo tambien exporta las piezas para las pruebas de regresion
 * (scripts/gap-bench.test.mjs), que corren contra `src` con los alias de
 * vitest. Nada binario se versiona: los WAV se generan en cada corrida.
 */

import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Pitch, soundingPitch } from '@sinfo/core';
import { AudioFileLoader } from '@sinfo/mir';
import { performanceToScore } from '@sinfo/transcribe';

export const SAMPLE_RATE = 44_100;
export const POLICIES = ['measured', 'beat', 'legato'];
/** Tolerancia de ataque, en pulsos: una semicorchea. */
export const ONSET_TOLERANCE = 0.25;

// ------------------------------------------------------------------ casos

const R = null; // silencio

/**
 * Casos fijados en la regla sellada. `events` son pares [altura | null,
 * pulsos]; `articulation` es la fraccion de lo escrito que suena (se puede
 * imponer nota a nota con un tercer elemento).
 */
export const CASES = [
  {
    id: 'A',
    name: 'escala en negras',
    timbre: 'sine',
    bpm: 100,
    articulation: 0.9,
    events: ['C5', 'D5', 'E5', 'F5', 'G5', 'A5', 'B5', 'C6'].map((p) => [p, 1]),
  },
  {
    id: 'B',
    name: 'ritmo variado',
    timbre: 'flute',
    instrumentId: 'flute',
    bpm: 120,
    articulation: 0.9,
    events: [
      ['C5', 1], ['D5', 0.5], ['E5', 0.5], ['F5', 2], ['G5', 1.5], ['F5', 0.5],
      ['E5', 1], ['D5', 1], ['C5', 2], ['E5', 1], ['G5', 1], ['C6', 4],
    ],
  },
  {
    id: 'C',
    name: 'silencios de 1 y 2 pulsos',
    timbre: 'violin',
    instrumentId: 'violin',
    bpm: 90,
    articulation: 0.9,
    events: [
      ['G4', 1], ['A4', 1], ['B4', 1], [R, 1], ['C5', 1], ['D5', 1], [R, 2],
      ['E5', 1], ['D5', 1], ['C5', 1], [R, 1], ['B4', 2], ['A4', 2],
    ],
  },
  {
    id: 'D',
    name: 'bajo pulsado con silencio',
    timbre: 'pluck',
    instrumentId: 'bass_guitar',
    bpm: 110,
    articulation: 0.6,
    events: [
      ['A2', 1], ['A2', 1], ['E2', 1], ['A2', 1], ['D2', 1], ['D2', 1], [R, 1], ['A2', 1],
      ['E2', 1], ['E2', 1], ['G2', 1], ['A2', 1], ['A2', 2],
    ],
  },
  {
    id: 'E',
    name: 'corcheas staccato',
    timbre: 'flute',
    instrumentId: 'flute',
    bpm: 100,
    articulation: 0.5,
    events: [
      ['C5', 0.5], [R, 0.5], ['E5', 0.5], [R, 0.5], ['G5', 0.5], [R, 0.5], ['E5', 0.5], [R, 0.5],
      ['F5', 0.5], [R, 0.5], ['D5', 0.5], [R, 0.5], ['C5', 2, 0.9],
    ],
  },
  {
    id: 'F',
    name: 'silencio a contratiempo',
    timbre: 'violin',
    instrumentId: 'violin',
    bpm: 80,
    articulation: 0.9,
    events: [
      ['E5', 1], ['D5', 0.5], [R, 1], ['C5', 0.5], ['D5', 1], ['E5', 1.5], [R, 1], ['F5', 0.5],
      ['E5', 1], ['D5', 1], ['C5', 2],
    ],
  },
  {
    id: 'G',
    name: 'lenta, decaimiento de piano',
    timbre: 'piano',
    bpm: 60,
    articulation: 0.95,
    events: [['C4', 2], ['E4', 2], ['G4', 2], [R, 2], ['F4', 2], ['D4', 2], ['C4', 4]],
  },
  {
    id: 'H',
    name: 'rapida en corcheas',
    timbre: 'flute',
    instrumentId: 'flute',
    bpm: 140,
    articulation: 0.85,
    events: [
      ['C5', 0.5], ['D5', 0.5], ['E5', 0.5], ['F5', 0.5], ['G5', 0.5], ['A5', 0.5], ['G5', 0.5],
      ['F5', 0.5], ['E5', 1], [R, 1], ['D5', 0.5], ['E5', 0.5], ['F5', 0.5], ['D5', 0.5],
      ['C5', 2],
    ],
  },
];

/** Verdad de referencia en pulsos: notas y silencios escritos. */
export function truthOf(testCase) {
  const notes = [];
  const rests = [];
  let at = 0;
  for (const [pitch, beats] of testCase.events) {
    if (pitch === null) rests.push({ onset: at, end: at + beats });
    else notes.push({ onset: at, duration: beats, midi: Pitch.parse(pitch).midi });
    at += beats;
  }
  return { notes, rests, length: at };
}

// ------------------------------------------------------------- sintesis

/** Generador pseudoaleatorio con semilla (mulberry32): corridas identicas. */
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TIMBRES = {
  sine: { harmonics: [1], decay: null, vibrato: 0, breath: 0 },
  flute: { harmonics: [1, 0.45, 0.2, 0.08], decay: null, vibrato: 0, breath: 0.015 },
  // Diente de sierra suavizado (1/n con caida extra), vibrato de 5,5 Hz.
  violin: {
    harmonics: Array.from({ length: 10 }, (_, i) => 1 / (i + 1) ** 1.2),
    decay: null,
    vibrato: 0.2,
    breath: 0,
  },
  // Cuerda pulsada: los armonicos altos se apagan antes.
  pluck: { harmonics: [1, 0.6, 0.35, 0.2, 0.1, 0.05], decay: 0.45, vibrato: 0, breath: 0 },
  piano: { harmonics: [1, 0.3, 0.1], decay: 1.1, vibrato: 0, breath: 0 },
};

const ATTACK = 0.01;
const RELEASE = 0.04;
const JITTER = 0.012;
const TAIL = 0.6;

/** Muestras mono en [-1, 1] y los tiempos reales (segundos) de cada nota. */
export function synthesize(testCase, seed = 20261224) {
  const timbre = TIMBRES[testCase.timbre];
  if (!timbre) throw new Error(`Timbre desconocido: ${testCase.timbre}`);
  const rand = random(seed);
  const secondsPerBeat = 60 / testCase.bpm;
  const { length } = truthOf(testCase);
  const total = Math.ceil((length * secondsPerBeat + TAIL) * SAMPLE_RATE);
  const samples = new Float32Array(total);
  const peak = 0.5;

  let at = 0;
  for (const [pitch, beats, ownArticulation] of testCase.events) {
    const writtenStart = at * secondsPerBeat;
    at += beats;
    if (pitch === null) continue;
    const articulation = ownArticulation ?? testCase.articulation;
    const start = Math.max(0, writtenStart + (rand() * 2 - 1) * (testCase.jitter ?? JITTER));
    const sounding = beats * secondsPerBeat * articulation;
    const frequency = Pitch.parse(pitch).frequency();
    const first = Math.floor(start * SAMPLE_RATE);
    const last = Math.min(total, Math.ceil((start + sounding + RELEASE) * SAMPLE_RATE));

    let phase = 0;
    for (let i = first; i < last; i += 1) {
      const t = (i - first) / SAMPLE_RATE;
      // Vibrato con entrada retardada, como lo haria un violinista.
      const depth = timbre.vibrato * Math.min(1, t / 0.25);
      const f = frequency * 2 ** ((depth * Math.sin(2 * Math.PI * 5.5 * t)) / 12);
      phase += (2 * Math.PI * f) / SAMPLE_RATE;

      let value = 0;
      timbre.harmonics.forEach((amplitude, index) => {
        const n = index + 1;
        if (f * n >= SAMPLE_RATE / 2) return;
        const decay = timbre.decay === null ? 1 : Math.exp(-t / (timbre.decay / Math.sqrt(n)));
        value += amplitude * decay * Math.sin(n * phase);
      });
      if (timbre.breath > 0) value += timbre.breath * (rand() * 2 - 1);

      const envelope =
        t < ATTACK
          ? t / ATTACK
          : t <= sounding
            ? 1
            : Math.max(0, 1 - (t - sounding) / RELEASE);
      samples[i] += (peak * envelope * value) / timbre.harmonics.length ** 0.5;
    }
  }
  return samples;
}

/** WAV PCM de 16 bits mono. */
export function encodeWav(samples, sampleRate = SAMPLE_RATE) {
  const buffer = Buffer.alloc(44 + samples.length * 2);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + samples.length * 2, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i += 1) {
    const clipped = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(clipped * 32767), 44 + i * 2);
  }
  return new Uint8Array(buffer);
}

// --------------------------------------------------------------- cadena

/** Sidecar ausente: fuerza el camino de YIN aunque la maquina tenga uno. */
const NO_SIDECAR = {
  describe: async () => null,
  verify: async () => null,
  invoke: async () => {
    throw new Error('sin sidecar');
  },
};

/**
 * Lee la partitura: notas (ligaduras fundidas) en pulsos desde el compas 1.
 *
 * Las alturas se devuelven SONANTES: la partitura guarda lo escrito, y un
 * bajo electrico se escribe una octava por encima de lo que suena.
 */
export function notesOfScore(score) {
  const notes = [];
  for (const part of score.first.parts) {
    for (const voice of part.voices) {
      let at = 0;
      let open = null;
      for (const event of voice.events) {
        const beats = event.duration.quarters;
        if (event.pitches.length > 0) {
          const midi = soundingPitch(part.instrument, event.pitches[0]).midi;
          if (open !== null && open.midi === midi && (event.tie === 'continue' || event.tie === 'stop')) {
            open.duration += beats;
          } else {
            open = { onset: at, duration: beats, midi };
            notes.push(open);
          }
          if (event.tie !== 'start' && event.tie !== 'continue') open = null;
        } else {
          open = null;
        }
        at += beats;
      }
    }
  }
  return notes.sort((a, b) => a.onset - b.onset);
}

/** Lee el WAV una vez con la cadena sin sidecar. */
export async function loadCase(testCase, directory) {
  const path = join(directory, `caso-${testCase.id}.wav`);
  await writeFile(path, encodeWav(synthesize(testCase)));
  const loader = new AudioFileLoader({ sidecar: NO_SIDECAR });
  return loader.load(path, {
    bpm: testCase.bpm,
    ...(testCase.instrumentId === undefined ? {} : { instrumentId: testCase.instrumentId }),
  });
}

// ------------------------------------------------------------- metricas

function overlap(a0, a1, b0, b1) {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

/** Huecos sin nota entre la primera nota y el final de la ultima. */
function silencesOf(notes) {
  if (notes.length === 0) return [];
  const sorted = [...notes].sort((a, b) => a.onset - b.onset);
  const silences = [];
  let reach = sorted[0].onset + sorted[0].duration;
  for (const item of sorted.slice(1)) {
    if (item.onset > reach + 1e-9) silences.push({ onset: reach, end: item.onset });
    reach = Math.max(reach, item.onset + item.duration);
  }
  return silences;
}

/** Emparejamiento uno a uno por ataque, voraz por cercania. */
function match(reference, estimated) {
  const candidates = [];
  reference.forEach((ref, i) => {
    estimated.forEach((est, j) => {
      const distance = Math.abs(ref.onset - est.onset);
      if (distance <= ONSET_TOLERANCE + 1e-9) candidates.push({ i, j, distance });
    });
  });
  candidates.sort((a, b) => a.distance - b.distance);
  const usedRef = new Set();
  const usedEst = new Set();
  const pairs = [];
  for (const { i, j } of candidates) {
    if (usedRef.has(i) || usedEst.has(j)) continue;
    usedRef.add(i);
    usedEst.add(j);
    pairs.push([reference[i], estimated[j]]);
  }
  return pairs;
}

/** Todas las metricas de la regla sellada para un caso y una politica. */
export function measure(truth, notes) {
  const pairs = match(truth.notes, notes);
  const pitchHits = pairs.filter(([ref, est]) => ref.midi === est.midi).length;
  const precision = notes.length === 0 ? 0 : pairs.length / notes.length;
  const recall = truth.notes.length === 0 ? 0 : pairs.length / truth.notes.length;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  const durationError =
    pairs.length === 0
      ? Number.NaN
      : pairs.reduce((sum, [ref, est]) => sum + Math.abs(ref.duration - est.duration), 0) /
        pairs.length;

  const silences = silencesOf(notes);
  const falseRests = silences.filter((silence) => {
    const covered = truth.rests.reduce(
      (sum, rest) => sum + overlap(silence.onset, silence.end, rest.onset, rest.end),
      0,
    );
    return covered < 0.5 * (silence.end - silence.onset) - 1e-9;
  });
  const restReport = truth.rests.map((rest) => {
    const kept = silences.reduce(
      (sum, silence) => sum + overlap(rest.onset, rest.end, silence.onset, silence.end),
      0,
    );
    const fraction = kept / (rest.end - rest.onset);
    return { ...rest, kept: fraction, deleted: fraction < 0.5 - 1e-9 };
  });
  const isLong = (rest) => rest.end - rest.onset >= 1 - 1e-9;

  return {
    notes: notes.length,
    reference: truth.notes.length,
    pitchAccuracy: pairs.length === 0 ? 0 : pitchHits / pairs.length,
    onset: { precision, recall, f1 },
    durationError,
    falseRests: falseRests.length,
    falseRestBeats: falseRests.reduce((sum, rest) => sum + rest.end - rest.onset, 0),
    realRests: restReport,
    deletedLong: restReport.filter((rest) => rest.deleted && isLong(rest)).length,
    deletedShort: restReport.filter((rest) => rest.deleted && !isLong(rest)).length,
    longRests: restReport.filter(isLong).length,
    shortRests: restReport.filter((rest) => !isLong(rest)).length,
  };
}

/** Corre todos los casos con todas las politicas. */
export async function runBench({ cases = CASES, directory } = {}) {
  const own = directory === undefined;
  const dir = directory ?? (await mkdtemp(join(tmpdir(), 'sinfo-gap-bench-')));
  try {
    const results = [];
    for (const testCase of cases) {
      const truth = truthOf(testCase);
      const performance = await loadCase(testCase, dir);
      const raw = performance.tracks[0]?.notes ?? [];
      for (const policy of POLICIES) {
        const outcome = performanceToScore(performance, { quantize: { gapPolicy: policy } });
        results.push({
          case: testCase.id,
          name: testCase.name,
          policy,
          rawNotes: raw.length,
          warnings: outcome.warnings,
          transcribed: notesOfScore(outcome.score),
          ...measure(truth, notesOfScore(outcome.score)),
        });
      }
    }
    return results;
  } finally {
    if (own) await rm(dir, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------- informe

const pct = (value) => `${(value * 100).toFixed(0)}%`;

export function formatTable(results) {
  const lines = [
    '| Caso | Política | Notas ref/trans | Altura | Ataques F1 | Err. duración (pulsos) | Silencios falsos (n / pulsos) | Reales ≥1 pulso borrados | Reales <1 pulso borrados |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  for (const r of results) {
    lines.push(
      `| ${r.case} ${r.name} | ${r.policy} | ${r.reference}/${r.notes} | ${pct(r.pitchAccuracy)} | ` +
        `${pct(r.onset.f1)} | ${r.durationError.toFixed(3)} | ${r.falseRests} / ${r.falseRestBeats.toFixed(2)} | ` +
        `${r.deletedLong}/${r.longRests} | ${r.deletedShort}/${r.shortRests} |`,
    );
  }
  return lines.join('\n');
}

export function totals(results) {
  const byPolicy = {};
  for (const policy of POLICIES) {
    const rows = results.filter((r) => r.policy === policy);
    const matched = rows.reduce((s, r) => s + Math.round(r.onset.recall * r.reference), 0);
    byPolicy[policy] = {
      pitchAccuracy:
        rows.reduce((s, r) => s + r.pitchAccuracy * Math.round(r.onset.recall * r.reference), 0) /
        Math.max(1, matched),
      onsetF1: rows.reduce((s, r) => s + r.onset.f1, 0) / rows.length,
      durationError:
        rows.reduce((s, r) => s + r.durationError * Math.round(r.onset.recall * r.reference), 0) /
        Math.max(1, matched),
      falseRests: rows.reduce((s, r) => s + r.falseRests, 0),
      falseRestBeats: rows.reduce((s, r) => s + r.falseRestBeats, 0),
      deletedLong: rows.reduce((s, r) => s + r.deletedLong, 0),
      longRests: rows.reduce((s, r) => s + r.longRests, 0),
      deletedShort: rows.reduce((s, r) => s + r.deletedShort, 0),
      shortRests: rows.reduce((s, r) => s + r.shortRests, 0),
    };
  }
  return byPolicy;
}

export function formatTotals(byPolicy) {
  const lines = [
    '| Política | Altura | Ataques F1 medio | Err. duración medio (pulsos) | Silencios falsos (n / pulsos) | Reales ≥1 pulso borrados | Reales <1 pulso borrados |',
    '|---|---|---|---|---|---|---|',
  ];
  for (const [policy, t] of Object.entries(byPolicy)) {
    lines.push(
      `| ${policy} | ${pct(t.pitchAccuracy)} | ${pct(t.onsetF1)} | ${t.durationError.toFixed(3)} | ` +
        `${t.falseRests} / ${t.falseRestBeats.toFixed(2)} | ${t.deletedLong}/${t.longRests} | ${t.deletedShort}/${t.shortRests} |`,
    );
  }
  return lines.join('\n');
}

/**
 * Barrido EXPLORATORIO, fuera de la regla sellada: todos los casos con menos
 * articulacion (notas que se apagan antes: 0,3 / 0,5 / 0,7) y con desviacion
 * temporal de +-30 ms. Sirve para ver donde se rompe cada politica, no para el veredicto.
 */
export function sweepCases() {
  const variants = [];
  for (const base of CASES) {
    for (const articulation of [0.3, 0.5, 0.7]) {
      variants.push({ ...base, id: `${base.id}-a${articulation}`, articulation });
    }
    variants.push({ ...base, id: `${base.id}-j30`, jitter: 0.03 });
  }
  return variants;
}

async function main() {
  const json = process.argv.includes('--json');
  const keep = process.argv.includes('--keep');
  const directory = keep ? join(process.cwd(), 'out', 'gap-bench') : undefined;
  if (directory) await mkdir(directory, { recursive: true });
  const started = Date.now();
  const sweep = process.argv.includes('--sweep');
  const results = await runBench({ directory, ...(sweep ? { cases: sweepCases() } : {}) });
  if (json) {
    console.log(JSON.stringify(results, null, 2));
    return;
  }
  console.log(formatTable(results));
  console.log();
  console.log(formatTotals(totals(results)));
  console.log(`\n${results.length / POLICIES.length} casos x ${POLICIES.length} politicas en ${((Date.now() - started) / 1000).toFixed(1)} s`);
  if (directory) console.log(`WAV en ${directory}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
