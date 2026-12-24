# Cambios

## Sin publicar

### `import_audio` sin sidecar medido con verdad de referencia; `beat` sigue por defecto (2026-12-24)

Banco nuevo `npm run bench:gaps` (`scripts/gap-bench.mjs`): sintetiza melodías monofónicas con alturas, ataques, duraciones y silencios conocidos (seno, flauta, violín con vibrato, bajo pulsado y piano con decaimiento; 60–140 negras por minuto), las pasa por la cadena de `import_audio` sin sidecar (YIN, `bpm` declarado) y compara la partitura con cada `gapPolicy`. Regla y criterio fijados antes de medir; informe con tablas en [`docs/experimentos/2026-12-24-gappolicy-sin-sidecar.md`](docs/experimentos/2026-12-24-gappolicy-sin-sidecar.md). El banco sellado corre en la suite como regresión (`scripts/gap-bench.test.mjs`, ~6 s); no se versiona ningún WAV.

- **Resultado (8 casos):** altura y ataques al 100 % con las tres políticas. Silencios falsos: `measured` 10, `beat` 0, `legato` 0. Silencios reales de un pulso o más borrados: `measured` 0/8, `beat` 0/8, `legato` 8/8. **`beat` se mantiene por defecto** según el criterio prefijado. Su coste, medido: borra los silencios reales de menos de un pulso (corcheas staccato, 6/6).
- **Corrección:** `beat` recortaba a medio pulso un silencio real de un pulso que empezaba a contratiempo (corchea en la parte, silencio de negra desde su «y»), contra lo que promete. Ahora un hueco medido de un pulso o más nunca baja de un pulso. Regresión en `gaps.test.ts` y en el banco.
- Límites: audio sintético, solo el camino sin sidecar, tempo declarado. La prueba con una canción real sigue pendiente.

### Probado en Windows y macOS, no solo en Linux (2026-12-23)

El CI corre ahora `npm run verify`, `npm run verify:package` (instalación limpia del tarball), las pruebas del sidecar y la integración servidor + sidecar también en `windows-latest` y `macos-latest`; la tabla del README dice qué versión corre dónde. Errores de portabilidad corregidos en la raíz:

- **Sidecar en Windows: el JSON salía en la página de códigos de la consola, no en UTF-8.** Python codifica stdout por tubería con cp1252 en Windows y el servidor lee UTF-8: una ruta con tildes (`C:\Users\José\…`, de donde cuelga la caché) llegaba corrompida y el archivo de resultado no se encontraba, y un carácter fuera de cp1252 (`曲.wav`) tumbaba el proceso a mitad del JSON. `sinfo-mir` fuerza ahora UTF-8 en stdout. Regresión en `sidecar/tests/test_cli.py` (reproduce Windows en cualquier sistema con `PYTHONIOENCODING=cp1252`).
- **`verify:package` en Windows:** lanzaba con `node` el `.bin/sinfo-mcp` sin extensión, que en Windows es un script de sh (npm crea lanzadores `.cmd`, no enlaces); ahora usa `sinfo-mcp.cmd`, como `npx` y los clientes MCP. Daba por «dentro del repositorio» la carpeta temporal cuando estaba en otra unidad (`D:` frente a `C:`), y partía en dos las rutas con espacios al pasarlas a `npm.cmd`.
- **`npm pack` fallaba en Windows** (visto en el CI): el plugin de esbuild que deja fuera las librerías de terceros las reconocía como «todo lo que no empiece por `.` ni `/`», y en Windows los entry points son `D:\…\cli.ts`: los marcaba externos y esbuild abortaba («The entry point … cannot be marked as external»). La decisión vive ahora en `scripts/bundle-externals.mjs`, reconoce rutas absolutas de los dos sistemas y tiene su regresión con rutas de Windows (`scripts/bundle-externals.test.mjs`, sin necesitar Windows). El bundle de Linux sale idéntico byte a byte.
- **Saltos de línea:** `.gitattributes` fija LF. Con el `core.autocrlf=true` habitual en Windows, el clon convertía a CRLF la skill y el README, las pruebas que los leen dejaban de reconocerlos y un `npm pack` hecho desde Windows publicaría la skill con CRLF.
- Las pruebas del sidecar vaciaban el entorno del proceso hijo, y en Windows Python no arranca sin `SYSTEMROOT`.

