import { describe, expect, it } from 'vitest';
import { CASES, POLICIES, runBench, truthOf } from './gap-bench.mjs';

/**
 * Banco sellado del 2026-12-24 (docs/experimentos/2026-12-24-gappolicy-sin-sidecar.md)
 * como regresion: audio sintetico con verdad conocida, cadena de
 * `import_audio` sin sidecar. Si un cambio en el detector, la segmentacion, la
 * cuantizacion o las politicas de huecos empeora lo medido, falla aqui.
 */
describe('banco de huecos sin sidecar', () => {
  let results;
  const bench = async () => (results ??= await runBench());

  it('altura y ataques exactos en todos los casos y politicas', async () => {
    for (const row of await bench()) {
      const label = `${row.case} ${row.policy}`;
      expect(row.notes, label).toBe(truthOf(CASES.find((c) => c.id === row.case)).notes.length);
      expect(row.pitchAccuracy, label).toBe(1);
      expect(row.onset.f1, label).toBe(1);
    }
  }, 120_000);

  it('beat conserva enteros los silencios reales de un pulso o mas', async () => {
    for (const row of (await bench()).filter((r) => r.policy === 'beat')) {
      for (const rest of row.realRests.filter((r) => r.end - r.onset >= 1)) {
        expect(rest.kept, `${row.case} silencio ${rest.onset}-${rest.end}`).toBe(1);
      }
    }
  }, 120_000);

  it('beat no introduce silencios falsos y measured si (el bajo que decae)', async () => {
    const rows = await bench();
    const falseRests = (policy) =>
      rows.filter((r) => r.policy === policy).reduce((sum, r) => sum + r.falseRests, 0);
    expect(falseRests('beat')).toBe(0);
    expect(falseRests('measured')).toBeGreaterThan(0);
  }, 120_000);

  it('cubre las tres politicas', async () => {
    expect(new Set((await bench()).map((r) => r.policy))).toEqual(new Set(POLICIES));
  }, 120_000);
});
