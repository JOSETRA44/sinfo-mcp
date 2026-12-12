import type { Duration } from '@sinfo/core';
import type { QuantizedNote } from './quantize.js';

/**
 * Reparto de una MEZCLA transcrita en melodia, acompanamiento y bajo.
 *
 * El problema: la transcripcion polifonica de una cancion sin separar en
 * pistas da un solo flujo de notas con voz, bajo, teclados y guitarras
 * revueltos. Escrito en una parte salen cuatro voces cruzandose en un
 * pentagrama que no se puede leer ni tocar.
 *
 * El criterio es el de cualquier reduccion o lead sheet: la melodia suele ser
 * la linea MAS AGUDA y el bajo la MAS GRAVE; lo de en medio es relleno
 * armonico. Para la melodia se usa el algoritmo "skyline" (Uitdenbogerd y
 * Zobel, 1998): en cada instante gana la nota mas aguda que suena. Para el
 * bajo, su espejo por abajo, limitado a un registro de bajo.
 *
 * Lo que esto NO es: separacion por instrumento. Si la melodia real va por
 * debajo de un acompanamiento agudo (una voz grave bajo un arpegio de piano),
 * el skyline se queda con el arpegio. Por eso quien lo use tiene que avisar
 * de que es una reduccion, y la separacion en pistas sigue siendo mejor
 * cuando esta disponible.
 */

export interface LayerOptions {
  /**
   * Nota MIDI mas aguda que todavia se considera linea de bajo. 55 (sol 2,
   * G3 en notacion cientifica) por defecto: es el techo habitual de una linea
   * de bajo electrico y de la mano izquierda de un piano acompanante. Por
   * encima, la nota mas grave de un acorde suele ser una voz interior.
   */
  readonly bassCeiling?: number | undefined;
  /**
   * Nota MIDI por debajo de la cual nada es melodia, aunque sea lo mas agudo
   * que suena. Por defecto, el techo del bajo: sin esto, cuando la melodia
   * calla, el skyline se llevaria el bajo a la parte de melodia.
   */
  readonly melodyFloor?: number | undefined;
}

export interface Layers {
  readonly melody: readonly QuantizedNote[];
  readonly accompaniment: readonly QuantizedNote[];
  readonly bass: readonly QuantizedNote[];
}

export const DEFAULT_BASS_CEILING = 55;

/**
 * Reparte las notas en tres capas. No pierde ni inventa notas: cada nota de
 * entrada sale en exactamente una capa, aunque las de melodia y bajo pueden
 * salir RECORTADAS cuando una nota nueva de su capa entra mientras suenan
 * (en una linea sola no caben dos notas a la vez).
 */
export function splitLayers(notes: readonly QuantizedNote[], options: LayerOptions = {}): Layers {
  const ceiling = options.bassCeiling ?? DEFAULT_BASS_CEILING;
  const floor = options.melodyFloor ?? ceiling;

  const melodyPicks = skyline(notes, (note) => note.midi > floor, 'highest');
  const rest = notes.filter((note) => !melodyPicks.has(note));
  const bassPicks = skyline(rest, (note) => note.midi <= ceiling, 'lowest');

  return {
    melody: line(notes.filter((note) => melodyPicks.has(note))),
    bass: line(rest.filter((note) => bassPicks.has(note))),
    accompaniment: rest.filter((note) => !bassPicks.has(note)),
  };
}

/**
 * Cuantas capas tendrian contenido. Una mezcla que en realidad es una linea
 * sola (todo melodia) no gana nada repartiendose.
 */
export function filledLayers(layers: Layers): number {
  return [layers.melody, layers.accompaniment, layers.bass].filter((layer) => layer.length > 0)
    .length;
}

// --------------------------------------------------------------- interiores

/**
 * Elige las notas de una linea extrema.
 *
 * En cada ataque se mira la candidata mas extrema (la mas aguda o la mas
 * grave). Entra en la linea si ninguna nota ya elegida que siga sonando es mas
 * extrema que ella: asi una nota grave que entra mientras la melodia tiene una
 * nota larga no le roba el sitio, y una nota mas aguda si lo hace.
 */
function skyline(
  notes: readonly QuantizedNote[],
  eligible: (note: QuantizedNote) => boolean,
  side: 'highest' | 'lowest',
): Set<QuantizedNote> {
  const byPosition = new Map<string, { position: Duration; notes: QuantizedNote[] }>();
  for (const note of notes) {
    if (!eligible(note)) continue;
    const key = note.position.toString();
    const bucket = byPosition.get(key);
    if (bucket === undefined) byPosition.set(key, { position: note.position, notes: [note] });
    else bucket.notes.push(note);
  }

  const better = (a: number, b: number) => (side === 'highest' ? a > b : a < b);
  const ordered = [...byPosition.values()].sort((a, b) => a.position.compare(b.position));

  const picked = new Set<QuantizedNote>();
  let sounding: QuantizedNote | undefined;
  for (const { position, notes: candidates } of ordered) {
    const extreme = candidates.reduce((best, note) => (better(note.midi, best.midi) ? note : best));
    const stillSounding =
      sounding !== undefined && sounding.position.plus(sounding.duration).greaterThan(position);
    if (stillSounding && sounding !== undefined && better(sounding.midi, extreme.midi)) continue;
    picked.add(extreme);
    sounding = extreme;
  }
  return picked;
}

/** Una nota a la vez: cada nota se recorta donde empieza la siguiente. */
function line(notes: readonly QuantizedNote[]): QuantizedNote[] {
  const ordered = [...notes].sort((a, b) => a.position.compare(b.position));
  return ordered.map((note, index) => {
    const next = ordered[index + 1];
    if (next === undefined) return note;
    const end = note.position.plus(note.duration);
    return end.greaterThan(next.position)
      ? { ...note, duration: next.position.minus(note.position) }
      : note;
  });
}
