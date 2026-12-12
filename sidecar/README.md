# sinfo-mir

Sidecar de análisis musical para [sinfo-mcp](../). Aporta lo que no se puede hacer sin modelos entrenados: **transcripción polifónica**, **seguimiento de pulso** y **separación en pistas**.

Es **opcional**. Sin él, el servidor sigue importando MIDI y transcribiendo audio monofónico —una voz, un saxo, una flauta— con su propio detector en TypeScript. Lo que el sidecar añade es la polifonía y el tempo automático.

## Por qué un proceso aparte

Los modelos de audio son Python y pesan gigabytes. Meterlos dentro del servidor MCP habría convertido una herramienta que se instala con `npx` en una que necesita un entorno de Python funcionando. La frontera es estrecha a propósito: argumentos de línea de órdenes hacia allá, una línea de JSON hacia acá.

Un proceso por etapa, sin estado. Un modelo que se cae no arrastra al servidor, no quedan procesos zombis, y cada etapa se puede lanzar a mano desde una terminal para ver qué devuelve.

## Instalación

Todavía no está publicado en PyPI: se instala desde este repositorio. No instales un paquete `sinfo-mir` que aparezca en PyPI; no es este.

### Qué versión de Python

**Usa Python 3.11.** La transcripción polifónica (`notes`) depende de basic-pitch, que exige TensorFlow anterior a 2.15.1, y esas versiones de TensorFlow solo existen para Python 3.9, 3.10 y 3.11. Con Python 3.12 o posterior, instalar `notes` (o `all`, que la incluye) **falla al resolver las dependencias**, con un mensaje de uv que nombra `tensorflow` y `cp312`. Es a propósito: mejor que falle al instalar que al usarlo.

`uv` descarga Python 3.11 por ti si no lo tienes: basta con pedírselo con `--python 3.11`. Las demás etapas (`decode`, `beats`, `separate`, `fetch`) funcionan también en versiones más nuevas.

### Para transcribir canciones (lo recomendado)

```bash
SRC='git+https://github.com/JOSETRA44/sinfo-mcp#subdirectory=sidecar'
uv tool install --python 3.11 --torch-backend cpu "sinfo-mir[notes,beats] @ $SRC"
```

- `notes` transcribe varias notas a la vez (Basic Pitch) e incluye `decode` para leer mp3, flac, m4a…
- `beats` mide el pulso y el tempo (Beat This!). Sin ella, el servidor supone 120 negras por minuto y la partitura sale con el ritmo descuadrado, salvo que pases el tempo a mano.
- `--torch-backend cpu` hace que uv baje torch para CPU. Sin esa opción, en Linux puede bajar la versión con CUDA, que ocupa varios gigas más y no sirve sin tarjeta gráfica.
- La primera vez que mide un pulso, Beat This! descarga su modelo a `~/.cache/torch/hub/`. Esa primera vez necesita conexión.

### Todo, o solo una parte

```bash
uv tool install --python 3.11 --torch-backend cpu "sinfo-mir[all] @ $SRC"   # todo
uv tool install "sinfo-mir[decode] @ $SRC"                                 # solo leer mp3, flac, m4a…
uv tool install --torch-backend cpu "sinfo-mir[separate] @ $SRC"           # separación en pistas (Demucs)
```

El servidor lo busca en el `PATH` como `sinfo-mir`, o donde apunte la variable `SINFO_MIR`.

**No se descarga solo.** El servidor nunca invoca `uvx` ni trae nada de PyPI por su cuenta: que una herramienta ejecute código que no le pediste tiene que ser una decisión tuya.

### Qué fija el paquete y por qué

- **`numpy<2` en `notes`.** TensorFlow 2.14 y tflite-runtime 2.14 piden numpy sin poner techo, así que el resolvedor elige numpy 2. Los dos están compilados contra numpy 1 y revientan al importar (`_ARRAY_API not found`). Medido el 2026-12-12: sin el límite, uv elegía numpy 2.4.6 con TensorFlow 2.14 en Python 3.11, y numpy 2.2.6 con tflite-runtime en 3.10. Con el límite, numpy 1.26.4.
- **`setuptools<81` en `notes`.** basic-pitch todavía importa `pkg_resources`, que setuptools 81 eliminó.

### Comprobar que funciona

```bash
sinfo-mir describe            # instantáneo: qué hay y qué falta
sinfo-mir describe --verify   # importa cada modelo de verdad (decenas de segundos)
```

`describe` no importa nada, porque importar TensorFlow cuesta más de diez segundos. Pero tampoco se fía solo de que los paquetes estén: lee las versiones instaladas para descartar las roturas conocidas (Python fuera de rango, numpy 2 bajo un TensorFlow viejo, basic-pitch sin motor de inferencia, falta de `pkg_resources`) y responde `"check": "static"`. Si algo dice estar disponible y falla al usarlo, `--verify` lo importa en un proceso aparte y devuelve el error real con `"check": "import"`. Si una etapa revienta al cargarse durante el uso, el error sale con el código `CAPABILITY_BROKEN` y la orden para reinstalar, no como un fallo interno sin explicación.

Desde el agente, lo mismo se pide con `mir_status` y `mir_status verify:true`.

## Uso

```bash
sinfo-mir describe [--verify]                          # qué hay instalado
sinfo-mir beats    --input a.wav --out beats.json
sinfo-mir notes    --input a.wav --out notes.json --instrument alto_sax
sinfo-mir separate --input a.wav --out stems/
```

`describe` **nunca falla**: sin ningún modelo instalado responde igual, diciendo qué falta y cómo instalarlo. Es lo que permite al servidor explicar sus límites en vez de descubrirlos estrellándose.

Todo sale por la salida estándar como JSON, con `ok: true` y el resultado, o `ok: false` y un error con código estable.

## Modelos y licencias

| Etapa | Modelo | Licencia |
|---|---|---|
| `beats` | [Beat This!](https://github.com/CPJKU/beat_this) (ISMIR 2024) | MIT, código **y** pesos |
| `separate` | [Demucs](https://github.com/facebookresearch/demucs) (Meta) | MIT |
| `notes` | [Basic Pitch](https://github.com/spotify/basic-pitch) (Spotify) | Apache-2.0 |

> **Sobre madmom.** Es la librería que todo el mundo usa por inercia para seguir el pulso, y sería un error. Su código es BSD pero **sus pesos preentrenados son CC BY-NC-SA: uso no comercial**. Quien construyera algo encima se lo encontraría demasiado tarde. Beat This! es MIT en ambos y además rinde mejor.

## Lo que esto no resuelve

Demucs separa en cuatro o seis pistas (voz, batería, bajo, resto; con el modelo de seis también guitarra y piano). **Eso no es separación por instrumento**: un saxo, una trompeta y unas cuerdas caen todos juntos en «resto». Aislar el saxo de una big band no lo hace ningún modelo público hoy.

Distinguir timbres parecidos en polifonía sigue siendo un problema abierto, señalado por su nombre en los resultados del AMT Challenge 2025. Por eso el diseño pregunta el instrumento en vez de adivinarlo: es lo mismo que hacen los transcriptores comerciales.

## Pruebas

Solo biblioteca estándar; la prueba de decodificación real se ejecuta si está instalado el extra `decode`:

```bash
python -m unittest discover -s sidecar/tests -v    # desde la raíz del repositorio
```
