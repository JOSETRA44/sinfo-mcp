import { Duration, INSTRUMENTS, parseVoice, Score, Tempo } from '@sinfo/core';
import { describe, expect, it } from 'vitest';
import { VerovioRenderer } from '../engraving/verovio-renderer.js';
import { WavRenderer } from './wav-renderer.js';

/**
 * El banco incorporado de la libreria tiene UN solo sonido, en el programa 0.
 * Se usa el piano en los tests para que la sintesis produzca audio audible sin
 * depender de un SoundFont de 140 MB instalado en la maquina.
 */
function pianoScore(notation = 'mf c4/q e4/q g4/q c5/q', bpm = 120): Score {
  const score = new Score('t', { title: 'Prueba', composer: 'sinfo' });
  score.first.timeline.setTempo(Duration.ZERO, Tempo.of(bpm));
  score.first.addPart('pno', INSTRUMENTS['piano']!).mainVoice.append(
    ...parseVoice(notation).events,
  );
  return score;
}

/**
 * Cruces por cero ascendentes por segundo en el canal izquierdo, medidos en
 * una ventana estable a mitad de la nota. No es un detector de tono, pero es
 * proporcional a la frecuencia: basta para ver si una nota suena una octava
 * mas grave que otra.
 */
function crossingsPerSecond(wav: Uint8Array, sampleRate: number): number {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const HEADER = 44;
  const FRAME = 4; // estereo, 16 bits
  const start = Math.floor(sampleRate * 0.5);
  const length = sampleRate;
  let crossings = 0;
  let previous = 0;
  for (let i = start; i < start + length; i++) {
    const sample = view.getInt16(HEADER + i * FRAME, true);
    if (previous < 0 && sample >= 0) crossings++;
    previous = sample;
  }
  return crossings;
}

// Sintetizar audio es trabajo de CPU proporcional a su duracion: el pasaje de
// 17,5 s de 'la duracion depende del tempo' tarda unos 2 s aislado en una
// maquina de 1,5 nucleos y pasaba de los 5 s por defecto cuando el resto de
// archivos de test corria en paralelo. El tope es para colgarse, no para medir
// rendimiento.
describe('WavRenderer', { timeout: 30_000 }, () => {
  // `null` exige el banco incorporado ignorando SINFO_SOUNDFONT. Sin eso,
  // estas pruebas medirian una cosa u otra segun tenga o no un SoundFont
  // instalado quien las ejecute.
  const renderer = new WavRenderer(null);

  it('declara que solo cubre WAV', () => {
    expect(renderer.formats).toEqual(['wav']);
  });

  it('produce un WAV con cabecera valida', async () => {
    const artifact = await renderer.render(pianoScore());
    const header = new TextDecoder().decode(artifact.data.subarray(0, 12));

    expect(artifact.format).toBe('wav');
    expect(artifact.mimeType).toBe('audio/wav');
    expect(header.startsWith('RIFF')).toBe(true);
    expect(header.endsWith('WAVE')).toBe(true);
  });

  // Lo que separa "genero un archivo" de "genero musica".
  it('el audio suena: no sale en silencio', async () => {
    const artifact = await renderer.render(pianoScore());
    expect(artifact.meta?.['peak'] as number).toBeGreaterThan(0.001);
    expect(artifact.meta?.['warning']).toBeUndefined();
  });

  it('un instrumento sin preset propio cae al que hay en vez de callar', async () => {
    // El trombon pide el programa 57 y el banco incorporado solo trae el 0.
    const score = new Score('t', { title: 'Sustituido' });
    score.first.addPart('tbn', INSTRUMENTS['trombone']!).mainVoice.append(
      ...parseVoice('c3/w').events,
    );

    const artifact = await renderer.render(score);
    expect(artifact.meta?.['peak'] as number).toBeGreaterThan(0);
  });

  it('avisa cuando el resultado sale mudo', async () => {
    // Una partitura sin notas no puede sonar: es el caso donde el aviso ayuda.
    const score = new Score('t', { title: 'Mudo' });
    score.first.addPart('pno', INSTRUMENTS['piano']!).mainVoice.append(
      ...parseVoice('r/w r/w').events,
    );

    const artifact = await renderer.render(score);
    expect(artifact.meta?.['peak']).toBe(0);
    expect(String(artifact.meta?.['warning'])).toContain('SINFO_SOUNDFONT');
  });

  it('cuenta las notas que ha sintetizado', async () => {
    const artifact = await renderer.render(pianoScore('c4/q e4/q g4/q c5/q'));
    expect(artifact.meta?.['notes']).toBe(4);
  });

  it('los silencios no generan notas', async () => {
    const artifact = await renderer.render(pianoScore('c4/q r/q r/q c5/q'));
    expect(artifact.meta?.['notes']).toBe(2);
  });

  it('los acordes suenan todas sus notas', async () => {
    const artifact = await renderer.render(pianoScore('[c4,e4,g4]/w'));
    expect(artifact.meta?.['notes']).toBe(3);
  });

  /**
   * Si el tempo no se respetara, el mismo pasaje duraria lo mismo a cualquier
   * velocidad y toda la obra iria corrida a partir del primer cambio.
   */
  it('la duracion depende del tempo', async () => {
    const lento = await renderer.render(pianoScore('c4/w c4/w c4/w c4/w', 60));
    const rapido = await renderer.render(pianoScore('c4/w c4/w c4/w c4/w', 180));

    expect(lento.meta?.['seconds'] as number).toBeGreaterThan(
      (rapido.meta?.['seconds'] as number) * 2,
    );
  });

  it('respeta un cambio de tempo a mitad de obra', async () => {
    const score = pianoScore('c4/w c4/w c4/w c4/w', 120);
    score.first.timeline.setTempo(Duration.of(2, 1), Tempo.of(40));

    const artifact = await renderer.render(score);
    // Dos redondas a negra=120 son 4 s; las dos siguientes a negra=40 son 12 s.
    // Sin respetar el cambio, las cuatro medirian 8 s en total.
    const seconds = artifact.meta?.['seconds'] as number;
    expect(seconds).toBeGreaterThan(16);
    expect(seconds).toBeLessThan(19);
  });

  it('la frecuencia de muestreo es configurable', async () => {
    const artifact = await renderer.render(pianoScore(), { sampleRate: 22050 });
    expect(artifact.meta?.['sampleRate']).toBe(22050);
    expect(artifact.data.length).toBeLessThan(600_000);
  });

  /**
   * Regresion: el sintetizador se cacheaba con la frecuencia de la PRIMERA
   * exportacion. Exportar despues a otra frecuencia escribia un WAV que se
   * declaraba a 22050 Hz con muestras generadas a 44100: sonaba una octava mas
   * grave y al doble de lento.
   */
  it('cambiar de frecuencia de muestreo entre exportaciones no cambia la altura', async () => {
    const shared = new WavRenderer(null);
    await shared.render(pianoScore('a4/w', 60), { sampleRate: 44100 });
    const reused = await shared.render(pianoScore('a4/w', 60), { sampleRate: 22050 });
    const fresh = await new WavRenderer(null).render(pianoScore('a4/w', 60), {
      sampleRate: 22050,
    });

    const ratio =
      crossingsPerSecond(reused.data, 22050) / crossingsPerSecond(fresh.data, 22050);
    expect(ratio).toBeGreaterThan(0.9);
    expect(ratio).toBeLessThan(1.1);
  });

  it('informa de que SoundFont uso', async () => {
    const artifact = await renderer.render(pianoScore());
    expect(String(artifact.meta?.['soundfont'])).toContain('incorporado');
    expect(artifact.meta?.['presets']).toBe(1);
  });

  it('el nombre del archivo sale del titulo', async () => {
    const score = pianoScore();
    const artifact = await renderer.render(score);
    expect(artifact.filename).toBe('prueba.wav');
  });
});

