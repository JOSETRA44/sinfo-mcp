import {
  Duration,
  INSTRUMENT_SPECS,
  type Instrument,
  KeySignature,
  type MusicalEvent,
  Pitch,
  Score,
  Tempo,
  TimeSignature,
  chord,
  getInstrument,
  note,
  restsBetween,
  writtenPitch,
} from '@sinfo/core';
import {
  type Performance,
  type PerformanceTrack,
  type TempoSource,
  averageTempo,
  beatsPerBar,
  gridFromTempo,
  performanceDuration,
} from '@sinfo/perform';
import { type GapPolicy, fillGaps } from './gaps.js';
import { type KeyEstimate, type WeightedPitch, estimateKey } from './key-estimate.js';
import { type LayerOptions, filledLayers, splitLayers } from './layers.js';
import { type QuantizeOptions, type QuantizedNote, quantize } from './quantize.js';
import { type RefineOptions, isMonophonicInstrument, refineNotes } from './refine.js';
import { spellPitch } from './spell.js';
import { type NoteGroup, type SeparateOptions, separateVoices } from './voices.js';

/**
 * Ensamblaje final: de interpretacion a partitura.
 *
 * Aqui se juntan las tres piezas —cuantizar, escribir las alteraciones,
 * separar voces— y se vuelca el resultado en el modelo de `@sinfo/core`.
 *
 * Lo que NO hay que hacer aqui es notacion. Partir las notas en las barras de
 * compas, encadenar las ligaduras de prolongacion y elegir figuras escribibles
 * ya lo hace `splitIntoMeasures` al exportar, y esta probado. Duplicarlo seria
 * el camino directo a dos comportamientos que se contradicen.
 */

export interface ToScoreOptions {
  readonly scoreId?: string | undefined;
  readonly title?: string | undefined;
  readonly composer?: string | undefined;
  /** Tonalidad impuesta. Si falta se estima de las notas. */
  readonly key?: KeySignature | undefined;
  /** Compas impuesto. Si falta se deduce de los tiempos fuertes. */
  readonly timeSignature?: TimeSignature | undefined;
  /** Instrumento para las pistas que no declaran ninguno. */
  readonly defaultInstrument?: string | undefined;
  /**
   * Cuantizacion. Su `gapPolicy` no se aplica al cuantizar sino aqui, parte
   * por parte y ya con el compas puesto (ver `fillGaps`). Si falta: `beat`
   * para audio, cuyos finales de nota no son fiables, y `measured` para todo
   * lo demas (un MIDI exacto, donde un silencio escrito significa algo).
   */
  readonly quantize?: QuantizeOptions | undefined;
  readonly separate?: SeparateOptions | undefined;
  /**
   * Depuracion con criterio musical antes de cuantizar.
   *
   * Va antes a proposito: un armonico fantasma que llega a la cuantizacion
   * arrastra consigo una figura, una voz y una grafia, y limpiarlo despues
   * obligaria a deshacer las tres.
   */
  readonly refine?: RefineOptions | undefined;
  /**
   * Que hacer con las pistas que son una MEZCLA (`PerformanceTrack.mixture`):
   * por defecto se reparten en melodia, acompanamiento y bajo; `false` las
   * deja en una sola parte, como antes.
   */
  readonly layers?: LayerOptions | false | undefined;
}

export interface TrackReport {
  readonly partId: string;
  readonly instrument: string;
  readonly voices: number;
  readonly notes: number;
  /** Desviacion media respecto al pulso, en fraccion de pulso. */
  readonly meanDeviation: number;
}

export interface ToScoreResult {
  readonly score: Score;
  readonly key: KeyEstimate;
  readonly timeSignature: TimeSignature;
  readonly tempo: number;
  /** De donde salio el tempo; `assumed` si no habia rejilla y se supuso. */
  readonly tempoSource: TempoSource;
  readonly tracks: readonly TrackReport[];
  /**
   * Lo que conviene mirar antes de fiarse del resultado. Se devuelven en vez
   * de registrarse por ahi: quien transcribe necesita saber que decisiones se
   * tomaron por el.
   */
  readonly warnings: readonly string[];
}

