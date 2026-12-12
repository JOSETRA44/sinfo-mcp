import {
  articulationLengthFactor,
  Duration,
  isRest,
  resolveVelocity,
  soundingPitch,
  type Dynamic,
  type Movement,
  type Score,
} from '@sinfo/core';
import type {
  AudioRenderer,
  AudioRenderOptions,
  ExportFormat,
  RenderedArtifact,
} from '@sinfo/engine';
import { getGroove, humanize, type PerformedNote } from '@sinfo/generate';
import { readFile } from 'node:fs/promises';
import { assignChannels } from '../midi/channels.js';
import { resolveSoundfont } from './soundfont.js';

/**
 * Sintesis a WAV con spessasynth_core.
 *
 * El sintetizador se maneja por EVENTOS DIRECTOS, no a traves de su
 * secuenciador ni de un archivo MIDI intermedio. Dos motivos: se evita el
 * rodeo de escribir bytes para volver a interpretarlos, y la posicion de cada
 * nota se calcula en muestras exactas a partir de las fracciones del dominio,
 * sin pasar por la rejilla de ticks.
 *
 * Aviso sobre para quien sirve esto: el agente NO puede oir el resultado. El
 * audio es para la persona. Lo que si puede verificar el agente es la
 * partitura grabada, que es una imagen y un modelo multimodal si la mira.
 */
export class WavRenderer implements AudioRenderer {
  readonly formats: readonly ExportFormat[] = ['wav'];

  private readonly soundfontChoice: string | null | undefined;
  /** El banco se lee y se analiza una sola vez: un SoundFont real pesa 30-140 MB. */
  private bank: Promise<LoadedBank> | null = null;
  /**
   * Un sintetizador POR frecuencia de muestreo. El procesador fija la
   * frecuencia al construirse; reutilizar uno creado a 44100 Hz para escribir
   * un WAV declarado a 22050 Hz hacia sonar la obra una octava mas grave y al
   * doble de duracion.
   */
  private readonly synths = new Map<number, Promise<SynthHandle>>();

  /**
   * @param soundfontPath Ruta a un SoundFont. Omitir para buscarlo solo: la
   *   variable `SINFO_SOUNDFONT` y, si no esta, el descargado con
   *   `sinfo-mcp soundfont`. Pasar `null` para exigir el banco incorporado
   *   IGNORANDO ambos.
   *
   * La distincion entre omitir y `null` no es un capricho. Sin ella, el
   * comportamiento del banco incorporado no se puede probar en una maquina que
   * tenga un SoundFont configurado: el test pasaria o fallaria segun quien lo
   * ejecute, que es lo mismo que no probar nada.
   */
  constructor(soundfontPath?: string | null) {
    // Se resuelve al cargar, no aqui: si alguien descarga el SoundFont con el
    // servidor ya arrancado, el siguiente renderizador lo encuentra.
    this.soundfontChoice = soundfontPath;
  }

  async render(score: Score, options: AudioRenderOptions = {}): Promise<RenderedArtifact> {
    const sampleRate = options.sampleRate ?? 44100;
    const movements = options.movementId
      ? [score.movement(options.movementId)]
      : [...score.movements];

    const events = scheduleEvents(score, movements, options);
    const seconds = events.reduce((end, event) => Math.max(end, event.at), 0) + 1.5;
    const totalSamples = Math.ceil(sampleRate * seconds);

    const { synth, soundfont, presets } = await this.load(sampleRate);
    const left = new Float32Array(totalSamples);
    const right = new Float32Array(totalSamples);

    renderBlocks(synth, events, left, right, sampleRate);

    const { audioToWav } = await import('spessasynth_core');
    const wav = audioToWav([left, right], sampleRate);

    let peak = 0;
    for (let i = 0; i < totalSamples; i += 7) peak = Math.max(peak, Math.abs(left[i]!));

    return {
      format: 'wav',
      data: new Uint8Array(wav),
      mimeType: 'audio/wav',
      filename: `${slugify(score.metadata.title)}.wav`,
      meta: {
        sampleRate,
        seconds: Math.round(seconds * 10) / 10,
        notes: events.filter((event) => event.type === 'on').length,
        soundfont,
        presets,
        peak: Math.round(peak * 1000) / 1000,
        ...(peak < 0.001
          ? {
              warning:
                'El audio ha salido en silencio. Casi siempre significa que el SoundFont no ' +
                'tiene los instrumentos que pide la partitura. Descarga el General MIDI libre ' +
                'con `sinfo-mcp soundfont`, o apunta otro con la variable SINFO_SOUNDFONT.',
            }
          : {}),
      },
    };
  }

