import { Duration, TimeSignature, isRest } from '@sinfo/core';
import { type Performance, type RawNote, gridFromTempo } from '@sinfo/perform';
import { describe, expect, it } from 'vitest';
import { fillGaps } from './gaps.js';
import type { QuantizedNote } from './quantize.js';
import { type ToScoreOptions, performanceToScore } from './to-score.js';

/** Nota en negras: posicion y duracion se leen mejor asi que en redondas. */
const note = (quarters: number, lengthQuarters: number, midi = 60): QuantizedNote => ({
  position: Duration.of(Math.round(quarters * 8), 32),
  duration: Duration.of(Math.round(lengthQuarters * 8), 32),
  midi,
  velocity: 80,
  confidence: 1,
});

const QUARTER = Duration.QUARTER;
const lengths = (notes: readonly QuantizedNote[]): number[] =>
  notes.map((item) => item.duration.quarters);

describe('fillGaps', () => {
  it('measured no toca nada', () => {
    const notes = [note(0, 0.75), note(1, 0.5)];
    expect(lengths(fillGaps(notes, 'measured', { beat: QUARTER }))).toEqual([0.75, 0.5]);
  });

  it('beat completa el pulso: corchea con puntillo y silencio de semicorchea es una negra', () => {
    // Lo que sale de un bajo que toca negras cuando el detector corta cada
    // nota al decaer el sonido.
    const notes = [note(0, 0.75, 40), note(1, 0.5, 47), note(2, 0.75, 40), note(3, 0.5, 47)];
    expect(lengths(fillGaps(notes, 'beat', { beat: QUARTER }))).toEqual([1, 1, 1, 1]);
  });

  it('beat conserva los silencios de un pulso entero o mas', () => {
    // Nota en el primer tiempo y la siguiente en el cuarto: los tiempos 2 y 3
    // son una pausa de verdad.
    const notes = [note(0, 0.5), note(3, 1)];
    expect(lengths(fillGaps(notes, 'beat', { beat: QUARTER }))).toEqual([1, 1]);
  });

  it('beat conserva entero un silencio de un pulso que empieza a contratiempo', () => {
    // Regresion medida el 2026-12-24 (banco scripts/gap-bench.mjs, caso F):
    // corchea en el tiempo 2, silencio de negra desde su "y" y corchea en la
    // "y" del 3. Antes la corchea se alargaba hasta el final de su pulso y el
    // silencio real de un pulso quedaba en silencio de corchea.
    const notes = [note(0, 1), note(1, 0.5), note(2.5, 0.5)];
    const filled = fillGaps(notes, 'beat', { beat: QUARTER });
    expect(lengths(filled)).toEqual([1, 0.5, 0.5]);
  });

  it('beat recorta la cola de un hueco largo pero lo deja en un pulso como minimo', () => {
    // Nota medida en 0,625 pulsos y siguiente ataque en 1,5: el hueco no llega
    // a un pulso y la nota completa el suyo. Con nota de 0,5 y siguiente en
    // 2,25, el hueco de 1,75 queda en 1,25: se recorta la cola, pero un
    // silencio medido de un pulso o mas sigue siendolo.
    expect(lengths(fillGaps([note(0, 0.6), note(1.5, 0.5)], 'beat', { beat: QUARTER }))).toEqual([
      1, 0.5,
    ]);
    expect(lengths(fillGaps([note(0, 0.5), note(2.25, 0.5)], 'beat', { beat: QUARTER }))).toEqual([
      1, 0.75,
    ]);
  });

  it('beat se para en el ataque siguiente aunque caiga dentro del pulso', () => {
    // Dos corcheas cortadas: la primera llega hasta la segunda, no mas alla.
    const notes = [note(0, 0.25), note(0.5, 0.25)];
    expect(lengths(fillGaps(notes, 'beat', { beat: QUARTER }))).toEqual([0.5, 0.5]);
  });

  it('beat respeta los contratiempos: silencio de corchea y corchea, no sincopas', () => {
    // El "pa" de un acompanamiento: ataques en la segunda corchea de cada pulso.
    const notes = [note(0.5, 0.25), note(1.5, 0.25), note(2.5, 0.25)];
    const filled = fillGaps(notes, 'beat', { beat: QUARTER });
    expect(lengths(filled)).toEqual([0.5, 0.5, 0.5]);
  });

  it('el pulso es el del compas: en 6/8 una negra con puntillo', () => {
    const beat = TimeSignature.of(6, 8).beatUnit;
    expect(beat.equals(Duration.of(3, 8))).toBe(true);
    const notes = [note(0, 0.5), note(3, 0.5)];
    expect(lengths(fillGaps(notes, 'beat', { beat }))).toEqual([1.5, 1.5]);
  });

  it('las notas de un acorde con finales distintos acaban juntas', () => {
    // Si no acaban a la vez, el reparto de voces no puede tratarlas como un
    // acorde y abre una voz mas, con sus silencios.
    const notes = [note(0.5, 0.5, 59), note(0.5, 0.25, 67)];
    expect(lengths(fillGaps(notes, 'beat', { beat: QUARTER }))).toEqual([0.5, 0.5]);
  });

  it('nunca acorta ni crea solapes con ataques posteriores', () => {
    const notes = [note(0, 1.5, 60), note(1, 0.25, 64), note(1.75, 0.5, 67)];
    const filled = fillGaps(notes, 'beat', { beat: QUARTER });
    // La larga ya pisaba a la segunda: eso no se toca. La segunda se para en
    // la tercera, y la tercera completa su pulso.
    expect(lengths(filled)).toEqual([1.5, 0.75, 1.25]);
  });

  it('legato cierra huecos de hasta dos pulsos', () => {
    const notes = [note(0, 0.5), note(2.5, 1)];
    expect(lengths(fillGaps(notes, 'legato', { beat: QUARTER }))).toEqual([2.5, 1.5]);
  });

  it('legato no alarga una nota sobre un silencio largo: solo completa su pulso', () => {
    // Una entrada que espera dos compases es musica, no un hueco.
    const notes = [note(0, 0.5), note(8, 1)];
    expect(lengths(fillGaps(notes, 'legato', { beat: QUARTER }))).toEqual([1, 1]);
  });

  it('maxLegatoGap ajusta cuanto hueco cierra legato', () => {
    const notes = [note(0, 0.5), note(8, 1)];
    const filled = fillGaps(notes, 'legato', { beat: QUARTER, maxLegatoGap: 8 });
    expect(lengths(filled)).toEqual([8, 1]);
  });

  it('rechaza un pulso nulo y un hueco negativo', () => {
    expect(() => fillGaps([note(0, 1)], 'beat', { beat: Duration.ZERO })).toThrow();
    expect(() => fillGaps([note(0, 1)], 'legato', { beat: QUARTER, maxLegatoGap: -1 })).toThrow();
  });
});

