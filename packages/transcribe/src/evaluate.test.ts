import { describe, expect, it } from 'vitest';
import { type TimedNote, evaluateNotes } from './evaluate.js';

const note = (onset: number, midi: number, length = 0.4): TimedNote => ({
  onset,
  offset: onset + length,
  midi,
});

const REFERENCE: TimedNote[] = [note(0, 60), note(0.5, 62), note(1, 64), note(1.5, 65)];

describe('evaluateNotes', () => {
  it('da 1 cuando la transcripcion es exacta', () => {
    const result = evaluateNotes(REFERENCE, REFERENCE);
    expect(result.notes.f1).toBe(1);
    expect(result.spurious).toBe(0);
    expect(result.missed).toBe(0);
  });

  it('tolera un desvio de ataque dentro del margen', () => {
    const shifted = REFERENCE.map((item) => ({ ...item, onset: item.onset + 0.03 }));
    expect(evaluateNotes(REFERENCE, shifted).notes.f1).toBe(1);
  });

  it('no acepta un desvio mayor que el margen', () => {
    const shifted = REFERENCE.map((item) => ({ ...item, onset: item.onset + 0.09 }));
    expect(evaluateNotes(REFERENCE, shifted).notes.f1).toBe(0);
  });

  it('penaliza las notas de mas', () => {
    const noisy = [...REFERENCE, note(0.25, 70), note(0.75, 71)];
    const result = evaluateNotes(REFERENCE, noisy);
    // Las cifras van agrupadas en `notes` y `onsets`; no hay una suelta.
    expect('recall' in result).toBe(false);
    expect(result.notes.recall).toBe(1);
    expect(result.notes.precision).toBeCloseTo(4 / 6, 10);
    expect(result.spurious).toBe(2);
  });

  it('penaliza las notas que faltan', () => {
    const result = evaluateNotes(REFERENCE, REFERENCE.slice(0, 2));
    expect(result.notes.precision).toBe(1);
    expect(result.notes.recall).toBe(0.5);
    expect(result.missed).toBe(2);
  });

  it('separa fallar el ritmo de fallar la altura', () => {
    // Los ataques estan todos bien; las alturas, una octava arriba. La cifra
    // de ataques lo dice; la de notas, no. Juntas indican que arreglar.
    const octaveUp = REFERENCE.map((item) => ({ ...item, midi: item.midi + 12 }));
    const result = evaluateNotes(REFERENCE, octaveUp);
    expect(result.onsets.f1).toBe(1);
    expect(result.notes.f1).toBe(0);
  });

  it('empareja uno a uno: dos detectadas no valen por una', () => {
    // Sin esta regla, un modelo que dispara de mas saldria beneficiado.
    const duplicated = [note(0, 60), note(0.01, 60), note(0.02, 60)];
    const result = evaluateNotes([note(0, 60)], duplicated);
    expect(result.matched).toBe(1);
    expect(result.spurious).toBe(2);
  });

  it('informa del error medio de ataque', () => {
    const shifted = REFERENCE.map((item) => ({ ...item, onset: item.onset + 0.02 }));
    expect(evaluateNotes(REFERENCE, shifted).meanOnsetError).toBeCloseTo(0.02, 6);
  });

  it('puede exigir tambien el final', () => {
    const shortened = REFERENCE.map((item) => ({ ...item, offset: item.onset + 0.1 }));
    expect(evaluateNotes(REFERENCE, shortened).notes.f1).toBe(1);
    expect(evaluateNotes(REFERENCE, shortened, { matchOffsets: true }).notes.f1).toBe(0);
  });

  it('no falla con entradas vacias', () => {
    expect(evaluateNotes([], []).notes.f1).toBe(0);
    expect(evaluateNotes(REFERENCE, []).missed).toBe(4);
  });
});
