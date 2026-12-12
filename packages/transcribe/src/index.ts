/**
 * @sinfo/transcribe — la mitad simbolica.
 *
 * Convierte una interpretacion (`@sinfo/perform`) en notacion exacta. Sin
 * modelos, sin red, sin aleatoriedad: los mismos datos dan siempre el mismo
 * resultado y todo se puede probar con tests.
 *
 * Es aqui donde se gana o se pierde la partida. Que un modelo acierte las
 * notas no sirve de nada si luego se escriben como fusas ligadas a tresillos.
 */

export type { QuantizeOptions, QuantizeResult, QuantizedNote } from './quantize.js';
export { DEFAULT_SUBDIVISIONS, quantize } from './quantize.js';

export type { GapNote, GapOptions, GapPolicy } from './gaps.js';
export { DEFAULT_MAX_LEGATO_GAP, fillGaps } from './gaps.js';

export type { KeyEstimate, WeightedPitch } from './key-estimate.js';
export { estimateKey, pitchClassProfile } from './key-estimate.js';

export type { MelodicDirection } from './spell.js';
export { spellPitch, spellSequence, tonalCenter } from './spell.js';

export type { Evaluation, MatchOptions, Scores, TimedNote } from './evaluate.js';
export { evaluateNotes, notesOf } from './evaluate.js';

export type { RefineOptions, RefineReport, RefineResult } from './refine.js';
export { refineNotes } from './refine.js';

export type { NoteGroup, SeparateOptions } from './voices.js';
export { separateVoices } from './voices.js';

export type { LayerOptions, Layers } from './layers.js';
export { DEFAULT_BASS_CEILING, filledLayers, splitLayers } from './layers.js';

export type { ToScoreOptions, ToScoreResult, TrackReport } from './to-score.js';
export { performanceToScore } from './to-score.js';
