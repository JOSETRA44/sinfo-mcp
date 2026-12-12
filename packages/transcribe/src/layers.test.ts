import { Duration, isRest, soundingPitch } from '@sinfo/core';
import { type Performance, type RawNote, gridFromTempo } from '@sinfo/perform';
import { describe, expect, it } from 'vitest';
import { filledLayers, splitLayers } from './layers.js';
import type { QuantizedNote } from './quantize.js';
import { performanceToScore } from './to-score.js';

/** Nota en negras: posicion y duracion se leen mejor asi que en redondas. */
const note = (quarters: number, lengthQuarters: number, midi: number): QuantizedNote => ({
  position: Duration.of(quarters, 4),
  duration: Duration.of(lengthQuarters, 4),
  midi,
  velocity: 80,
  confidence: 1,
});

const midis = (notes: readonly QuantizedNote[]) => notes.map((item) => item.midi);

describe('splitLayers', () => {
  it('melodia arriba, bajo abajo y el relleno armonico en medio', () => {
    // Un compas de cancion: bajo en negras, acorde en blanca, melodia en negras.
    const notes = [
      note(0, 1, 36), note(1, 1, 43), note(2, 1, 36), note(3, 1, 43),
      note(0, 2, 60), note(0, 2, 64), note(0, 2, 67),
      note(2, 2, 60), note(2, 2, 64), note(2, 2, 67),
      note(0, 1, 72), note(1, 1, 74), note(2, 1, 76), note(3, 1, 74),
    ];
    const layers = splitLayers(notes);

    expect(midis(layers.melody)).toEqual([72, 74, 76, 74]);
    expect(midis(layers.bass)).toEqual([36, 43, 36, 43]);
    expect(midis(layers.accompaniment).sort()).toEqual([60, 60, 64, 64, 67, 67]);
    // No se pierde ni se inventa ninguna nota.
    expect(layers.melody.length + layers.accompaniment.length + layers.bass.length).toBe(
      notes.length,
    );
  });

  it('una nota que entra por debajo no le roba el sitio a una melodia tenida', () => {
    // La melodia sostiene un sol 4 dos tiempos; en el segundo entra un mi 4.
    const layers = splitLayers([note(0, 2, 67), note(1, 1, 64), note(0, 1, 40)]);
    expect(midis(layers.melody)).toEqual([67]);
    expect(layers.melody[0]?.duration.equals(Duration.of(2, 4))).toBe(true);
    expect(midis(layers.accompaniment)).toEqual([64]);
  });

  it('una nota mas aguda si releva a la melodia, y la anterior se recorta', () => {
    const layers = splitLayers([note(0, 2, 67), note(1, 1, 71)]);
    expect(midis(layers.melody)).toEqual([67, 71]);
    expect(layers.melody[0]?.duration.equals(Duration.of(1, 4))).toBe(true);
  });

  it('cuando la melodia calla, el bajo no se cuela en la parte de melodia', () => {
    const layers = splitLayers([note(0, 1, 72), note(1, 1, 40), note(2, 1, 74)]);
    expect(midis(layers.melody)).toEqual([72, 74]);
    expect(midis(layers.bass)).toEqual([40]);
  });

  it('una linea sola no se reparte: solo llena una capa', () => {
    const layers = splitLayers([note(0, 1, 72), note(1, 1, 74), note(2, 1, 76)]);
    expect(filledLayers(layers)).toBe(1);
  });

  it('el techo del bajo es configurable', () => {
    const notes = [note(0, 1, 72), note(0, 1, 57)];
    expect(midis(splitLayers(notes).bass)).toEqual([]);
    expect(midis(splitLayers(notes, { bassCeiling: 59 }).bass)).toEqual([57]);
  });
});

// ------------------------------------------------- integracion con el ensamblador

const BPM = 120;
const BEAT = 60 / BPM;
const raw = (beat: number, beats: number, midi: number): RawNote => ({
  onset: beat * BEAT,
  offset: (beat + beats) * BEAT - 0.02,
  midi,
  velocity: 80,
  confidence: 0.9,
});

/** Dos compases de "cancion" transcrita como un solo flujo, como la da basic-pitch. */
function songNotes(): RawNote[] {
  const notes: RawNote[] = [];
  const melody = [72, 74, 76, 74, 72, 71, 72, 74];
  for (let beat = 0; beat < 8; beat += 1) {
    notes.push(raw(beat, 1, beat % 2 === 0 ? 36 : 43));
    notes.push(raw(beat, 1, melody[beat] ?? 72));
  }
  for (const start of [0, 2, 4, 6]) {
    for (const midi of [60, 64, 67]) notes.push(raw(start, 2, midi));
  }
  return notes;
}