// ---------------------------------------------------------- de punta a punta

/**
 * Dos compases de cancion a 120 tal y como los devuelve un transcriptor de
 * audio: bajo en negras, acorde en contratiempo y melodia en corcheas, todas
 * cortadas antes de tiempo porque el sonido decae (el patron medido en la
 * intro real del 2026-12-11).
 */
const BEAT = 0.5;
const cut = (beat: number, beats: number, midi: number): RawNote => ({
  onset: beat * BEAT,
  offset: (beat + beats) * BEAT,
  midi,
  velocity: 80,
  confidence: 0.5,
});

function decayedSong(kind: 'audio' | 'midi'): Performance {
  const notes: RawNote[] = [];
  for (let beat = 0; beat < 8; beat += 1) {
    notes.push(cut(beat, 0.7, beat % 2 === 0 ? 40 : 47)); // bajo: negras cortadas
    notes.push(cut(beat + 0.5, 0.3, 59), cut(beat + 0.5, 0.2, 64)); // "pa" en contratiempo
    notes.push(cut(beat, 0.3, 76), cut(beat + 0.5, 0.3, 79)); // melodia en corcheas
  }
  return {
    tracks: [{ id: 'audio', notes, mixture: true }],
    grid: gridFromTempo(120, 4),
    tempoSource: 'detected',
    source: { kind, name: 'cancion.wav' },
  };
}

function restsByPart(performance: Performance, options: ToScoreOptions = {}) {
  const { score } = performanceToScore(performance, options);
  return Object.fromEntries(
    score.first.parts.map((part) => [
      part.id,
      part.voices.reduce((sum, voice) => sum + voice.events.filter(isRest).length, 0),
    ]),
  );
}

describe('performanceToScore: huecos de una transcripcion de audio', () => {
  it('reproduce el problema: con lo medido hay mas silencios que notas', () => {
    const rests = restsByPart(decayedSong('audio'), { quantize: { gapPolicy: 'measured' } });
    // 8 negras de bajo, 16 corcheas de melodia: cada una arrastra un silencio
    // (salvo la ultima, porque la voz acaba con ella).
    expect(rests['bajo']).toBe(7);
    expect(rests['melodia']).toBe(15);
  });

  it('por defecto, con audio, el bajo sale en negras y la melodia sin silencios', () => {
    const { score } = performanceToScore(decayedSong('audio'));
    const bass = score.first.part('bajo').mainVoice.events;
    expect(bass.filter(isRest)).toHaveLength(0);
    expect(bass.every((event) => event.duration.equals(Duration.QUARTER))).toBe(true);

    const melody = score.first.part('melodia').mainVoice.events;
    expect(melody.filter(isRest)).toHaveLength(0);
    expect(melody.every((event) => event.duration.equals(Duration.EIGHTH))).toBe(true);

    // El "pa" sigue en contratiempo, y como acorde: una voz, no dos.
    const accompaniment = score.first.part('acompanamiento');
    expect(accompaniment.voices).toHaveLength(1);
    const events = accompaniment.mainVoice.events;
    expect(events.filter(isRest)).toHaveLength(8);
    expect(events.filter((event) => !isRest(event))).toHaveLength(8);
  });

  it('dice cuantas notas alargo y como volver a lo medido', () => {
    const { warnings } = performanceToScore(decayedSong('audio'));
    const notice = warnings.find((warning) => warning.includes('alargadas'));
    expect(notice).toMatch(
      /^\d+ notas alargadas hasta el final de su pulso \(gapPolicy "beat", por defecto con audio\)/,
    );
    expect(notice).toContain('"measured"');

    const measured = performanceToScore(decayedSong('audio'), {
      quantize: { gapPolicy: 'measured' },
    });
    expect(measured.warnings.some((warning) => warning.includes('alargadas'))).toBe(false);
  });

  it('un MIDI conserva lo medido por defecto: alli un silencio escrito significa algo', () => {
    const midi = restsByPart(decayedSong('midi'));
    const measured = restsByPart(decayedSong('midi'), { quantize: { gapPolicy: 'measured' } });
    expect(midi).toEqual(measured);
  });

  it('legato en una mezcla cierra los huecos de cada parte, no los del flujo revuelto', () => {
    // Antes legato se aplicaba antes de repartir: la "nota siguiente" de una
    // nota de melodia era casi siempre un acorde del acompanamiento, y el
    // hueco de la melodia seguia abierto.
    const rests = restsByPart(decayedSong('audio'), { quantize: { gapPolicy: 'legato' } });
    expect(rests['melodia']).toBe(0);
    expect(rests['bajo']).toBe(0);
  });
});
