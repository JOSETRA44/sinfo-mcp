# sinfo-mcp: servidor MCP para componer música con IA

**sinfo-mcp** es un servidor [MCP (Model Context Protocol)](https://modelcontextprotocol.io) que permite a un asistente de IA como Claude **componer, arreglar y orquestar música** y entregarla como partitura y audio: **MIDI**, **MusicXML** (para MuseScore y otros editores), partitura en **SVG** y **WAV**. También **importa archivos MIDI** y **transcribe audio a partitura**.

Está pensado para quien usa un agente de IA compatible con MCP (Claude Code, Claude Desktop u otro cliente) y quiere escribir música con él: estudiantes y aficionados que componen o armonizan, quien arregla una canción para otro conjunto, o quien necesita un MIDI o una partitura de partida. El agente planea la forma, escribe las voces, comprueba armonía, conducción de voces y rangos de cada instrumento, y exporta el resultado.

La partitura **vive en el servidor** entre llamadas, así que el agente puede releer y corregir lo que escribió en vez de reenviar las notas cada vez.

> **In English:** sinfo-mcp is an MCP server for AI-assisted music composition. An agent such as Claude can plan the form, write parts, check harmony, voice leading and instrument ranges, and export to MIDI, MusicXML, SVG sheet music and WAV audio. It can also import MIDI files and transcribe audio to notation. Written in TypeScript for Node.js; documentation is in Spanish.

**Autor:** José Gabriel Huanaco Muñoz ([@JOSETRA44](https://github.com/JOSETRA44)). Licencia MIT.

## Con qué trabaja

- **Node.js ≥ 20.10** y TypeScript, con el SDK oficial de MCP.
- **Verovio** (WebAssembly) para dibujar la partitura en SVG y **spessasynth_core** para sintetizar el WAV; ninguno necesita instalar nada nativo.
- Un **SoundFont General MIDI** opcional para que el audio suene con instrumentos reales.
- Un **sidecar de Python opcional** ([`sidecar/`](sidecar/README.md)) para transcribir audio polifónico, seguir el pulso y separar pistas con modelos abiertos (Basic Pitch, Beat This!, Demucs). Sin él, el servidor compone, importa MIDI y transcribe audio de una sola voz.

## Instalación

El paquete todavía **no está publicado en npm**. Está preparado para publicarse como un único paquete, `sinfo-mcp`; cuando se publique, se instalará así:

```bash
npm install -g sinfo-mcp          # deja el comando sinfo-mcp en el PATH
claude mcp add sinfo -- sinfo-mcp
```

o sin instalar nada a mano, dejando que el cliente lo descargue:

```bash
claude mcp add sinfo -- npx -y sinfo-mcp
```

Hasta entonces, `npx -y sinfo-mcp` **no** sirve: el nombre está libre en npm, y `npx -y` instalaría y ejecutaría sin preguntar lo que alguien publicara con él. Mientras tanto, se instala desde este repositorio:

```bash
git clone https://github.com/JOSETRA44/sinfo-mcp.git
cd sinfo-mcp
npm ci
npm run build
```

Registro en Claude Code (con la ruta absoluta de tu copia):

```bash
claude mcp add sinfo -- node /ruta/a/sinfo-mcp/packages/mcp/dist/cli.js
```

En otros clientes MCP, el servidor se lanza por stdio con el mismo comando: `node /ruta/a/sinfo-mcp/packages/mcp/dist/cli.js` (o `sinfo-mcp`, instalado desde npm). La ruta antigua `packages/mcp/dist/index.js` sigue funcionando. `sinfo-mcp --help` resume estos pasos.

**Qué trae el paquete de npm.** Los ocho paquetes internos (`@sinfo/core`, `@sinfo/theory`… ver [Arquitectura](#arquitectura)) van incrustados en el propio `sinfo-mcp` (`bundle/`); npm solo instala las librerías de terceros: el SDK de MCP, zod, midi-file, spessasynth_core y Verovio (unos 63 MB en `node_modules`, 30 de ellos de Verovio). No ejecuta nada al instalarse. Lo que **no** trae: el SoundFont (`sinfo-mcp soundfont` lo descarga a propósito) ni el sidecar de Python (se instala aparte, ver más abajo). `npm run verify:package` empaqueta, instala el tarball en una carpeta temporal fuera del repositorio y habla MCP con él; el CI lo repite en cada cambio.

### Variables de entorno

Todas son opcionales.

| Variable | Para qué | Por defecto |
|---|---|---|
| `SINFO_OUT_DIR` | Carpeta de los archivos exportados (`<carpeta>/<scoreId>/`) | `./sinfo-out` |
| `SINFO_SOUNDFONT` | Ruta a un SoundFont General MIDI (`.sf2`/`.sf3`) para el WAV | el descargado con `sinfo-mcp soundfont`; si no hay, banco incorporado de un solo sonido |
| `SINFO_SOUNDFONT_DIR` | Dónde guarda y busca `sinfo-mcp soundfont` el SoundFont descargado | `~/.sinfo/soundfonts` |
| `SINFO_MIR` | Ruta al ejecutable del sidecar `sinfo-mir` | se busca en el `PATH` |
| `SINFO_CACHE_DIR` | Caché de los análisis de audio | `~/.sinfo/cache` |
| `SINFO_ALLOW_URL` | `1` permite importar audio desde una URL | desactivado |

### La skill

El servidor expone 34 herramientas, pero el flujo correcto —planear la forma antes de escribir, verificar después de cada sección, apuntar las semillas para poder iterar— no se deduce de los esquemas. La skill se lo enseña al agente:

```bash
npx skills add JOSETRA44/sinfo-mcp@sinfo-mcp
```

No se instala sola al hacer `npm install`, a propósito: que instalar una dependencia cambie el comportamiento de tu agente debe ser una decisión tuya. El paquete no ejecuta nada al instalarse; `sinfo-mcp --help` (o, desde el repositorio, `node packages/mcp/dist/cli.js --help`) te recuerda el comando.

### Audio

Para que el WAV suene a instrumentos hace falta un SoundFont General MIDI. Sin él se usa un banco de un solo sonido para todo, que sirve para comprobar que la cadena funciona y no para escuchar la obra. Descarga uno libre con:

```bash
sinfo-mcp soundfont          # instalado desde npm
npm run soundfont            # desde el repositorio (tras npm run build)
# o: node packages/mcp/dist/cli.js soundfont
```

Baja **FluidR3Mono_GM.sf3** (23,7 MB, General MIDI completo) a `~/.sinfo/soundfonts/`, comprueba su SHA-256 antes de dejarlo en su sitio y a partir de ahí el WAV lo usa sin configurar nada. Si ya está descargado y verificado, no vuelve a bajarlo.

- **Licencia: MIT.** FluidR3 © 2000-2002, 2008 Frank Wen; versión mono © 2014-2017 Michael Cowgill. Texto de la licencia: [`FluidR3Mono_License.md`](https://github.com/musescore/MuseScore/blob/3224f342d12f4af8ea782e929c49f5ce85f97da6/share/sound/FluidR3Mono_License.md).
- **Origen:** el repositorio de MuseScore en GitHub, fijado a un commit (`3224f342`, etiqueta v3.6.2), así que el archivo no puede cambiar debajo de la huella. SHA-256 `2aacd036d7058d40a371846ef2f5dc5f130d648ab3837fe2626591ba49a71254`.
- **No va en git** (pesa demasiado) **ni se descarga solo**: traer archivos de internet es decisión tuya, igual que instalar el sidecar.

Para usar otro, apúntalo con `SINFO_SOUNDFONT=/ruta/a/otro.sf2`, que manda sobre el descargado.

### Importar MIDI y transcribir audio

`import_midi` convierte un archivo `.mid` en una partitura editable: decide figuras, compás, alteraciones y voces, y avisa de lo que tuvo que suponer. `import_audio` hace lo mismo con una grabación. Sin el sidecar solo lee WAV y detecta una voz cada vez (voz, saxo, flauta, violín…); con el sidecar instalado lee también formatos comprimidos (mp3, flac, ogg, m4a, webm…), transcribe varias voces a la vez y puede separar la mezcla en pistas. `mir_status` dice qué puede hacer la instalación actual (`verify: true` para comprobarlo importando cada modelo). Instalación del sidecar en [`sidecar/README.md`](sidecar/README.md): para canciones, las etapas `notes` y `beats`, con **Python 3.11**.

Al transcribir una canción:

- **Tempo.** Con la etapa `beats` el pulso se mide por defecto (Beat This!) y llega a la partitura exportada: indicación metronómica y `<sound tempo>` en MusicXML, mapa de tempo en MIDI. La respuesta dice de dónde salió (`tempoSource`: `declared` si pasaste `bpm`, `detected`, o `assumed`). Sin la etapa, o si falla, se supone 120 y los avisos dicen por qué y cómo instalarla.
- **Partes.** Sin separar en pistas, la mezcla se reparte en **Melodía** (la línea más aguda), **Acompañamiento** y **Bajo** (la más grave, hasta sol 2 / G3). Es una reducción por registro, no por instrumento, y la respuesta lo avisa; `splitLayers: false` la deja en una sola parte. Con la etapa `separate`, `separateStems: true` separa por fuentes, que es mejor.
- **Duración de las notas.** Un transcriptor de audio corta cada nota cuando su sonido se apaga, mucho antes de que el músico la suelte: un bajo que toca negras sale como corchea con puntillo más un silencio de semicorchea. Por eso, con audio, cada nota se alarga hasta el final de su pulso (`gapPolicy: "beat"`, el valor por defecto): desaparecen los silencios cortos que solo eran la cola perdida de la nota, y se conservan los que ocupan un pulso entero o más. `"legato"` va más lejos (alarga hasta la nota siguiente si el hueco no pasa de dos pulsos; más limpio, pero con más ligaduras) y `"measured"` deja lo medido tal cual. Un MIDI importado usa `"measured"`, porque ahí un silencio escrito significa algo. Se puede cambiar sin volver a transcribir con `transcribe_requantize`. Medido el 2026-12-24 con audio sintético de verdad conocida y sin sidecar (8 casos, [informe](docs/experimentos/2026-12-24-gappolicy-sin-sidecar.md)): `beat` dejó 0 silencios falsos frente a 10 de `"measured"` y no borró ninguno de los 8 silencios reales de un pulso o más, que `"legato"` borró todos; su coste es que también borra los silencios reales más cortos que un pulso (corcheas staccato: pide `"measured"`). Audio sintético no es una grabación: falta la prueba con una canción real.

## Flujo típico

```
score_create          abre la obra y devuelve un scoreId
import_midi           o parte de un MIDI que ya existe
ensemble_add          monta un conjunto completo de una llamada
plan_form             reparte el movimiento en secciones con su plan tonal
motif_create          guarda una célula temática
motif_develop         inversión, retrogradación, aumentación, secuencia…
melody_generate       melodía sobre una progresión, con contorno y semilla
counterpoint_add      una voz contra otra, por búsqueda con retroceso
orchestrate           reparte el material entre toda la orquesta
harmony_progression   convierte I-vi-ii-V7-I en acordes reales
part_write            escribe la música en notación de texto
analyze_harmony       qué función cumple lo escrito, y dónde hay cadencias
check_voice_leading   quintas y octavas paralelas, cruces, saltos
check_ranges          nadie toca notas imposibles
export                .mid  .musicxml  .svg  .wav  .json
```

La partitura no se reenvía nunca: se referencia por `scoreId`. `score_describe` da el resumen y `part_read` devuelve fragmentos acotados por compases.

## Notación

### SinfoScript — instrumentos afinados

```
mf c4/q e4/q g4/h | a4/e. g4/s f4/q+stacc r/q
```

| | |
|---|---|
| `c4/q` | altura + `/` + figura; `c4` es el do central |
| `w h q e s t x` | redonda, blanca, negra, corchea, semicorchea, fusa, semifusa |
| `q.` `q..` | puntillo y doble puntillo |
| `e3` `s5` | tresillo de corchea, quintillo de semicorchea |
| `C#4` `Bb3` `Ebb2` | alteraciones (`#` sostenido, `b` bemol, repetibles) |
| `r/h` | silencio |
| `[c4,e4,g4]/h` | acorde |
| `mf` | dinámica suelta; rige hasta la siguiente |
| `c4/q+stacc+accent` | articulaciones |
| `c4/q~ c4/h` | ligadura de unión |
| `\|` | barra de compás — **se valida** que los tiempos cuadren |
| `#` tras espacio | comentario |

### Rejilla — percusión y ritmos programados

```
kick   x...x...x...x...
snare  ....X.......X...
hihat  x.x.x.x.x.x.x.x.
```

`x` golpe, `X` acentuado, `o` suave, `.` silencio. Las filas cortas se repiten en bucle contra las largas.

## Arquitectura

Hexagonal, con la dirección de dependencias **verificada mecánicamente** en cada build (`npm run arch`): las flechas solo apuntan hacia dentro.

```
mcp  →  render / mir  →  engine  →  generate / transcribe  →  theory / perform  →  core
```

| Paquete | Responsabilidad | Dependencias |
|---|---|---|
| `@sinfo/core` | Dominio: altura, duración, evento, voz, parte, movimiento, partitura, notación, división en compases | **ninguna** |
| `@sinfo/theory` | Escalas, acordes, números romanos, cadencias, conducción de voces | core |
| `@sinfo/generate` | Motivos, melodía por restricciones, contrapunto, orquestación, PRNG determinista | core, theory |
| `@sinfo/perform` | Interpretación cruda: notas con tiempos en segundos, rejilla de pulso | core |
| `@sinfo/transcribe` | De interpretación a notación: cuantización, ortografía de alteraciones, separación de voces | core, theory, perform |
| `@sinfo/engine` | Casos de uso, sesiones y puertos de entrada y salida | core, theory, perform, transcribe, generate |
| `@sinfo/render` | Adaptadores de salida: MIDI, MusicXML, SVG y audio WAV | core, theory, perform, generate, engine |
| `@sinfo/mir` | Adaptadores de entrada: lectura de MIDI, audio y cliente del sidecar de Python | core, theory, perform, transcribe, generate, engine |
| `sinfo-mcp` | Herramientas MCP y raíz de composición | todos |

Solo `sinfo-mcp` se publica. Los `@sinfo/*` son paquetes del workspace, no de npm: al empaquetar, `scripts/bundle-mcp.mjs` los incrusta en `sinfo-mcp` con esbuild y falla si queda alguna importación a `@sinfo/*` o una librería de terceros que `sinfo-mcp` no declare.

`@sinfo/theory` tampoco tiene dependencias externas. El plan preveía apoyarse en `tonal`, pero esa librería trabaja con cadenas de texto (`"C#4"`, `"Cmaj7"`) y aquí todo son objetos que conservan la ortografía: cada conversión de ida y vuelta es un sitio donde Do♯ puede volver como Re♭. Un acorde es una tónica más un patrón de intervalos — sale más corto construirlo que traducirlo.

Tres decisiones que sostienen el resto:

**Tiempo racional exacto.** `Duration` es una fracción, no un flotante. Tres tresillos de corchea suman exactamente una negra; en coma flotante no. En 200 compases de tresillos la última nota cae en su tick exacto, sin un solo pulso de desfase acumulado.

**Alturas con ortografía.** `Pitch` guarda letra, alteración y octava, no un número MIDI. Do♯ y Re♭ suenan igual pero no son la misma nota: transponer Fa♯ mayor por quinta justa da Do♯ mayor, no Re♭. El número MIDI es una proyección con pérdida.

**La partitura vive en el servidor.** Un agente no puede mandar una sinfonía como argumento. `score_create` devuelve un identificador y las demás herramientas mutan esa partitura, devolviendo resúmenes compactos.

**Las voces no guardan compases.** El dominio almacena cada voz como un flujo continuo de eventos; las barras se *derivan* al exportar. Guardarlas dentro obligaría a partir notas y crear ligaduras en cada inserción, y a rehacerlo todo si cambia un compás a mitad de obra. `splitIntoMeasures` hace ese reparto una sola vez, cortando en las barras y encadenando las ligaduras, y lo comparten todos los exportadores de notación.

## Verificación

```bash
npm run verify     # tipos (código y tests) + tests + reglas de arquitectura + prueba de humo
```

Las reglas de `.dependency-cruiser.cjs` **fallan el build** si alguien invierte una dependencia o si `@sinfo/core` gana una dependencia externa. Están probadas inyectando violaciones deliberadas: una regla que nunca dispara no protege de nada.

La prueba de humo (`npm run smoke`) arranca el servidor **compilado** por el mismo enlace que crea npm para el ejecutable, habla MCP con él como lo haría un cliente, escribe una partitura y comprueba que el MIDI, el SVG y el WAV exportados son válidos.

`npm run verify:package` hace lo mismo con **el paquete de npm**: `npm pack`, instalación del tarball en una carpeta temporal fuera del repositorio (sin el workspace), comprobación de que no aparece ningún `@sinfo/*` ni ruta del repositorio, `initialize` + `tools/list` escritos a mano contra el ejecutable instalado (el número de herramientas tiene que ser el que dice este README) y la prueba de humo completa. `npm run check:version` comprueba que la versión es la misma en los 38 sitios que la llevan (paquetes, `server.json`, código, sidecar).

El sidecar de Python tiene sus propias pruebas: `python -m unittest discover -s sidecar/tests -v`.

La integración continua (`.github/workflows/ci.yml`) ejecuta todo esto en cada push y pull request y valida `server.json` contra el esquema del registro MCP. Lo que corre en cada sistema:

| Comprobación | Linux | Windows | macOS |
|---|---|---|---|
| `npm run verify` | Node 20, 22, 24 | Node 20, 24 | Node 20, 24 |
| `npm run verify:package` (instalación limpia del tarball) | Node 20, 24 | Node 20, 24 | Node 20, 24 |
| Pruebas del sidecar con el extra `decode` | Python 3.10, 3.13 | Python 3.13 | Python 3.13 |
| Servidor compilado + sidecar instalado (`sinfo-mir` en el PATH) | sí | sí | sí |
| Resolución del extra `notes` y esquema de `server.json` | sí | — | — |

Las dos últimas comprobaciones solo corren en Linux porque no ejecutan nada del producto: la primera resuelve metadatos de dependencias para Linux a propósito y la segunda valida un JSON. Los modelos pesados del sidecar (`notes` con TensorFlow, `beats` y `separate` con torch) no se instalan en el CI en **ningún** sistema: lo que se prueba es que su ausencia se declara bien, no su inferencia.

## Armonía

Números romanos completos: `I ii V7 vii°7 viiø7 III+ bVII #iv`, inversiones por cifrado de bajo (`I6 I64 V65 V43 V42`) y dominantes secundarias (`V/V`, `V7/IV`).

El modo menor recibe el trato que exige. Se construye con la escala armónica, así que `V` sale mayor y `vii°` disminuido — sin eso no hay cadencia auténtica. Pero el diatonismo se mide contra la colección completa del modo (natural **más** la sensible), porque el modo menor no tiene siete notas sino ocho: medirlo con una sola escala marcaba el relativo mayor como acorde prestado. Y el séptimo grado distingue `VII` (subtónica, Sol mayor en la menor) de `vii°` (sensible, Sol♯ disminuido), que son acordes distintos con funciones distintas.

`check_voice_leading` separa **errores** de **avisos**: las quintas y octavas paralelas funden dos voces en una y son error; los cruces, solapamientos, quintas directas, espaciados anchos y saltos grandes son avisos. Cada uno dice en qué compás está, entre qué voces y por qué importa.

## Generación

Toda la aleatoriedad pasa por un PRNG **determinista**: la misma semilla con los mismos parámetros da exactamente la misma música, en cualquier máquina. Es lo que permite al agente iterar — «esa melodía me gustaba, dame otra vez esa y cámbiame solo el contorno».

Cada tipo de decisión consume un **sub-flujo propio** (`Random.fork('ritmo')`). Sin eso, tocar el algoritmo de las alturas desplazaría todos los números siguientes y el ritmo cambiaría también, aunque no se hubiera tocado.

La melodía se construye con **restricciones puntuables**, no con una función llena de condicionales: rango, nota del acorde en tiempo fuerte, grado conjunto, resolución de saltos, contorno, cierre estable. Las puntuaciones se multiplican, así que un solo cero veta al candidato — el rango del instrumento no se negocia con el gusto por el grado conjunto. Añadir un criterio es escribir una función y sumarla a una lista.

El contrapunto usa **búsqueda con retroceso**, no elección nota a nota. Las reglas se condicionan entre sí: una elección correcta en el compás 5 puede dejar el 6 sin ninguna salida legal, y un algoritmo voraz se atasca ahí. Si no existe solución estricta cede reglas de estilo por orden — nunca las disonancias — y dice cuáles cedió.

Lo generado se somete al **mismo analizador** que critica lo escrito a mano: el test comprueba que el contrapunto pasa `check_voice_leading` sin una sola paralela.

## Escala sinfónica

El catálogo cubre **47 instrumentos** con rango, tesitura, transposición, tamaño de sección y peso dinámico. Vive como datos en `catalog.ts`: añadir un instrumento es añadir una entrada, y una altura mal escrita revienta el build en vez de fallar cuando alguien orqueste para él. Once **plantillas de conjunto** montan desde un cuarteto de cuerda a una orquesta sinfónica de 30 partes en una sola llamada.

`plan_form` reparte el movimiento en secciones según ocho formas (sonata, rondó, tema y variaciones, minueto y trío, verso-estribillo…) con sus proporciones habituales y su plan tonal: el segundo tema de una sonata va a la dominante si la obra está en mayor y al relativo mayor si está en menor.

`orchestrate` decide quién lleva la melodía, la armonía y el bajo, ajusta cada línea al registro cómodo **por octavas** (nunca por otro intervalo, que cambiaría la tonalidad) y aplica la transposición de cada instrumento. Comprueba el balance con el peso real de cada sección: una flauta contra tres trombones queda enterrada aunque las dos líneas estén bien escritas.

`check_voice_leading` **detecta doblajes**. En un tutti, once instrumentos llevan la misma melodía en octavas: técnicamente son octavas paralelas y musicalmente son la práctica orquestal normal. Dos voces que mantienen unísono u octava en todo el pasaje se tratan como una sola línea. Sin eso, en un tutti los doblajes producían cientos de «errores» que enterraban los pocos reales.

## Ver y escuchar

`export format:"svg"` graba la partitura con **Verovio** (C++ compilado a WebAssembly: calidad profesional, cero dependencias nativas). Es la única salida que el propio agente puede revisar — un modelo multimodal mira la imagen y comprueba que la notación quedó legible, algo que no se ve en los datos.

`export format:"wav"` sintetiza el audio con **spessasynth_core**, alimentando el sintetizador con eventos directos desde la partitura: sin rodeo por bytes MIDI y con la posición de cada nota calculada en muestras exactas desde las fracciones del dominio. Respeta los cambios de tempo.

Seamos claros sobre a quién sirve cada cosa: el agente **no puede oír** el WAV — el audio es para la persona. Lo que sí puede verificar por su cuenta es la partitura grabada.

Sin SoundFont se usa un banco mínimo de un solo sonido: sirve para comprobar que la cadena funciona, no para escuchar la obra. `sinfo-mcp soundfont` descarga uno libre (ver [Audio](#audio)); `meta.soundfont` del export dice cuál se usó. Si el resultado sale mudo, el propio `export` lo avisa en vez de entregar un archivo silencioso.

## Groove

`export groove:"swing" humanize:0.3` cambia **cómo suena** el MIDI y el audio, no lo que aparece en la partitura. Es la distinción correcta: un pasaje con swing se escribe con corcheas rectas y el intérprete lo balancea; escribirlo en tresillos sería notación incorrecta e ilegible. Por eso el groove es un parámetro de `export` y no toca `@sinfo/core`.

Siete grooves —recto, swing, shuffle, atrasado, adelantado, funk, vals— con su balanceo, su empuje y su patrón de acentos. La humanización descuadra el tiempo y varía la intensidad; cada parte usa su propio sub-flujo aleatorio, porque si todas se descuadraran igual sonaría a grabación desplazada, no a músicos tocando juntos.

Las proporciones de balanceo se guardan como **fracciones exactas**, no decimales: con 0.667 el swing de tresillo caía en 667/4000 de redonda en vez de 1/6, metiendo denominadores absurdos en un dominio construido entero sobre aritmética racional.

## Estado

Funciona hoy: estructura de obra y movimientos, plan formal, conjuntos predefinidos, escritura en ambas notaciones, validación de compases, armonía funcional y análisis, conducción de voces con detección de doblajes, material temático y contrapunto reproducibles, orquestación con balance, comprobación de rangos con transposición, groove y humanización al exportar, importación de MIDI, transcripción de audio, y exportación a **MIDI**, **MusicXML**, **SVG** y **WAV**.

El MusicXML parte notas en las barras con ligaduras, escribe grupos irregulares con su corchete, declara la transposición de los instrumentos transpositores, usa `unpitched` en percusión y alinea todas las partes al mismo número de compases. Se ha comprobado abriéndolo en MuseScore.

Previsto: exportación a LilyPond y ABC, y publicación en npm. La publicación está preparada pero no hecha: `.github/workflows/release.yml` publica en npm (con procedencia, por *trusted publishing*) al empujar una etiqueta `v<versión>`.

## Autor y licencia

Creado por **José Gabriel Huanaco Muñoz** ([@JOSETRA44](https://github.com/JOSETRA44)).

Licencia [MIT](LICENSE).