export function performanceToScore(
  performance: Performance,
  options: ToScoreOptions = {},
): ToScoreResult {
  // Lo que ya sabia quien leyo la fuente (por que no hay pulso, que no se
  // pudo separar...) va primero: explica los avisos que vienen despues.
  const warnings: string[] = [...(performance.warnings ?? [])];

  // ---- Rejilla. Sin ella no hay contra que medir.
  let grid = performance.grid;
  let tempoSource: TempoSource = performance.tempoSource ?? 'source';
  if (grid === undefined) {
    grid = gridFromTempo(120, Math.max(performanceDuration(performance), 1));
    tempoSource = 'assumed';
    warnings.push(
      'La interpretacion no traia rejilla de pulso: se ha supuesto un tempo constante de 120. ' +
        'Si venia de una ejecucion humana, el ritmo saldra desplazado.',
    );
  }

  // ---- Huecos: se deciden por parte, no sobre el flujo cuantizado. En una
  // mezcla, "la nota siguiente" del flujo casi siempre es de otra capa, y
  // cerrar ahi el hueco no limpiaba la melodia ni el bajo.
  const { gapPolicy: requestedGaps, ...quantizeOptions } = options.quantize ?? {};
  const gapPolicy: GapPolicy =
    requestedGaps ?? (performance.source?.kind === 'audio' ? 'beat' : 'measured');

  // ---- Depurar y cuantizar cada pista por separado.
  const quantized = performance.tracks.map((track) => {
    // La percusion no tiene armonicos ni registro que respetar: sus "alturas"
    // son sonidos de bateria, y filtrarlas como si fueran notas las destroza.
    const refined =
      track.isPercussion === true
        ? { notes: track.notes, report: null }
        : refineNotes(track.notes, {
            ...(track.instrumentId === undefined
              ? {}
              : { instrumentId: track.instrumentId }),
            ...options.refine,
          });

    if (refined.report !== null) {
      for (const explanation of refined.report.notes) {
        warnings.push(`[${track.id}] ${explanation}`);
      }
    }

    return { track, result: quantize(refined.notes, grid, quantizeOptions) };
  });

  // ---- Mezclas: repartir por funcion antes de escribir. Va despues de
  // cuantizar porque la rejilla es lo que hace exacto "a la vez".
  const written = quantized.flatMap((entry) => toWritten(entry, options.layers, warnings));

  // ---- Tonalidad: se estima con TODAS las pistas juntas.
  //
  // Una linea de bajo sola no dice casi nada sobre la tonalidad, y una voz
  // interior menos. Juntar el material es lo que da un perfil de clases de
  // altura con sentido.
  const weighted: WeightedPitch[] = [];
  for (const { track, result } of quantized) {
    if (track.isPercussion === true) continue;
    for (const item of result.notes) {
      weighted.push({ midi: item.midi, weight: item.duration.quarters });
    }
  }
  const estimated = estimateKey(weighted);
  const key = options.key ?? estimated.key;
  if (options.key === undefined && estimated.correlation < 0.5 && weighted.length > 0) {
    warnings.push(
      `La tonalidad estimada (${estimated.key.name}) tiene poca correlacion ` +
        `(${estimated.correlation.toFixed(2)}): musica muy cromatica o pocas notas. ` +
        'Las alteraciones pueden salir escritas al reves.',
    );
  }

  // ---- Compas y tempo.
  const perBar = beatsPerBar(grid);
  const declared =
    performance.timeSignatureHint === undefined
      ? undefined
      : TimeSignature.parse(performance.timeSignatureHint);
  const timeSignature = options.timeSignature ?? declared ?? TimeSignature.of(perBar ?? 4, 4);
  if (options.timeSignature === undefined && declared === undefined && perBar === null) {
    warnings.push(
      'No habia tiempos fuertes suficientes para deducir el compas: se ha supuesto 4/4.',
    );
  }
  const tempo = averageTempo(grid);

  // ---- Anacrusa: el modelo no tiene compas de entrada, asi que se desplaza.
  let offset = Duration.ZERO;
  for (const { result } of quantized) {
    for (const item of result.notes) {
      if (item.position.lessThan(offset)) offset = item.position;
    }
  }
  if (!offset.isZero) {
    warnings.push(
      `Habia ${offset.negated().toString()} de redonda antes del primer tiempo fuerte (anacrusa). ` +
        'Se ha desplazado la obra para que empiece en el compas 1, porque el modelo no ' +
        'representa compases de entrada incompletos.',
    );
  }

  // ---- Montar la partitura.
  const score = new Score(options.scoreId ?? 'transcribed', {
    title: options.title ?? performance.source?.name ?? 'Transcripcion',
    ...(options.composer !== undefined ? { composer: options.composer } : {}),
  });
  const movement = score.first;
  const { timeline } = movement;
  const start = timeline.timeSignatureChanges[0]?.at ?? Duration.ZERO;
  timeline.setTimeSignature(start, timeSignature);
  timeline.setTempo(start, Tempo.of(clampTempo(tempo)));
  timeline.setKey(start, key);

  const tracks: TrackReport[] = [];
  const used = new Set<string>();
  let lengthened = 0;

  for (const { track, notes: trackNotes, meanDeviation, line, clefByRegister, maxVoices } of written) {
    const instrumentId = resolveInstrument(track, options.defaultInstrument);
    const catalogued = getInstrument(instrumentId);
    if (!catalogued) continue;
    const instrument = clefByRegister ? withClefFor(catalogued, trackNotes) : catalogued;

    const partId = uniqueId(track.id || instrumentId, used);
    const part = movement.addPart(partId, instrument, track.name);

    const shiftedRaw = offset.isZero
      ? trackNotes
      : trackNotes.map((item) => ({ ...item, position: item.position.minus(offset) }));
    // Despues del desplazamiento por anacrusa, para que "el final del pulso"
    // sea el del compas escrito. La percusion se deja como se midio.
    const shifted =
      track.isPercussion === true
        ? shiftedRaw
        : fillGaps(shiftedRaw, gapPolicy, {
            beat: timeSignature.beatUnit,
            maxLegatoGap: options.quantize?.maxLegatoGap,
          });
    if (shifted !== shiftedRaw) {
      lengthened += shifted.filter((item, index) => item !== shiftedRaw[index]).length;
    }

    // Un instrumento monofonico —o una capa que es una linea por definicion,
    // como la melodia o el bajo de una mezcla— no puede repartirse en varias
    // voces por mucho que la cuantizacion haya dejado solapes de un paso.
    const mono = line || isMonophonicInstrument(instrumentId);
    const voices = separateVoices(mono ? singleLine(shifted) : shifted, {
      ...(maxVoices === undefined ? {} : { maxVoices }),
      ...options.separate,
      ...(mono ? { maxVoices: 1 } : {}),
    });
    voices.forEach((groups, index) => {
      const voice = part.ensureVoice(index === 0 ? 'v1' : `v${index + 1}`);
      fillVoice(voice, groups, timeline, key, instrument, track.isPercussion === true);
    });

    tracks.push({
      partId,
      instrument: instrumentId,
      voices: voices.length,
      notes: trackNotes.length,
      meanDeviation,
    });

    if (meanDeviation > 0.1) {
      warnings.push(
        `La pista "${partId}" se desvia de media ${meanDeviation.toFixed(3)} de pulso. ` +
          'Suele indicar que la rejilla de pulso esta mal, no el cuantizador.',
      );
    }
  }

  if (lengthened > 0) {
    const until =
      gapPolicy === 'legato'
        ? 'hasta la nota siguiente o el final de su pulso'
        : 'hasta el final de su pulso';
    const origin = requestedGaps === undefined ? ', por defecto con audio' : '';
    warnings.push(
      `${lengthened} notas alargadas ${until} (gapPolicy "${gapPolicy}"${origin}): ` +
        'un transcriptor corta cada nota cuando su sonido decae, y escrita tal cual dejaba ' +
        'silencios cortos que nadie toco. Para ver lo medido, gapPolicy "measured".',
    );
  }

  return { score, key: estimated, timeSignature, tempo, tempoSource, tracks, warnings };
}