### Listo para publicarse en npm como un solo paquete (2026-12-20)

Hasta ahora `sinfo-mcp` no se podía instalar desde npm aunque se publicara: dependía de ocho paquetes `@sinfo/*` que no existen en npm (y el scope `@sinfo` es de otra persona). Medido: el tarball anterior, instalado en una carpeta limpia, fallaba con `E404 '@sinfo/core@0.1.0' is not in this registry`.

- **Un solo paquete.** `scripts/bundle-mcp.mjs` incrusta con esbuild los `@sinfo/*` dentro de `sinfo-mcp` (`bundle/`) al empaquetar; las librerías de terceros (SDK de MCP, zod, midi-file, spessasynth_core, Verovio) siguen siendo dependencias normales. El empaquetado falla si queda una importación a `@sinfo/*` o una librería que `sinfo-mcp` no declara. Tarball: 7 archivos, unos 120 kB; instalado, unos 63 MB de `node_modules` (30 de Verovio).
- **Sin `postinstall`.** El anterior (`node ../../scripts/postinstall.mjs || true`) apuntaba, dentro del paquete publicado, a una ruta que no existe, y el `|| true` lo habría ocultado. Además nadie lo veía: npm 7+ oculta la salida de los scripts de instalación salvo con `--foreground-scripts` (comprobado con `npm ci`). Se elimina; lo sustituye `sinfo-mcp --help` (y `--version`), que da los mismos pasos cuando se piden.
- **Prueba del paquete real:** `npm run verify:package` empaqueta, instala el tarball en una carpeta temporal fuera del repositorio, comprueba que no aparece ningún `@sinfo/*`, habla MCP a mano con el ejecutable instalado (34 herramientas) y pasa la prueba de humo, que ahora exporta también SVG y WAV. Lo repite el CI en Node 20 y 24 (job `package`).
- **Publicación preparada, no hecha:** `release.yml` publica en npm por *trusted publishing* (OIDC, con procedencia) al empujar una etiqueta `v<versión>`, tras repetir `verify` y `verify:package`. `npm run check:version` comprueba que la versión coincide en los 38 sitios que la llevan, y con la etiqueta al publicar.
- `package.json` de `sinfo-mcp` declara `repository` (npm lo exige para la procedencia), `engines`, `homepage` y `bugs`. La librería se puede importar (`import { createServer } from 'sinfo-mcp'`), pero **sin tipos**: el bundle no trae `.d.ts`.
- **Corrección:** `import_midi`, `import_audio` y `transcribe_requantize` exigían `key` y `timeSignature` por esquema aunque el código los trata como opcionales, así que por MCP rechazaban cualquier llamada que no se los inventara. Visto al probar el paquete instalado; ahora basta con la ruta.

Sin verificar: la instalación desde el registro de npm de verdad (solo desde el tarball). macOS y Windows, que aquí figuraban sin probar, los cubre ahora el CI (sección anterior).

### Notas con su duración de verdad: menos silencios que nadie tocó (2026-12-12)

Medido con la intro real de 20 s transcrita el 2026-12-11 (Basic Pitch y Beat This!, 112 negras por minuto): la partitura tenía **más silencios (165) que notas (118 ataques)**, 70 de ellos de semicorchea o menos. No eran pausas de la música. Un transcriptor de audio corta cada nota cuando su sonido decae, mucho antes de que el músico la suelte: el 78 % de las notas medían media parte o menos. Un bajo que toca negras salía como corchea con puntillo y silencio de semicorchea, compás tras compás.