const song = (extra: Partial<Performance['tracks'][number]> = {}): Performance => ({
  tracks: [{ id: 'audio', name: 'mezcla', notes: songNotes(), ...extra }],
  grid: gridFromTempo(BPM, 8 * BEAT + 1),
  tempoSource: 'detected',
});

describe('performanceToScore con una mezcla', () => {
  it('reparte la mezcla en melodia, acompanamiento y bajo en vez de una parte de 4 voces', () => {
    // Sin depuracion: el do 4 del acorde es quincena exacta del bajo y los
    // acordes repetidos se tocan casi ligados, asi que el filtro de armonicos
    // y la fusion de duplicados los tocarian. Aqui se mide el reparto.
    const result = performanceToScore(song({ mixture: true }), {
      refine: { dropHarmonics: false, mergeDuplicates: false },
    });
    const parts = result.score.first.parts;

    expect(parts.map((part) => part.id)).toEqual(['melodia', 'acompanamiento', 'bajo']);
    const byId = Object.fromEntries(result.tracks.map((track) => [track.partId, track]));
    expect(byId['melodia']?.voices).toBe(1);
    expect(byId['bajo']?.voices).toBe(1);
    expect(byId['bajo']?.instrument).toBe('bass_guitar');
    expect(byId['melodia']?.notes).toBe(8);
    expect(byId['bajo']?.notes).toBe(8);
    expect(byId['acompanamiento']?.notes).toBe(12);
    expect(byId['acompanamiento']?.voices).toBeLessThanOrEqual(2);
    expect(result.warnings.some((warning) => warning.includes('reduccion'))).toBe(true);
  });

  it('elige la clave del acompanamiento por su registro', () => {
    const low = songNotes().map((item) => (item.midi >= 60 && item.midi <= 67 ? { ...item, midi: item.midi - 12 } : item));
    const result = performanceToScore({ ...song(), tracks: [{ id: 'audio', notes: low, mixture: true }] });
    const accompaniment = result.score.first.parts.find((part) => part.id === 'acompanamiento');
    expect(accompaniment?.instrument.clef).toBe('bass');
    expect(result.score.first.parts.find((part) => part.id === 'melodia')?.instrument.clef).toBe('treble');
  });

  it('con layers: false deja la mezcla en una sola parte, como antes', () => {
    const result = performanceToScore(song({ mixture: true }), { layers: false });
    expect(result.score.first.parts).toHaveLength(1);
    expect(result.tracks[0]?.voices).toBeGreaterThan(1);
  });

  it('una pista que no es mezcla (instrumento declarado) no se reparte', () => {
    const result = performanceToScore(song({ instrumentId: 'piano' }));
    expect(result.score.first.parts).toHaveLength(1);
  });
});

describe('performanceToScore: procedencia del tempo', () => {
  it('dice "detected" cuando la rejilla vino del seguidor de pulso', () => {
    const result = performanceToScore(song());
    expect(result.tempoSource).toBe('detected');
    expect(result.tempo).toBeCloseTo(BPM, 6);
  });

  it('dice "assumed" cuando no habia rejilla y se supuso 120', () => {
    const { grid: _grid, tempoSource: _source, ...rest } = song();
    const result = performanceToScore(rest);
    expect(result.tempoSource).toBe('assumed');
  });

  it('los avisos de la lectura van delante de los del ensamblador', () => {
    const result = performanceToScore({ ...song(), warnings: ['No se ha medido el tempo: ...'] });
    expect(result.warnings[0]).toBe('No se ha medido el tempo: ...');
  });
});

describe('performanceToScore: instrumentos transpositores', () => {
  it('escribe la altura ESCRITA, de modo que suena lo que se transcribio', () => {
    // Un bajo electrico suena una octava por debajo de lo que se lee. Lo
    // transcrito (mi 1 = MIDI 28... aqui mi 2 = 40) es lo que SONO.
    const result = performanceToScore({
      tracks: [{ id: 'bajo', instrumentId: 'bass_guitar', notes: [raw(0, 1, 40), raw(1, 1, 43)] }],
      grid: gridFromTempo(BPM, 3),
    });
    const part = result.score.first.parts[0];
    const events = (part?.mainVoice.events ?? []).filter((event) => !isRest(event));
    const written = events.map((event) => event.pitches[0]?.midi);
    const sounding = events.map((event) =>
      part === undefined || event.pitches[0] === undefined
        ? undefined
        : soundingPitch(part.instrument, event.pitches[0]).midi,
    );

    expect(written).toEqual([52, 55]);
    expect(sounding).toEqual([40, 43]);
  });
});