// --------------------------------------------------------------- interiores

/** Una parte a escribir: la pista de origen o una capa de una mezcla. */
interface WrittenTrack {
  readonly track: PerformanceTrack;
  readonly notes: readonly QuantizedNote[];
  readonly meanDeviation: number;
  /** Es una linea sola por definicion (melodia o bajo de una mezcla). */
  readonly line: boolean;
  /** La clave se elige por el registro real de las notas. */
  readonly clefByRegister: boolean;
  /** Tope de voces por defecto de esta parte; `maxVoices` explicito manda. */
  readonly maxVoices?: number | undefined;
}

/**
 * Las capas de una mezcla y con que se escribe cada una.
 *
 * Melodia y acompanamiento van a piano porque no se sabe que instrumento los
 * toca (puede ser voz, guitarra o sintetizador) y el piano es el de registro
 * mas ancho: escribirlo como piano es una reduccion, y se dice. El bajo va a
 * bajo electrico, en clave de fa: es el instrumento que casi siempre lleva esa
 * funcion en una cancion, y su registro es el de la capa.
 */
const MIX_LAYERS = [
  { key: 'melody', id: 'melodia', name: 'Melodia', instrumentId: 'piano', line: true, maxVoices: 1 },
  // Dos voces: los acordes en una y lo que se solapa en otra. Con las cuatro
  // de serie, el relleno de una mezcla salia tan enredado como antes.
  { key: 'accompaniment', id: 'acompanamiento', name: 'Acompanamiento', instrumentId: 'piano', line: false, maxVoices: 2 },
  { key: 'bass', id: 'bajo', name: 'Bajo', instrumentId: 'bass_guitar', line: true, maxVoices: 1 },
] as const;