  /**
   * Sintetizador listo para esta frecuencia de muestreo.
   *
   * Si no hay SoundFont configurado se usa el banco incorporado de la
   * libreria, que tiene UN solo sonido. No sirve para escuchar la obra, pero
   * si para comprobar que la cadena funciona de extremo a extremo, y evita
   * que el servidor falle por no tener un archivo de 140 MB instalado.
   */
  private async load(sampleRate: number): Promise<SynthHandle> {
    let handle = this.synths.get(sampleRate);
    if (handle === undefined) {
      handle = (async () => {
        const { SpessaSynthProcessor } = await import('spessasynth_core');
        const { bank, soundfont } = await this.loadBank();
        const synth = new SpessaSynthProcessor(sampleRate, { enableEventSystem: false });
        synth.soundBankManager.addSoundBank(bank, 'main');
        await synth.processorInitialized;
        return { synth, soundfont, presets: bank.presets.length };
      })();
      this.synths.set(sampleRate, handle);
    }
    return handle;
  }

  private loadBank(): Promise<LoadedBank> {
    this.bank ??= (async () => {
      const { BasicSoundBank, SoundBankLoader } = await import('spessasynth_core');

      const { path } = resolveSoundfont(this.soundfontChoice);
      let data: ArrayBuffer;
      let soundfont: string;
      if (path !== undefined) {
        const file = await readFile(path);
        data = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
        soundfont = path;
      } else {
        data = BasicSoundBank.getSampleSoundBankFile();
        soundfont =
          'incorporado (1 sonido para todo: no suena a la obra). Descarga el SoundFont libre ' +
          'con `sinfo-mcp soundfont` o define SINFO_SOUNDFONT';
      }

      return { bank: SoundBankLoader.fromArrayBuffer(data), soundfont };
    })();
    return this.bank;
  }
}

interface LoadedBank {
  readonly bank: import('spessasynth_core').BasicSoundBank;
  readonly soundfont: string;
}

interface SynthHandle {
  readonly synth: import('spessasynth_core').SpessaSynthProcessor;
  readonly soundfont: string;
  readonly presets: number;
}

interface TimedEvent {
  /** Segundos desde el inicio de la obra. */
  readonly at: number;
  readonly type: 'program' | 'on' | 'off';
  readonly channel: number;
  readonly value: number;
  readonly velocity: number;
}

/**
 * Convierte la partitura en eventos con su instante en SEGUNDOS.
 *
 * El tiempo se acumula respetando los cambios de tempo: dos notas iguales en
 * un adagio y en un presto no caen en el mismo sitio, y calcularlo con un
 * tempo unico desplazaria todo lo que viene despues del primer cambio.
 */
