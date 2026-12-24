import { Duration, invalid } from '@sinfo/core';

/**
 * Que hacer con los huecos entre una nota y la siguiente de la misma parte.
 *
 * El problema que resuelve se midio con audio real el 2026-12-12: en la intro
 * de 20 s de una cancion pop, la partitura tenia MAS silencios (165) que notas
 * (126), casi la mitad de semicorchea o menos. No es que la musica tuviera
 * pausas: es que un transcriptor de audio corta cada nota cuando su sonido
 * decae, mucho antes de que el musico la suelte. Un bajo que toca negras sale
 * como corchea con puntillo y silencio de semicorchea, compas tras compas.
 *
 * Tres politicas, de mas fiel a mas limpia, y cada una contiene a la anterior:
 *
 * - `measured`: lo medido, sin tocar. Lo correcto para un MIDI exacto, donde
 *   un silencio escrito significa algo.
 * - `beat`: cada nota se alarga hasta el final de SU pulso, o hasta el ataque
 *   siguiente si llega antes. Desaparecen los silencios mas cortos que un
 *   pulso que solo eran la cola perdida de la nota; un silencio que ocupa un
 *   pulso entero o mas se conserva —sin bajar de un pulso, aunque empiece a
 *   contratiempo—, porque eso si suele ser una pausa. Es lo
 *   que hace un copista: nadie escribe "semicorchea y silencio de semicorchea"
 *   cuando oye una corchea.
 * - `legato`: ademas, cada nota se alarga hasta el ataque siguiente si el
 *   hueco no pasa de `maxLegatoGap` (dos pulsos por defecto). Por encima, un
 *   silencio es una entrada que espera, y alargar ahi seria inventar.
 *
 * Nunca crea solapes nuevos: el alargamiento se detiene en el primer ataque
 * posterior de la parte, sea de la altura que sea. Y nunca acorta.
 */
export type GapPolicy = 'measured' | 'beat' | 'legato';

export interface GapOptions {
  /** Duracion de un pulso: negra en 4/4, negra con puntillo en 6/8. */
  readonly beat: Duration;
  /** Hueco maximo que cierra `legato`, en pulsos. Dos por defecto. */
  readonly maxLegatoGap?: number | undefined;
}

export const DEFAULT_MAX_LEGATO_GAP = 2;

/**
 * Lo unico que hace falta saber de una nota. Basta con esto (y no con
 * `QuantizedNote`) para que el cuantizador pueda usar este modulo sin que los
 * dos dependan el uno del otro.
 */
export interface GapNote {
  readonly position: Duration;
  readonly duration: Duration;
}

/**
 * Alarga las notas de UNA parte segun la politica.
 *
 * Las posiciones tienen que estar medidas desde el principio de un compas
 * (el compas 1 empieza en cero): "el final del pulso" se calcula contando
 * pulsos desde ahi.
 */
export function fillGaps<T extends GapNote>(
  notes: readonly T[],
  policy: GapPolicy,
  options: GapOptions,
): T[] {
  if (policy === 'measured' || notes.length === 0) return [...notes];
  const { beat } = options;
  if (!beat.greaterThan(Duration.ZERO)) {
    invalid('INVALID_PERFORMANCE', 'El pulso tiene que durar algo', { beat: beat.toString() });
  }
  const maxLegatoGap = beat.times(...ratio(options.maxLegatoGap ?? DEFAULT_MAX_LEGATO_GAP));

  // Ataques distintos, en orden: el limite de cada nota es el primero que
  // llega despues del suyo.
  const onsets = uniqueSorted(notes.map((note) => note.position));

  return notes.map((note) => {
    const end = note.position.plus(note.duration);
    const next = firstAfter(onsets, note.position);

    let target = endOfBeat(end, beat);
    if (policy === 'legato' && next !== undefined && !next.minus(end).greaterThan(maxLegatoGap)) {
      target = next;
    } else if (next !== undefined && !next.minus(end).lessThan(beat)) {
      // Un hueco de un pulso o mas es un silencio que se conserva, tambien
      // cuando empieza a contratiempo: una corchea en la parte y un silencio
      // de negra desde su "y" no puede quedar en negra y silencio de corchea.
      const keep = next.minus(beat);
      if (keep.lessThan(target)) target = keep;
    }
    if (next !== undefined && next.lessThan(target)) target = next;
    return target.greaterThan(end) ? { ...note, duration: target.minus(note.position) } : note;
  });
}

// --------------------------------------------------------------- interiores

/** Primer multiplo del pulso en o despues de `at`. */
function endOfBeat(at: Duration, beat: Duration): Duration {
  // at / beat como fraccion exacta: (at.num * beat.den) / (at.den * beat.num).
  const num = at.num * beat.den;
  const den = at.den * beat.num;
  const beats = Math.ceil(num / den);
  return beat.times(beats);
}

/** Un numero de pulsos (puede ser fraccionario, 1.5) como fraccion exacta. */
function ratio(value: number): [number, number] {
  if (!Number.isFinite(value) || value < 0) {
    invalid('INVALID_PERFORMANCE', 'maxLegatoGap tiene que ser un numero de pulsos >= 0', {
      value,
    });
  }
  const den = 48;
  return [Math.round(value * den), den];
}

function uniqueSorted(positions: readonly Duration[]): Duration[] {
  const sorted = [...positions].sort((a, b) => a.compare(b));
  return sorted.filter((position, index) => index === 0 || !position.equals(sorted[index - 1]!));
}

/** Busqueda binaria del primer ataque estrictamente posterior. */
function firstAfter(sorted: readonly Duration[], at: Duration): Duration | undefined {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]!.greaterThan(at)) hi = mid;
    else lo = mid + 1;
  }
  return sorted[lo];
}