function toWritten(
  { track, result }: { track: PerformanceTrack; result: { notes: readonly QuantizedNote[]; meanDeviation: number } },
  layerOptions: LayerOptions | false | undefined,
  warnings: string[],
): WrittenTrack[] {
  const whole: WrittenTrack = {
    track,
    notes: result.notes,
    meanDeviation: result.meanDeviation,
    line: false,
    clefByRegister: false,
  };
  if (track.mixture !== true || track.isPercussion === true || layerOptions === false) return [whole];

  const layers = splitLayers(result.notes, layerOptions ?? {});
  if (filledLayers(layers) < 2) return [whole];

  const counts = MIX_LAYERS.map(({ key, name }) => `${name.toLowerCase()} ${layers[key].length}`);
  warnings.push(
    `[${track.id}] La pista es una mezcla de varios instrumentos y se ha repartido por registro ` +
      `en melodia (la linea mas aguda), acompanamiento y bajo (la linea mas grave): ` +
      `${counts.join(', ')} notas. Es una reduccion, no una separacion por instrumento: si la ` +
      'melodia real va por debajo de un acompanamiento agudo, saldra en "Acompanamiento". ' +
      'Melodia y acompanamiento se escriben para piano porque no se sabe que los toca. Para ' +
      'separar por fuentes usa separateStems; para una sola parte, splitLayers: false.',
  );

  return MIX_LAYERS.filter(({ key }) => layers[key].length > 0).map((layer) => ({
    track: {
      ...track,
      id: layer.id,
      name: layer.name,
      instrumentId: layer.instrumentId,
      mixture: false,
    },
    notes: layers[layer.key],
    meanDeviation: result.meanDeviation,
    line: layer.line,
    clefByRegister: layer.instrumentId === 'piano',
    maxVoices: layer.maxVoices,
  }));
}

/**
 * La clave que menos lineas adicionales pide para estas notas.
 *
 * Un acompanamiento de piano que vive entre do2 y do3 escrito en clave de sol
 * es un bosque de lineas adicionales. Se decide por la MEDIANA, no por la
 * media, para que unas pocas notas extremas no cambien la clave de todo.
 */
function withClefFor(instrument: Instrument, notes: readonly QuantizedNote[]): Instrument {
  if (notes.length === 0) return instrument;
  const sorted = notes.map((item) => item.midi).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 60;
  const clef = median < 60 ? 'bass' : 'treble';
  return clef === instrument.clef ? instrument : Object.freeze({ ...instrument, clef });
}

/**
 * Deja una sola nota por instante, YA cuantizada.
 *
 * La monofonia se impone dos veces y no por descuido. La primera, sobre los
 * tiempos medidos, quita los solapes reales. Pero al cuantizar se redondean
 * ataques y finales, y dos notas que no se pisaban acaban compartiendo
 * posicion o invadiendose un paso de rejilla. Aqui se resuelve lo que la
 * rejilla creo.
 *
 * `separateVoices` no puede hacerlo por su cuenta: su regla es no perder
 * nunca una nota, y abre voces antes que descartarlas. Es la regla correcta
 * para un piano y la equivocada para una garganta, y solo aqui se sabe cual
 * de los dos es.
 */
function singleLine(notes: readonly QuantizedNote[]): QuantizedNote[] {
  const ordered = [...notes].sort(
    (a, b) => a.position.compare(b.position) || b.velocity - a.velocity,
  );

  const kept: QuantizedNote[] = [];
  for (const note of ordered) {
    const previous = kept[kept.length - 1];
    if (previous === undefined) {
      kept.push(note);
      continue;
    }

    // Misma posicion: es una sola nota mal resuelta, gana la mas fuerte, que
    // el orden ya ha puesto delante.
    if (previous.position.equals(note.position)) continue;

    const end = previous.position.plus(previous.duration);
    if (end.greaterThan(note.position)) {
      kept[kept.length - 1] = { ...previous, duration: note.position.minus(previous.position) };
    }
    kept.push(note);
  }
  return kept;
}