- Nueva política de huecos `gapPolicy: "beat"`, **por defecto al transcribir audio**: cada nota se alarga hasta el final de su pulso, o hasta la nota siguiente si llega antes. Desaparecen los silencios más cortos que un pulso; los de un pulso entero o más se quedan, porque esos sí suelen ser pausas. Un MIDI importado sigue con `"measured"` por defecto: ahí un silencio escrito significa algo.
- Las tres políticas (`measured`, `beat`, `legato`) se aplican ahora **parte por parte**, después de repartir la mezcla en melodía, acompañamiento y bajo, y con el pulso del compás escrito. **Corrección:** antes `legato` se aplicaba sobre el flujo revuelto de la mezcla, así que la «nota siguiente» de una nota de la melodía solía ser un acorde del acompañamiento y el hueco de la melodía seguía abierto. Por eso en la prueba del PR #4 solo atenuaba el problema.
- **Corrección:** `legato` ya no alarga una nota por encima de un silencio largo. Ahora cierra huecos de hasta dos pulsos (`maxLegatoGap`); antes una nota seguida de dos compases de silencio se escribía de dos redondas, aunque el comentario del código decía lo contrario.
- La respuesta avisa de cuántas notas se alargaron y de cómo volver a lo medido (`gapPolicy: "measured"` en `transcribe_requantize`).
- MusicXML: una voz secundaria que no toca nada en un compás ya no se escribe en ese compás. Antes sumaba un silencio de compás entero a un pentagrama que ya tenía los suyos.
- **Corrección en `@sinfo/core`:** `TimeSignature.beatUnit` devolvía una corchea con puntillo en 6/8 (y en todo compás compuesto), en vez de la negra con puntillo que dice su documentación. Lo usaba también la generación de melodías para decidir qué tiempos son fuertes.

Resultado sobre el mismo fragmento, contado en el MusicXML exportado (tres partes, 10 compases):

| | Antes (`measured`) | Antes con `legato` | Ahora (`beat`, por defecto) | Ahora con `legato` |
|---|---|---|---|---|
| Silencios | 165 | 126 | 86 | 37 |
| Silencios de semicorchea o menos | 70 | 46 | 23 | 8 |
| Figuras de semicorchea o menos | 77 | 45 | 27 | 38 |
| Ligaduras | 8 | 15 | 11 | 40 |
| Símbolos por compás y parte | 9,7 | 8,5 | 7,1 | 6,3 |
| Silencios en el bajo | 41 | 32 | 8 | 1 |

Ninguna nota se pierde ni cambia de sitio: las 123 notas (parte, ataque y altura) son las mismas con las tres políticas. Lo que sigue pendiente: el acompañamiento conserva 52 silencios, la mitad en una segunda voz que aparece por solapes cortos; y hay notas dobladas a la octava con 80–120 ms de diferencia (sobre todo en el bajo) que el filtro de armónicos no ve porque solo compara ataques a menos de 60 ms. No se han tocado sin una referencia con la que medir si son ruido o música.

### PR #4: arreglos de la prueba del 2026-12-11

Arreglos de la prueba del 2026-12-11, cuando se transcribió de punta a punta un fragmento real de unos 20 s. Funcionó, pero la partitura todavía no se podía usar: tempo supuesto, una sola parte de piano con cuatro voces, un WAV de un solo sonido y una instalación del sidecar que solo funcionaba sabiendo trucos que no estaban escritos.

### Instalación del sidecar honesta

- El extra `notes` fija `numpy<2`. Sin ese límite el resolvedor elegía numpy 2 con TensorFlow 2.14 (en Python 3.11) o con tflite-runtime 2.14 (en 3.10), y los dos revientan al importar. Medido con `uv pip compile`: antes salía numpy 2.4.6 / 2.2.6; ahora sale 1.26.4.
- Queda documentado que `notes` (y `all`) necesitan **Python 3.10 o 3.11**: en 3.12 o posterior la instalación falla al resolver, porque basic-pitch exige TensorFlow < 2.15.1. Las órdenes de instalación (README, `mir_status`, el error de sidecar ausente) llevan `--python 3.11`.
- `describe` ya no da por disponible algo que revienta al usarlo. Sigue sin importar nada (es instantáneo), pero lee versiones instaladas y descarta Python fuera de rango, numpy 2 bajo TensorFlow < 2.16 o tflite-runtime, basic-pitch sin motor de inferencia y falta de `pkg_resources`. Cada respuesta dice cuánto comprobó (`check: "static"`).
- Nuevo `sinfo-mir describe --verify` (y `mir_status verify:true`): importa cada etapa de verdad, cada una en su propio proceso, y devuelve el error real (`check: "import"`).
- Una etapa que revienta al cargarse durante el uso devuelve `CAPABILITY_BROKEN` con la orden para reinstalar, en vez de `INTERNAL`.
- Nuevo job de CI `notes-resolution`: comprueba sin instalar nada que `notes` resuelve en 3.11 con numpy 1.x y que falla en 3.12.

