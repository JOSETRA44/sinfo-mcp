import type { RawNote } from '@sinfo/perform';

/**
 * Medicion de la calidad de una transcripcion.
 *
 * Sin esto, "mejorar la precision" es opinion. Con esto es una cifra que sube
 * o baja, y cada ajuste se puede defender o descartar.
 *
 * Los criterios siguen la convencion habitual en transcripcion automatica, la
 * de `mir_eval`, para que los numeros signifiquen lo mismo que los de los
 * articulos: un ataque se da por acertado si cae dentro de 50 ms y la altura
 * coincide. El emparejamiento es uno a uno —una nota de referencia no puede
 * justificar dos detectadas— porque si no, un modelo que dispara de mas
 * saldria beneficiado.
 */

/** Lo minimo que hace falta para comparar. Vale un RawNote o una nota escrita. */
export interface TimedNote {
  readonly onset: number;
  readonly offset: number;
  readonly midi: number;
}

export interface MatchOptions {
  /** Margen del ataque, en segundos. 0,05 es el valor estandar. */
  readonly onsetTolerance?: number | undefined;
  /** Margen de altura, en semitonos. */
  readonly pitchTolerance?: number | undefined;
  /**
   * Exigir tambien que coincida el final.
   *
   * Desactivado por defecto, y no por comodidad: los finales son bastante
   * menos fiables que los ataques —un detector confunde la extincion de una
   * nota con su resonancia— y mezclarlos en la misma cifra esconde si lo que
   * falla es reconocer las notas o medir cuanto duran.
   */
  readonly matchOffsets?: boolean | undefined;
  /** Margen del final: el mayor entre esto y `offsetRatio` de la duracion. */
  readonly offsetTolerance?: number | undefined;
  readonly offsetRatio?: number | undefined;
}

export interface Scores {
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

export interface Evaluation {
  /** Ataque y altura correctos. La cifra principal. */
  readonly notes: Scores;
  /** Solo el ataque, ignorando la altura: separa fallar el ritmo de fallar la nota. */
  readonly onsets: Scores;
  readonly matched: number;
  /** Detectadas que no corresponden a nada: falsos positivos. */
  readonly spurious: number;
  /** De referencia que nadie detecto: falsos negativos. */
  readonly missed: number;
  /** Error medio del ataque en las acertadas, en segundos. */
  readonly meanOnsetError: number;
  /** Error medio de altura en las acertadas, en semitonos. */
  readonly meanPitchError: number;
}

const DEFAULTS = {
  onsetTolerance: 0.05,
  pitchTolerance: 0.5,
  offsetTolerance: 0.05,
  offsetRatio: 0.2,
} as const;

export function evaluateNotes(
  reference: readonly TimedNote[],
  estimate: readonly TimedNote[],
  options: MatchOptions = {},
): Evaluation {
  const onsetTolerance = options.onsetTolerance ?? DEFAULTS.onsetTolerance;
  const pitchTolerance = options.pitchTolerance ?? DEFAULTS.pitchTolerance;

  const withPitch = match(reference, estimate, {
    onsetTolerance,
    pitchTolerance,
    matchOffsets: options.matchOffsets ?? false,
    offsetTolerance: options.offsetTolerance ?? DEFAULTS.offsetTolerance,
    offsetRatio: options.offsetRatio ?? DEFAULTS.offsetRatio,
  });

  // Sin restriccion de altura: distingue "no oyo la nota" de "la oyo mal".
  const onsetsOnly = match(reference, estimate, {
    onsetTolerance,
    pitchTolerance: Number.POSITIVE_INFINITY,
    matchOffsets: false,
    offsetTolerance: 0,
    offsetRatio: 0,
  });

  let onsetError = 0;
  let pitchError = 0;
  for (const pair of withPitch) {
    const a = reference[pair.reference];
    const b = estimate[pair.estimate];
    if (a === undefined || b === undefined) continue;
    onsetError += Math.abs(a.onset - b.onset);
    pitchError += Math.abs(a.midi - b.midi);
  }

  return {
    notes: scores(withPitch.length, reference.length, estimate.length),
    onsets: scores(onsetsOnly.length, reference.length, estimate.length),
    matched: withPitch.length,
    spurious: estimate.length - withPitch.length,
    missed: reference.length - withPitch.length,
    meanOnsetError: withPitch.length === 0 ? 0 : onsetError / withPitch.length,
    meanPitchError: withPitch.length === 0 ? 0 : pitchError / withPitch.length,
  };
}

/** Convierte una interpretacion en la lista plana que compara `evaluateNotes`. */
export function notesOf(tracks: readonly { notes: readonly RawNote[] }[]): TimedNote[] {
  return tracks
    .flatMap((track) => track.notes)
    .map((note) => ({ onset: note.onset, offset: note.offset, midi: Math.round(note.midi) }))
    .sort((a, b) => a.onset - b.onset || a.midi - b.midi);
}

// --------------------------------------------------------------- interiores

interface Pair {
  readonly reference: number;
  readonly estimate: number;
}

/**
 * Emparejamiento uno a uno, voraz por cercania del ataque.
 *
 * Lo riguroso seria un emparejamiento bipartito optimo, como hace `mir_eval`.
 * Se usa el voraz porque con notas ordenadas en el tiempo y un margen de 50 ms
 * la diferencia es despreciable —dos candidatos rara vez compiten por la misma
 * referencia—, y a cambio esto se lee de una sentada.
 */
function match(
  reference: readonly TimedNote[],
  estimate: readonly TimedNote[],
  criteria: {
    onsetTolerance: number;
    pitchTolerance: number;
    matchOffsets: boolean;
    offsetTolerance: number;
    offsetRatio: number;
  },
): Pair[] {
  const taken = new Set<number>();
  const pairs: Pair[] = [];

  const order = reference
    .map((note, index) => ({ note, index }))
    .sort((a, b) => a.note.onset - b.note.onset);

  for (const { note, index } of order) {
    let best = -1;
    let bestDistance = Number.POSITIVE_INFINITY;

    for (let j = 0; j < estimate.length; j += 1) {
      if (taken.has(j)) continue;
      const candidate = estimate[j];
      if (candidate === undefined) continue;

      const onsetDistance = Math.abs(candidate.onset - note.onset);
      if (onsetDistance > criteria.onsetTolerance) continue;
      if (Math.abs(candidate.midi - note.midi) > criteria.pitchTolerance) continue;

      if (criteria.matchOffsets) {
        const allowed = Math.max(
          criteria.offsetTolerance,
          criteria.offsetRatio * (note.offset - note.onset),
        );
        if (Math.abs(candidate.offset - note.offset) > allowed) continue;
      }

      if (onsetDistance < bestDistance) {
        bestDistance = onsetDistance;
        best = j;
      }
    }

    if (best !== -1) {
      taken.add(best);
      pairs.push({ reference: index, estimate: best });
    }
  }

  return pairs;
}

function scores(matched: number, referenceCount: number, estimateCount: number): Scores {
  const precision = estimateCount === 0 ? 0 : matched / estimateCount;
  const recall = referenceCount === 0 ? 0 : matched / referenceCount;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { precision, recall, f1 };
}
