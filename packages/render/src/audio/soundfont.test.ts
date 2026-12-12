import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Duration, INSTRUMENTS, parseVoice, Score, Tempo } from '@sinfo/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_SOUNDFONT,
  SoundfontDownloadError,
  defaultSoundfontPath,
  downloadSoundfont,
  resolveSoundfont,
} from './soundfont.js';
import { WavRenderer } from './wav-renderer.js';

/**
 * SoundFont: de donde sale, como se descarga y que el render lo encuentre.
 *
 * La descarga se prueba contra un servidor HTTP local con un archivo pequeno:
 * lo que importa es la verificacion (tamano y SHA-256, escritura atomica), no
 * bajar 23 MB en cada ejecucion. El archivo real se descargo y verifico a mano
 * el 2026-12-12; con SINFO_REAL_SOUNDFONT apuntando a el, la ultima prueba lo
 * carga y sintetiza con varios instrumentos.
 */

const PAYLOAD = new TextEncoder().encode('RIFF....sfbk: un SoundFont de mentira');
const PAYLOAD_SHA = createHash('sha256').update(PAYLOAD).digest('hex');

let server: Server;
let base: string;
let requests = 0;
let dir: string;
const saved = {
  SINFO_SOUNDFONT: process.env['SINFO_SOUNDFONT'],
  SINFO_SOUNDFONT_DIR: process.env['SINFO_SOUNDFONT_DIR'],
};

beforeAll(async () => {
  server = createServer((request, response) => {
    requests += 1;
    if (request.url === '/sf3') {
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.end(PAYLOAD);
    } else {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sinfo-sf-'));
});

afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('DEFAULT_SOUNDFONT', () => {
  it('apunta a un commit fijo, con huella, licencia libre y credito', () => {
    // Una rama ("master") podria cambiar el archivo debajo de la huella.
    expect(DEFAULT_SOUNDFONT.url).toMatch(/\/[0-9a-f]{40}\//);
    expect(DEFAULT_SOUNDFONT.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(DEFAULT_SOUNDFONT.license).toBe('MIT');
    expect(DEFAULT_SOUNDFONT.licenseUrl).toContain('3224f342d12f4af8ea782e929c49f5ce85f97da6');
    expect(DEFAULT_SOUNDFONT.credit).toContain('Frank Wen');
  });
});

describe('resolveSoundfont', () => {
  it('orden: explicito, SINFO_SOUNDFONT, descargado, incorporado', async () => {
    const sfDir = join(dir, 'resolve');
    process.env['SINFO_SOUNDFONT_DIR'] = sfDir;
    delete process.env['SINFO_SOUNDFONT'];

    expect(resolveSoundfont()).toEqual({ path: undefined, origin: 'builtin' });

    await downloadSoundfont({ url: `${base}/sf3`, sha256: PAYLOAD_SHA, bytes: PAYLOAD.length });
    expect(resolveSoundfont()).toEqual({ path: defaultSoundfontPath(), origin: 'downloaded' });

    process.env['SINFO_SOUNDFONT'] = '/ruta/de/la/persona.sf2';
    expect(resolveSoundfont()).toEqual({ path: '/ruta/de/la/persona.sf2', origin: 'env' });
    expect(resolveSoundfont('/otra.sf2')).toEqual({ path: '/otra.sf2', origin: 'explicit' });
    // null: el incorporado pase lo que pase, para pruebas reproducibles.
    expect(resolveSoundfont(null)).toEqual({ path: undefined, origin: 'builtin' });
  });
});

describe('downloadSoundfont', () => {
  it('descarga, verifica la huella y deja el archivo en su sitio', async () => {
    const target = join(dir, 'ok', 'banco.sf3');
    const result = await downloadSoundfont({
      url: `${base}/sf3`,
      sha256: PAYLOAD_SHA,
      bytes: PAYLOAD.length,
      target,
    });
    expect(result).toMatchObject({ path: target, reused: false, sha256: PAYLOAD_SHA });
    expect(new Uint8Array(await readFile(target))).toEqual(PAYLOAD);
    expect(existsSync(`${target}.part`)).toBe(false);
  });

  it('si ya esta y la huella coincide, no vuelve a bajarlo', async () => {
    const target = join(dir, 'reuse', 'banco.sf3');
    const options = { url: `${base}/sf3`, sha256: PAYLOAD_SHA, bytes: PAYLOAD.length, target };
    await downloadSoundfont(options);
    const before = requests;
    const again = await downloadSoundfont(options);
    expect(again.reused).toBe(true);
    expect(requests).toBe(before);
  });

  it('con otra huella no instala nada y lo explica', async () => {
    const target = join(dir, 'bad', 'banco.sf3');
    await expect(
      downloadSoundfont({ url: `${base}/sf3`, sha256: 'a'.repeat(64), bytes: PAYLOAD.length, target }),
    ).rejects.toBeInstanceOf(SoundfontDownloadError);
    expect(existsSync(target)).toBe(false);
    expect(existsSync(`${target}.part`)).toBe(false);
  });

  it('un error HTTP se informa con su codigo', async () => {
    await expect(
      downloadSoundfont({ url: `${base}/no-existe`, target: join(dir, 'http', 'x.sf3') }),
    ).rejects.toThrow(/HTTP 404/);
  });
});

function trio(): Score {
  const score = new Score('t', { title: 'Trio' });
  score.first.timeline.setTempo(Duration.ZERO, Tempo.of(120));
  score.first.addPart('fl', INSTRUMENTS['flute']!).mainVoice.append(...parseVoice('mf g5/h a5/h').events);
  score.first.addPart('vn', INSTRUMENTS['violin']!).mainVoice.append(...parseVoice('mf e4/h f4/h').events);
  score.first.addPart('bj', INSTRUMENTS['bass_guitar']!).mainVoice.append(...parseVoice('mf c3/h f3/h').events);
  return score;
}

describe('WavRenderer y el SoundFont descargado', { timeout: 30_000 }, () => {
  it('sin nada configurado, usa el descargado con `sinfo-mcp soundfont`', async () => {
    // El banco de ejemplo de la libreria hace de "descargado": es un SoundFont
    // valido y pequeno, y lo que se prueba es que se encuentra solo.
    const { BasicSoundBank } = await import('spessasynth_core');
    const sfDir = join(dir, 'render');
    process.env['SINFO_SOUNDFONT_DIR'] = sfDir;
    delete process.env['SINFO_SOUNDFONT'];
    await downloadSoundfont({
      url: `${base}/sf3`,
      sha256: PAYLOAD_SHA,
      bytes: PAYLOAD.length,
    });
    await writeFile(defaultSoundfontPath(), new Uint8Array(BasicSoundBank.getSampleSoundBankFile()));

    const artifact = await new WavRenderer().render(trio());
    expect(artifact.meta?.['soundfont']).toBe(defaultSoundfontPath());
  });

  it('el banco incorporado dice como conseguir uno de verdad', async () => {
    const artifact = await new WavRenderer(null).render(trio());
    expect(String(artifact.meta?.['soundfont'])).toContain('sinfo-mcp soundfont');
  });

  const real = process.env['SINFO_REAL_SOUNDFONT'];
  it.skipIf(real === undefined)('con el SoundFont real suena con instrumentos distintos', async () => {
    const artifact = await new WavRenderer(real).render(trio());
    // General MIDI completo: cientos de presets, frente a 1 del incorporado.
    expect(Number(artifact.meta?.['presets'])).toBeGreaterThan(100);
    expect(Number(artifact.meta?.['peak'])).toBeGreaterThan(0.01);
  });
});