Comprobado en esta máquina con el entorno de la prueba (Python 3.11, TensorFlow 2.14) poniendo numpy 2.2.6 por delante: importar basic-pitch revienta con `_ARRAY_API not found`; el `describe` anterior decía `notes` disponible y el nuevo dice que no, con el motivo y la orden `uv pip install 'numpy<2'`.

### Tempo medido por defecto, con caída avisada

- Si está la etapa `beats`, el tempo de una canción se mide con Beat This! (ya pasaba antes) y ahora la respuesta lo dice: `tempoSource` es `declared` (bpm de la persona), `detected`, `source` (MIDI) o `assumed` (se supuso 120).
- Sin la etapa `beats`, los avisos explican **por qué** no se midió y cómo instalarla, en vez de solo «se ha supuesto 120».
- Si el seguidor de pulso falla, la transcripción sigue con tempo supuesto y lo avisa. Antes el error tumbaba el `import_audio` entero.
- `separateStems: true` sin la etapa `separate` se avisa; antes se ignoraba en silencio.

El tempo detectado ya llegaba a la partitura; ahora hay una prueba que lo exige: indicación metronómica y `<sound tempo>` en MusicXML, y mapa de tempo en MIDI.

### Partitura legible: melodía, acompañamiento y bajo

- Una canción transcrita sin separar en pistas se reparte en tres partes: **Melodía** (la línea más aguda, algoritmo *skyline*), **Acompañamiento** (lo demás) y **Bajo** (la línea más grave, hasta sol 2 / G3). Melodía y bajo van en una sola voz; el acompañamiento, en dos como preferencia (se abre otra si recortar perdería notas). El acompañamiento elige clave de sol o de fa según su registro.
- Es una reducción por registro, no por instrumento, y la respuesta lo avisa. `splitLayers: false` (en `import_audio` y `transcribe_requantize`) vuelve a una sola parte. No se aplica a pistas con instrumento declarado ni a stems.
- **Corrección:** las transcripciones guardaban la altura que *sonó* como si fuera la *escrita*. En instrumentos transpositores (bajo eléctrico y guitarra suenan una octava por debajo de lo escrito) el MIDI y el WAV sonaban una octava más graves que la grabación. Afectaba también a los stems de bajo y a MIDI importados con programa de guitarra o bajo.

### SoundFont libre

- `sinfo-mcp soundfont` (o `npm run soundfont`) descarga **FluidR3Mono_GM.sf3**: General MIDI completo, 23,7 MB, licencia MIT (FluidR3 de Frank Wen; versión mono de Michael Cowgill). Se baja del repositorio de MuseScore fijado al commit `3224f342` (etiqueta v3.6.2) y solo se instala si coinciden el tamaño y el SHA-256 (`2aacd036…a71254`). No va en git ni se descarga solo.
- El export a WAV lo usa sin configurar nada. Orden: ruta explícita, `SINFO_SOUNDFONT`, el descargado y, por último, el banco incorporado de un sonido, que ahora dice cómo conseguir uno de verdad.

### Prueba de extremo a extremo (2026-12-12, local)

Con una canción sintética generada para la prueba (21 s a 96 negras por minuto: batería, bajo, acordes y melodía), el sidecar real instalado con `[notes,beats]` en Python 3.11 desde este `pyproject` (numpy 1.26.4, TensorFlow 2.15.0.post1, torch 2.15.0+cpu) y el SoundFont descargado:

- `describe --verify`: `decode`, `beats` y `notes` importan; 24 s.
- Beat This! midió 96,07 negras por minuto (32 pulsos, tiempos fuertes cada 4).
- Partitura: tempo 96,074 `detected`, compás 4/4, tres partes (melodía 1 voz y 63 notas; acompañamiento 99 notas; bajo 1 voz y 10 notas), 8 compases en 2 páginas de SVG.
- WAV: 21,5 s con FluidR3Mono (197 presets), pico 0,23.

Sigue pendiente: el acompañamiento todavía sale con muchos silencios cortos y algún tresillo que nadie escribiría. Viene de la cuantización de lo que devuelve Basic Pitch, no del reparto. `gapPolicy: "legato"` lo atenúa sin resolverlo: en esa misma prueba los silencios del acompañamiento bajan de 92 a 64 y los del bajo de 17 a 8. Con audio real no se ha vuelto a medir.