/** Interfaz minima de `Voice` que hace falta aqui, para no importar la clase. */
interface VoiceLike {
  append(...events: MusicalEvent[]): unknown;
}

/**
 * Vuelca una voz rellenando los huecos con silencios.
 *
 * `Voice` es una sucesion sin huecos: cada silencio tiene que estar escrito.
 * `restsBetween` los parte por las barras de compas, como haria un copista, en
 * vez de dejar un silencio largo a caballo entre dos compases.
 */
function fillVoice(
  voice: VoiceLike,
  groups: readonly NoteGroup[],
  timeline: Parameters<typeof restsBetween>[0],
  key: KeySignature,
  instrument: Instrument,
  isPercussion: boolean,
): void {
  let cursor = Duration.ZERO;

  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i];
    if (group === undefined) continue;

    if (group.position.greaterThan(cursor)) {
      for (const silence of restsBetween(timeline, cursor, group.position)) voice.append(silence);
    }

    // La direccion melodica desempata las alteraciones cromaticas, asi que se
    // mira la nota siguiente de ESTA voz, que es la que continua la linea.
    const next = groups[i + 1]?.midis.at(-1);
    const top = group.midis.at(-1) ?? 0;
    const direction = next === undefined || next === top ? 0 : next > top ? 1 : -1;

    // Lo transcrito es altura SONANTE y la partitura guarda la ESCRITA. En un
    // instrumento en Do es lo mismo; en un bajo electrico o una guitarra, que
    // suenan una octava por debajo de lo que se lee, no: sin convertir, el
    // MIDI y el WAV sonaban una octava mas graves que la grabacion. Se
    // deletrea en la tonalidad de concierto y se traslada por intervalo, que
    // conserva la grafia (un fa sostenido sigue siendo sostenido).
    const pitches = group.midis.map((midi) =>
      isPercussion ? Pitch.fromMidi(midi) : writtenPitch(instrument, spellPitch(midi, key, direction)),
    );

    voice.append(
      pitches.length === 1 && pitches[0] !== undefined
        ? note(pitches[0], group.duration, { velocity: group.velocity })
        : chord(pitches, group.duration, { velocity: group.velocity }),
    );
    cursor = group.position.plus(group.duration);
  }
}

/**
 * Programa General MIDI a instrumento del catalogo.
 *
 * El catalogo solo tiene la direccion contraria —cada instrumento declara su
 * programa—, asi que el indice inverso se construye una vez. Gana el primero
 * declarado: varios instrumentos comparten programa (flauta y flauta en sol
 * son ambos el 73) y el catalogo los lista de mas comun a mas raro.
 */
const PROGRAM_TO_INSTRUMENT: ReadonlyMap<number, string> = (() => {
  const map = new Map<number, string>();
  for (const [id, spec] of Object.entries(INSTRUMENT_SPECS)) {
    if (spec.isPercussion === true) continue;
    if (!map.has(spec.midiProgram)) map.set(spec.midiProgram, id);
  }
  return map;
})();

function resolveInstrument(track: PerformanceTrack, fallback: string | undefined): string {
  if (track.instrumentId !== undefined && getInstrument(track.instrumentId)) {
    return track.instrumentId;
  }
  if (track.isPercussion === true) return findPercussion() ?? fallback ?? 'piano';
  if (track.midiProgram !== undefined) {
    const mapped = PROGRAM_TO_INSTRUMENT.get(track.midiProgram);
    if (mapped !== undefined) return mapped;
  }
  return fallback ?? 'piano';
}

function findPercussion(): string | undefined {
  for (const [id, spec] of Object.entries(INSTRUMENT_SPECS)) {
    if (spec.isPercussion === true) return id;
  }
  return undefined;
}

function uniqueId(base: string, used: Set<string>): string {
  const clean = base.replace(/[^\w-]+/g, '_') || 'part';
  if (!used.has(clean)) {
    used.add(clean);
    return clean;
  }
  for (let n = 2; ; n += 1) {
    const candidate = `${clean}${n}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
}

/** `Tempo.of` rechaza fuera de 0..800; una rejilla rara no debe tumbar la obra. */
function clampTempo(bpm: number): number {
  if (!Number.isFinite(bpm)) return 120;
  return Math.min(800, Math.max(1, Math.round(bpm * 100) / 100));
}