describe('VerovioRenderer', () => {
  const renderer = new VerovioRenderer();

  it('declara que cubre SVG y MusicXML', () => {
    expect(renderer.formats).toEqual(['svg', 'musicxml']);
  });

  it('graba la partitura a SVG', async () => {
    const artifact = await renderer.render(pianoScore());
    const svg = new TextDecoder().decode(artifact.data);

    expect(artifact.format).toBe('svg');
    expect(artifact.mimeType).toBe('image/svg+xml');
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg.trimEnd().endsWith('</svg>')).toBe(true);
  });

  it('el SVG contiene notacion de verdad, no un lienzo vacio', async () => {
    const svg = new TextDecoder().decode((await renderer.render(pianoScore())).data);
    // Verovio marca cada elemento con su clase MEI.
    expect(svg).toContain('class="note"');
    expect(svg).toContain('class="staff"');
    expect(svg).toContain('class="measure"');
    expect(svg.length).toBeGreaterThan(10_000);
  });

  it('sigue pudiendo entregar el MusicXML de origen', async () => {
    const artifact = await renderer.render(pianoScore(), { format: 'musicxml' });
    expect(artifact.format).toBe('musicxml');
    expect(new TextDecoder().decode(artifact.data)).toContain('<score-partwise');
  });

  it('una partitura larga se apila en un solo SVG', async () => {
    const long = pianoScore(Array.from({ length: 40 }, () => 'c4/q e4/q g4/q c5/q').join(' '));
    const artifact = await renderer.render(long);
    const svg = new TextDecoder().decode(artifact.data);

    expect(artifact.meta?.['pages'] as number).toBeGreaterThanOrEqual(1);
    // Un unico elemento raiz, aunque haya varias paginas dentro.
    expect(svg.match(/^<svg/gm)).toHaveLength(1);
  });

  it('varias partes se graban juntas', async () => {
    const score = pianoScore();
    score.first.addPart('vc', INSTRUMENTS['cello']!).mainVoice.append(
      ...parseVoice('c3/w').events,
    );

    const artifact = await renderer.render(score);
    expect(artifact.meta?.['parts']).toBe(2);
  });
});
