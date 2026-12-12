import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SidecarClient, SidecarError } from './client.js';
import { SIDECAR_SOURCE } from './install.js';

/**
 * Pruebas contra el sidecar de Python DE VERDAD, no contra un simulacro.
 *
 * Un doble de prueba aqui no valdria de nada: lo que puede salir mal es
 * justamente el paso de la frontera —como se lanza el proceso en Windows, que
 * pasa con la salida cuando el codigo de retorno no es cero, si el JSON llega
 * entero—, y todo eso lo simula un doble a su gusto.
 *
 * El paquete base no tiene dependencias, asi que `describe` funciona sin
 * instalar nada. Si algun dia no hubiera Python, estas pruebas se saltan solas
 * en vez de dar un fallo enganoso.
 */

const SIDECAR_SRC = join(process.cwd(), 'sidecar', 'src');

// `python3` es el nombre estandar en Linux y macOS (PEP 394); con `python` a
// secas estas pruebas se saltaban en silencio en las maquinas que no lo tienen.
const PYTHON = process.env['PYTHON'] ?? (process.platform === 'win32' ? 'python' : 'python3');

const local = (): SidecarClient =>
  new SidecarClient({
    command: PYTHON,
    prefixArgs: ['-m', 'sinfo_mir.cli'],
    env: { PYTHONPATH: SIDECAR_SRC },
  });

const hasPython = await local()
  .describe()
  .then((info) => info !== null)
  .catch(() => false);

describe.skipIf(!hasPython)('SidecarClient contra el sidecar real', () => {
  it('describe informa de version y capacidades', async () => {
    const info = await local().describe();
    expect(info?.name).toBe('sinfo-mir');
    // Se comprueba que estan las esperadas, no que sean EXACTAMENTE esas: el
    // sidecar puede ganar etapas nuevas y esta prueba no deberia romperse por
    // ello, solo si desaparece alguna de las que el servidor da por hechas.
    const names = info?.capabilities.map((entry) => entry.name) ?? [];
    expect(names).toEqual(expect.arrayContaining(['decode', 'beats', 'separate', 'notes']));
  });

  it('cada capacidad que falta trae la orden para instalarla', async () => {
    // Es lo que convierte "no puedo" en algo accionable para el usuario.
    const info = await local().describe();
    for (const capability of info?.capabilities ?? []) {
      if (!capability.available) {
        // `uv pip install` si falta un paquete; `uv tool install --python ...`
        // si el problema es el interprete (notes en Python 3.12+), porque ahi
        // instalar el paquete en el mismo entorno no arregla nada.
        expect(capability.install).toMatch(/uv pip install|uv tool install --force --python 3\.11/);
        // Desde este repositorio, nunca por el nombre suelto en PyPI.
        expect(capability.install).toContain(`@ ${SIDECAR_SOURCE}`);
        expect(capability.reason).toBeTruthy();
      }
    }
  });

  it('una etapa sin dependencias falla con codigo estable, no con un batacazo', async () => {
    const stages = await local().availableStages();
    if (stages.includes('beats')) return;

    // El sidecar sale con codigo 2 PERO escribe su JSON en stdout. Que el
    // cliente lo lea de ahi es justo lo que separa un error util de un
    // "exit 2" sin explicacion.
    await expect(local().invoke(['beats', '--input', 'nada.wav'])).rejects.toMatchObject({
      code: 'CAPABILITY_MISSING',
    });
  });

  it('un archivo que no existe se distingue de una capacidad que falta', async () => {
    const stages = await local().availableStages();
    if (!stages.includes('beats')) return;
    await expect(local().invoke(['beats', '--input', 'nada.wav'])).rejects.toMatchObject({
      code: 'INPUT_NOT_FOUND',
    });
  });
});

describe('SidecarClient cuando no hay sidecar', () => {
  const absent = () => new SidecarClient({ command: 'sinfo-mir-que-no-existe-jamas' });

  it('describe devuelve null en vez de lanzar', async () => {
    // No tenerlo instalado es un estado NORMAL: quien solo compone o importa
    // MIDI no necesita Python para nada.
    expect(await absent().describe()).toBeNull();
  });

  it('no declara ninguna capacidad', async () => {
    expect(await absent().availableStages()).toEqual([]);
  });

  it('al invocarlo explica como instalarlo', async () => {
    await expect(absent().invoke(['beats', '--input', 'x.wav'])).rejects.toThrow(
      /uv tool install/,
    );
  });

  it('el error lleva codigo estable', async () => {
    await expect(absent().invoke(['describe'])).rejects.toBeInstanceOf(SidecarError);
    await expect(absent().invoke(['describe'])).rejects.toMatchObject({
      code: 'SIDECAR_MISSING',
    });
  });
});

describe('origen de instalacion del sidecar', () => {
  it('el lado Python recomienda instalar desde el mismo sitio que el lado TypeScript', () => {
    const python = readFileSync(
      fileURLToPath(new URL('../../../../sidecar/src/sinfo_mir/capabilities.py', import.meta.url)),
      'utf8',
    );
    expect(python).toContain(`SOURCE = "${SIDECAR_SOURCE}"`);
  });
});
