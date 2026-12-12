import { describe, expect, it } from 'vitest';
import { Duration } from './duration.js';
import { TimeSignature } from './time-signature.js';

describe('TimeSignature: pulso', () => {
  it('en simple el pulso es la unidad del denominador', () => {
    expect(TimeSignature.of(4, 4).beatUnit.equals(Duration.QUARTER)).toBe(true);
    expect(TimeSignature.of(3, 8).beatUnit.equals(Duration.EIGHTH)).toBe(true);
    expect(TimeSignature.of(2, 2).beatUnit.equals(Duration.HALF)).toBe(true);
  });

  it('en compuesto el pulso agrupa tres unidades: negra con puntillo en 6/8', () => {
    // Antes devolvia una corchea con puntillo (3/16).
    expect(TimeSignature.of(6, 8).beatUnit.equals(Duration.QUARTER.dotted())).toBe(true);
    expect(TimeSignature.of(9, 8).beatUnit.equals(Duration.of(3, 8))).toBe(true);
    expect(TimeSignature.of(12, 16).beatUnit.equals(Duration.of(3, 16))).toBe(true);
  });

  it('pulso por compas multiplicado por el pulso da el compas entero', () => {
    for (const text of ['2/4', '3/4', '4/4', '6/8', '9/8', '12/8', '5/8', '7/8']) {
      const signature = TimeSignature.parse(text);
      const filled = signature.beatUnit.times(signature.beatsPerMeasure);
      expect(filled.equals(signature.measureDuration)).toBe(true);
    }
  });
});