function scheduleEvents(
  score: Score,
  movements: readonly Movement[],
  options: AudioRenderOptions,
): TimedEvent[] {
  const parts = movements.flatMap((movement) => movement.parts);
  const channels = assignChannels(parts);
  const events: TimedEvent[] = [];
  const seen = new Set<number>();

  let elapsed = 0;
  for (const movement of movements) {
    for (const part of movement.parts) {
      const channel = channels.byPartId.get(part.id)!;

      if (!part.instrument.isPercussion && !seen.has(channel)) {
        events.push({ at: elapsed, type: 'program', channel, value: part.instrument.midiProgram, velocity: 0 });
        seen.add(channel);
      }

      const measure = movement.timeline.timeSignatureAt(Duration.ZERO).measureDuration;

      for (const voice of part.voices) {
        let dynamic: Dynamic | undefined;

        // Se recogen primero y se interpretan despues, igual que en el MIDI:
        // el groove necesita ver cada nota en su sitio dentro del compas.
        const raw: PerformedNote[] = [];
        for (const { position, event } of voice.positioned()) {
          if (event.dynamic !== undefined) dynamic = event.dynamic;
          if (isRest(event)) continue;
          raw.push({
            position,
            duration: event.duration,
            velocity: resolveVelocity(event, {
              instrumentOffset: part.instrument.velocityOffset,
              ...(dynamic !== undefined ? { prevailingDynamic: dynamic } : {}),
            }),
            event,
          });
        }

        const groove = options.groove ? getGroove(options.groove) : undefined;
        const played =
          groove || options.humanize
            ? humanize(raw, {
                ...(groove ? { groove } : {}),
                ...(options.humanize !== undefined ? { amount: options.humanize } : {}),
                // La semilla lleva la parte: si todas compartieran flujo, todos
                // los instrumentos se descuadrarian igual y sonaria a grabacion
                // desplazada, no a musicos tocando juntos.
                seed: `${options.performanceSeed ?? 'groove'}::${part.id}`,
                measureDuration: measure,
              })
            : raw;

        for (const note of played) {
          const { event, position } = note;
          const start = elapsed + secondsAt(movement, position);
          const written = secondsAt(movement, position.plus(note.duration)) -
            secondsAt(movement, position);
          const factor = Math.min(1, articulationLengthFactor(event.articulations ?? []));
          const sounding = Math.max(0.02, written * factor);
          const velocity = note.velocity;

          for (const pitch of event.pitches) {
            const midi = part.instrument.isPercussion
              ? pitch.midi
              : soundingPitch(part.instrument, pitch).midi;
            if (midi < 0 || midi > 127) continue;

            events.push({ at: start, type: 'on', channel, value: midi, velocity });
            events.push({ at: start + sounding, type: 'off', channel, value: midi, velocity: 0 });
          }
        }
      }
    }
    elapsed += secondsAt(movement, movement.duration);
  }

  // Los apagados van antes que los encendidos en el mismo instante, para que
  // repetir una nota no apague la que se acaba de pulsar.
  const order = { program: 0, off: 1, on: 2 } as const;
  return events.sort((a, b) => a.at - b.at || order[a.type] - order[b.type]);
}

/** Segundos transcurridos hasta esa posicion, respetando los cambios de tempo. */
function secondsAt(movement: Movement, position: Duration): number {
  const changes = movement.timeline.tempoChanges;
  let seconds = 0;

  for (const [index, change] of changes.entries()) {
    if (change.at.greaterThan(position)) break;
    const next = changes[index + 1]?.at;
    const segmentEnd = next && next.lessThan(position) ? next : position;
    seconds += change.value.secondsFor(segmentEnd.minus(change.at));
  }
  return seconds;
}

/** Tamano de bloque del sintetizador. */
const BLOCK = 128;

function renderBlocks(
  synth: import('spessasynth_core').SpessaSynthProcessor,
  events: readonly TimedEvent[],
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
): void {
  let next = 0;

  for (let offset = 0; offset + BLOCK <= left.length; offset += BLOCK) {
    const until = (offset + BLOCK) / sampleRate;

    // Los eventos se aplican al principio del bloque que les toca. El desfase
    // maximo son 128 muestras, menos de 3 ms: por debajo del umbral en que el
    // oido percibe que dos ataques no son simultaneos.
    while (next < events.length && events[next]!.at < until) {
      const event = events[next]!;
      if (event.type === 'program') synth.programChange(event.channel, event.value);
      else if (event.type === 'on') synth.noteOn(event.channel, event.value, event.velocity);
      else synth.noteOff(event.channel, event.value);
      next++;
    }

    synth.process(left.subarray(offset, offset + BLOCK), right.subarray(offset, offset + BLOCK));
  }
}

function slugify(text: string): string {
  const slug = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug === '' ? 'audio' : slug;
}
