import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * El SoundFont libre que hace que el WAV suene a instrumentos de verdad.
 *
 * Sin SoundFont, el sintetizador solo tiene el banco de ejemplo de la
 * libreria: UN sonido para todo. Pedirle a cada persona que busque, elija y
 * configure un archivo de decenas de megas es la diferencia entre que el WAV
 * sirva o no, asi que aqui hay uno elegido, con su licencia verificada y su
 * huella fijada.
 *
 * Por que este:
 * - Licencia MIT (FluidR3 de Frank Wen; version mono de Michael Cowgill), la
 *   misma que el proyecto. Texto en el propio repositorio de origen:
 *   share/sound/FluidR3Mono_License.md en el mismo commit.
 * - General MIDI completo: los 128 programas y bateria.
 * - 23,7 MB en formato sf3 (muestras comprimidas en Vorbis, que el
 *   sintetizador decodifica): un tercio que el FluidR3 original sin comprimir.
 * - Servido desde un commit FIJO de MuseScore en GitHub, no desde una rama:
 *   el archivo no puede cambiar debajo de la huella.
 *
 * NO se versiona en git ni se descarga solo. Igual que el sidecar, traer
 * archivos de internet es una decision de quien usa la herramienta: se pide
 * con `sinfo-mcp soundfont` (o `npm run soundfont`).
 */
export const DEFAULT_SOUNDFONT = Object.freeze({
  file: 'FluidR3Mono_GM.sf3',
  url:
    'https://raw.githubusercontent.com/musescore/MuseScore/' +
    '3224f342d12f4af8ea782e929c49f5ce85f97da6/share/sound/FluidR3Mono_GM.sf3',
  sha256: '2aacd036d7058d40a371846ef2f5dc5f130d648ab3837fe2626591ba49a71254',
  bytes: 23_712_790,
  license: 'MIT',
  licenseUrl:
    'https://github.com/musescore/MuseScore/blob/' +
    '3224f342d12f4af8ea782e929c49f5ce85f97da6/share/sound/FluidR3Mono_License.md',
  credit: 'FluidR3 (c) 2000-2002, 2008 Frank Wen; version mono (c) 2014-2017 Michael Cowgill',
});

/** Carpeta de SoundFonts descargados: SINFO_SOUNDFONT_DIR o ~/.sinfo/soundfonts. */
export function soundfontDirectory(): string {
  const configured = process.env['SINFO_SOUNDFONT_DIR'];
  return configured !== undefined && configured.trim() !== ''
    ? configured
    : join(homedir(), '.sinfo', 'soundfonts');
}

/** Donde queda el SoundFont por defecto una vez descargado. */
export function defaultSoundfontPath(): string {
  return join(soundfontDirectory(), DEFAULT_SOUNDFONT.file);
}

export type SoundfontOrigin = 'explicit' | 'env' | 'downloaded' | 'builtin';

/**
 * Que SoundFont se usa, por orden: el que se pase, SINFO_SOUNDFONT, el
 * descargado con `sinfo-mcp soundfont`, y si no hay ninguno, el banco
 * incorporado de un sonido. `null` exige el incorporado ignorando todo lo
 * demas (lo usan las pruebas para no depender de la maquina).
 */
export function resolveSoundfont(explicit?: string | null): {
  readonly path: string | undefined;
  readonly origin: SoundfontOrigin;
} {
  if (explicit === null) return { path: undefined, origin: 'builtin' };
  if (explicit !== undefined) return { path: explicit, origin: 'explicit' };

  const env = process.env['SINFO_SOUNDFONT'];
  if (env !== undefined && env.trim() !== '') return { path: env, origin: 'env' };

  const downloaded = defaultSoundfontPath();
  if (existsSync(downloaded)) return { path: downloaded, origin: 'downloaded' };

  return { path: undefined, origin: 'builtin' };
}

export interface DownloadOptions {
  readonly url?: string | undefined;
  readonly sha256?: string | undefined;
  readonly bytes?: number | undefined;
  /** Ruta final. Por defecto, `defaultSoundfontPath()`. */
  readonly target?: string | undefined;
  /** Para avisar del progreso; recibe bytes descargados y totales. */
  readonly onProgress?: ((received: number, total: number) => void) | undefined;
}

export interface DownloadResult {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
  /** Ya estaba descargado y la huella coincidia: no se ha bajado nada. */
  readonly reused: boolean;
}

export class SoundfontDownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SoundfontDownloadError';
  }
}

/**
 * Descarga y verifica el SoundFont.
 *
 * Se escribe en un `.part` y solo se renombra al destino cuando el tamano y
 * la SHA-256 coinciden: un corte de red o un archivo cambiado en origen nunca
 * deja en su sitio algo que el sintetizador fuera a cargar.
 */
export async function downloadSoundfont(options: DownloadOptions = {}): Promise<DownloadResult> {
  const url = options.url ?? DEFAULT_SOUNDFONT.url;
  const expected = (options.sha256 ?? DEFAULT_SOUNDFONT.sha256).toLowerCase();
  const size = options.bytes ?? DEFAULT_SOUNDFONT.bytes;
  const target = options.target ?? defaultSoundfontPath();

  if (existsSync(target)) {
    const present = sha256(await readFile(target));
    if (present === expected) return { path: target, bytes: size, sha256: present, reused: true };
  }

  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok || response.body === null) {
    throw new SoundfontDownloadError(`La descarga de ${url} fallo: HTTP ${response.status}.`);
  }

  await mkdir(dirname(target), { recursive: true });
  const partial = `${target}.part`;
  const hash = createHash('sha256');
  const file = await open(partial, 'w');
  let received = 0;
  try {
    for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
      hash.update(chunk);
      await file.write(chunk);
      received += chunk.byteLength;
      options.onProgress?.(received, size);
    }
  } finally {
    await file.close();
  }

  const digest = hash.digest('hex');
  if (received !== size || digest !== expected) {
    await rm(partial, { force: true });
    throw new SoundfontDownloadError(
      `El archivo descargado no es el esperado (${received} bytes, sha256 ${digest}; se ` +
        `esperaban ${size} bytes y sha256 ${expected}). No se ha instalado nada.`,
    );
  }

  await rename(partial, target);
  return { path: target, bytes: received, sha256: digest, reused: false };
}

function sha256(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}
