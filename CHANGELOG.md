# Cambios

## Sin publicar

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
