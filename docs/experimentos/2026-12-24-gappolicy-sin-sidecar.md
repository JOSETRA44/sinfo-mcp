# Experimento: calidad de `import_audio` sin sidecar y política de huecos por defecto

Fecha: 2026-12-24. Rama `prepara/release-sinfo-2026-12-20` (PR #6, sin fusionar).

## 1. Regla sellada (escrita ANTES de construir el banco y de medir nada)

### Pregunta

1. ¿Qué calidad da `import_audio` **sin sidecar** (WAV, una voz, detector YIN propio) frente a una verdad de referencia conocida?
2. ¿El defecto actual con audio, `gapPolicy: "beat"`, es el mejor de los tres (`measured`, `beat`, `legato`)?

### Material

Audio sintético generado por el propio banco (nada binario se versiona), mono, 44,1 kHz, 16 bits, con verdad conocida (altura, ataque, duración escrita y silencios escritos). Compás 4/4, pulso = negra. Casos fijados de antemano:

| # | Caso | Timbre | Tempo | Qué pone a prueba |
|---|------|--------|-------|-------------------|
| A | Escala en negras | seno puro | 100 | línea base |
| B | Ritmo variado (corcheas, blancas, negra con puntillo) | «flauta»: armónicos 1–4 decrecientes + soplo leve | 120 | figuras distintas |
| C | Silencios reales de 1 y 2 pulsos | «violín»: diente de sierra suavizado con vibrato 5,5 Hz | 90 | silencios de un pulso o más |
| D | Bajo pulsado en negras con silencio de 1 pulso | armónicos con decaimiento exponencial (suena ~55–65 % de lo escrito) | 110 | la cola perdida típica |
| E | Corcheas staccato con silencios de corchea | «flauta» | 100 | silencios reales MÁS CORTOS que un pulso |
| F | Silencio de 1 pulso que empieza a contratiempo | «violín» | 80 | silencio ≥1 pulso desalineado con el pulso |
| G | Melodía lenta con blancas y silencio de 2 pulsos | seno con decaimiento tipo piano | 60 | tempos lentos, colas largas |
| H | Melodía rápida en corcheas con silencio de 1 pulso | «flauta» | 140 | tempos rápidos |

Interpretación simulada: cada nota suena una fracción de lo escrito (articulación 0,85–0,95 en sostenidos; 0,45–0,55 en staccato; el decaimiento natural del timbre hace el resto), con ataque de ~10 ms, relajación de ~30–60 ms y desviación temporal humana pseudoaleatoria de ±12 ms con semilla fija (reproducible).

Cadena medida = la de `import_audio` sin sidecar: `AudioFileLoader.load` con el sidecar ausente (YIN + segmentación) y `bpm` declarado (sin sidecar no hay seguidor de pulso; se declara para aislar la política de huecos del error de tempo) e `instrumentId` cuando el caso tiene uno, y después `performanceToScore` con cada `gapPolicy`. Se lee la partitura resultante (ligaduras fundidas en una nota).

### Métricas (por caso y por política)

Posiciones en pulsos (negras) desde el compás 1. Tolerancia de ataque: ±0,25 pulso (semicorchea).

- **Altura:** % de notas emparejadas por ataque cuya altura MIDI coincide.
- **Ataques:** precisión, exhaustividad y F1 de ataques (emparejamiento uno a uno, voraz por cercanía).
- **Error de duración:** media de |duración escrita transcrita − duración escrita real| en pulsos, sobre notas emparejadas.
- **Silencios falsos:** silencios de la partitura transcrita entre la primera y la última nota que no se solapan al menos en un 50 % de su propia duración con un silencio real. Se cuentan y se suma su duración.
- **Silencios reales borrados:** silencios reales de los que la partitura transcrita conserva como silencio menos del 50 % de su duración. Se separan los de **≥ 1 pulso** y los de **< 1 pulso**.

### Criterio prefijado

- El defecto **`beat` se mantiene** si (a) no borra ningún silencio real de ≥ 1 pulso en ningún caso y (b) reduce el total de silencios falsos frente a `measured`.
- Si **otra política gana en las dos métricas** (menos silencios falsos y no más silencios reales ≥ 1 pulso borrados) **sin perder altura ni ataques**, se propone el cambio con la tabla. Cambiar el defecto es decisión de producto: queda como propuesta documentada, no se cambia en el código.
- Que `beat` borre silencios reales de **< 1 pulso** es su comportamiento declarado («conserva los de un pulso entero o más»); se mide y se documenta, pero no cuenta contra el criterio (a).
- Defectos confirmados con ejecución (altura errónea sistemática, ataque perdido sistemático, cuelgue, aviso falso) se corrigen en la raíz con prueba de regresión.

### Límites declarados de antemano

- Audio sintético ≠ grabación real: sin reverberación de sala, ruido de fondo, respiración real ni mezcla. La prueba con la canción real de Rosy sigue pendiente.
- Solo el camino **sin sidecar** (YIN monofónico). No se instalan ni miden Basic Pitch, Beat This! ni Demucs en esta VM.
- Tempo declarado: no se mide el error de tempo supuesto (120) ni el seguidor de pulso.

## 2. Resultados (medidos el 2026-12-24)

Reproducir: `npm run build && npm run bench:gaps` (8 casos × 3 políticas, ~6 s en esta VM de 1,5 CPU). Barrido exploratorio: `npm run bench:gaps -- --sweep`. Los WAV se generan en cada corrida (`-- --keep` los deja en `out/gap-bench/`); no se versiona ningún binario. El banco sellado corre además en la suite obligatoria como regresión (`scripts/gap-bench.test.mjs`).

### 2.1 Banco sellado, por caso y política (código final, con la corrección de §3)

| Caso | Política | Notas ref/trans | Altura | Ataques F1 | Err. duración (pulsos) | Silencios falsos (n / pulsos) | Reales ≥1 pulso borrados | Reales <1 pulso borrados |
|---|---|---|---|---|---|---|---|---|
| A escala en negras | measured | 8/8 | 100% | 100% | 0.000 | 0 / 0.00 | 0/0 | 0/0 |
| A escala en negras | beat | 8/8 | 100% | 100% | 0.000 | 0 / 0.00 | 0/0 | 0/0 |
| A escala en negras | legato | 8/8 | 100% | 100% | 0.000 | 0 / 0.00 | 0/0 | 0/0 |
| B ritmo variado | measured | 12/12 | 100% | 100% | 0.021 | 0 / 0.00 | 0/0 | 0/0 |
| B ritmo variado | beat | 12/12 | 100% | 100% | 0.000 | 0 / 0.00 | 0/0 | 0/0 |
| B ritmo variado | legato | 12/12 | 100% | 100% | 0.000 | 0 / 0.00 | 0/0 | 0/0 |
| C silencios de 1 y 2 pulsos | measured | 10/10 | 100% | 100% | 0.000 | 0 / 0.00 | 0/3 | 0/0 |
| C silencios de 1 y 2 pulsos | beat | 10/10 | 100% | 100% | 0.000 | 0 / 0.00 | 0/3 | 0/0 |
| C silencios de 1 y 2 pulsos | legato | 10/10 | 100% | 100% | 0.400 | 0 / 0.00 | 3/3 | 0/0 |
| D bajo pulsado con silencio | measured | 12/12 | 100% | 100% | 0.361 | 10 / 3.33 | 0/1 | 0/0 |
| D bajo pulsado con silencio | beat | 12/12 | 100% | 100% | 0.000 | 0 / 0.00 | 0/1 | 0/0 |
| D bajo pulsado con silencio | legato | 12/12 | 100% | 100% | 0.083 | 0 / 0.00 | 1/1 | 0/0 |
| E corcheas staccato | measured | 7/7 | 100% | 100% | 0.143 | 0 / 0.00 | 0/0 | 0/6 |
| E corcheas staccato | beat | 7/7 | 100% | 100% | 0.429 | 0 / 0.00 | 0/0 | 6/6 |
| E corcheas staccato | legato | 7/7 | 100% | 100% | 0.429 | 0 / 0.00 | 0/0 | 6/6 |
| F silencio a contratiempo | measured | 9/9 | 100% | 100% | 0.000 | 0 / 0.00 | 0/2 | 0/0 |
| F silencio a contratiempo | beat | 9/9 | 100% | 100% | 0.000 | 0 / 0.00 | 0/2 | 0/0 |
| F silencio a contratiempo | legato | 9/9 | 100% | 100% | 0.222 | 0 / 0.00 | 2/2 | 0/0 |
| G lenta, decaimiento de piano | measured | 6/6 | 100% | 100% | 0.000 | 0 / 0.00 | 0/1 | 0/0 |
| G lenta, decaimiento de piano | beat | 6/6 | 100% | 100% | 0.000 | 0 / 0.00 | 0/1 | 0/0 |
| G lenta, decaimiento de piano | legato | 6/6 | 100% | 100% | 0.333 | 0 / 0.00 | 1/1 | 0/0 |
| H rapida en corcheas | measured | 14/14 | 100% | 100% | 0.000 | 0 / 0.00 | 0/1 | 0/0 |
| H rapida en corcheas | beat | 14/14 | 100% | 100% | 0.000 | 0 / 0.00 | 0/1 | 0/0 |
| H rapida en corcheas | legato | 14/14 | 100% | 100% | 0.071 | 0 / 0.00 | 1/1 | 0/0 |

Totales (altura y error de duración ponderados por nota emparejada; F1 de ataques, media de casos):

| Política | Altura | Ataques F1 medio | Err. duración medio (pulsos) | Silencios falsos (n / pulsos) | Reales ≥1 pulso borrados | Reales <1 pulso borrados |
|---|---|---|---|---|---|---|
| measured | 100% | 100% | 0.072 | 10 / 3.33 | 0/8 | 0/6 |
| beat | 100% | 100% | 0.038 | 0 / 0.00 | 0/8 | 6/6 |
| legato | 100% | 100% | 0.167 | 0 / 0.00 | 8/8 | 6/6 |

Antes de la corrección de §3 la única fila distinta era **F / beat**: error de duración 0,111 pulsos y los dos silencios reales de un pulso conservados solo al 50 % (cuentan como «no borrados» por la regla del 50 %, pero quedaban escritos como silencio de corchea). Total de `beat` antes: error de duración 0,051.

### 2.2 Veredicto según el criterio prefijado

- (a) `beat` no borra ningún silencio real de ≥ 1 pulso: **0 de 8** (y tras la corrección los conserva enteros, 100 % de su duración, en todos los casos).
- (b) `beat` reduce los silencios falsos frente a `measured`: **0 frente a 10** (3,33 pulsos), todos en el bajo que decae (caso D), el fallo que motivó `beat`.
- Ninguna otra política gana en las dos métricas: `legato` empata en silencios falsos (0) pero borra **8 de 8** silencios reales de ≥ 1 pulso.

**El defecto `gapPolicy: "beat"` se mantiene.** No hay propuesta de cambio de defecto.

Coste de `beat` medido y declarado: borra los silencios reales **más cortos que un pulso** (caso E, corcheas staccato con silencio de corchea: 6 de 6, escritas como negras). Es su comportamiento documentado y no distingue un staccato de una nota que se apaga; para música staccato hay que pedir `measured` (que en E conserva los 6, aunque escribe las corcheas como tresillo de corchea con silencio).

Altura y ataques: **100 % en todos los casos y políticas** (la política de huecos no toca alturas ni ataques, y lo confirma la medida). Esto dice que el camino YIN + segmentación es exacto con audio sintético limpio y bpm declarado, no que lo sea con grabaciones reales (ver límites).

### 2.3 Barrido exploratorio (fuera de la regla sellada, diseñado tras ver 2.1)

Los 8 casos con articulación 0,3 / 0,5 / 0,7 (notas que se apagan mucho antes de lo escrito) y con desviación temporal de ±30 ms: 32 variantes. No entra en el veredicto; sirve para ver dónde se rompe cada política.

| Política | Altura | Ataques F1 | Err. duración (pulsos) | Silencios falsos (n / pulsos) | Reales ≥1 pulso borrados | Reales <1 pulso borrados |
|---|---|---|---|---|---|---|
| measured | 100% | 100% | 0.331 | 114 / 62.25 | 0/32 | 6/24 |
| beat (antes de §3) | 100% | 100% | 0.168 | 17 / 15.50 | 0/32 | 24/24 |
| beat (final) | 100% | 100% | 0.162 | 17 / 16.00 | 0/32 | 24/24 |
| legato | 100% | 100% | 0.202 | 0 / 0.00 | 27/32 | 24/24 |

- `beat` quita el 85 % de los silencios falsos de `measured` sin borrar ningún silencio real de ≥ 1 pulso.
- Lo que `beat` no arregla: notas **largas** (blancas, negras con puntillo) que se apagan antes de su último pulso dejan un silencio falso de un pulso o más (G, B y C con articulación 0,3–0,5). Con lo medido no se distingue de una pausa real; `legato` lo cierra, pero a costa de borrar 27 de 32 pausas reales. Mejora posible, no hecha: distinguir el apagado natural (decaimiento gradual) del corte del intérprete mirando la envolvente de nivel en el detector.
- `legato` solo conserva las pausas que, medidas, pasan de dos pulsos: la de G con articulación 0,3–0,7 y la de dos pulsos de C con articulación 0,3–0,5, donde la nota anterior se apaga pronto (por eso 27 y no 32).

## 3. Defecto confirmado y corregido

**`beat` recortaba a medio pulso un silencio real de un pulso que empieza a contratiempo.** Caso F: corchea en el tiempo 2, silencio de negra desde su «y», corchea en la «y» del 3. `beat` alargaba la corchea hasta el final de su pulso y el silencio de negra quedaba en silencio de corchea, contra lo que prometen la descripción de la herramienta y el README («se conservan los que ocupan un pulso entero o más»).

Corrección en la raíz (`packages/transcribe/src/gaps.ts`): si el hueco medido hasta el ataque siguiente es de un pulso o más, el alargamiento se detiene donde el hueco quedaría en un pulso; nunca lo baja de ahí. Los huecos de menos de un pulso se siguen cerrando como antes.

Regresión: `packages/transcribe/src/gaps.test.ts` («beat conserva entero un silencio de un pulso que empieza a contratiempo», que falla con el código anterior) y `scripts/gap-bench.test.mjs` (exige conservación del 100 % de cada silencio real ≥ 1 pulso con `beat` en el banco sellado; falla con el código anterior: `F silencio 1.5-2.5: expected 0.5 to be 1`).

Coste medido en el barrido: en B con articulación 0,3 (negra con puntillo que suena un 30 %) el silencio falso pasa de 2,5 a 3 pulsos, porque ese hueco largo ahora se conserva como pausa de un pulso en vez de media. A cambio F mejora en las cuatro variantes. Neto del barrido: error de duración 0,168 → 0,162; silencios falsos 15,5 → 16 pulsos (mismo número, 17).

Un falso positivo descartado durante la medida: el bajo eléctrico salía con 0 % de altura. Era el lector del banco, no el producto: la partitura guarda la altura **escrita** y el bajo eléctrico suena una octava por debajo de lo escrito (`transposition: '-P8'`). El banco compara ahora alturas sonantes (`soundingPitch`).

Sin avisos falsos: el único aviso emitido en el banco es el de «N notas alargadas», con recuentos coherentes con lo alargado.

## 4. Límites

- **Audio sintético ≠ grabación real.** Sin sala, ruido, respiración, mezcla, portamentos ni afinación imperfecta. El 100 % de altura y ataques aquí no predice el resultado con una grabación; la prueba con la canción real de Rosy sigue pendiente.
- **Solo el camino sin sidecar** (YIN). No se instalaron ni midieron Basic Pitch, Beat This! ni Demucs (no se instalan modelos pesados en esta VM). Con el sidecar, la política de huecos se aplica igual, pero las notas que le llegan son otras.
- **Tempo declarado** (`bpm`). Sin sidecar y sin `bpm` se supone 120; ese error no se ha medido aquí.
- Ocho casos, una semilla, 4/4. El 6/8 (pulso de negra con puntillo) solo está cubierto por las pruebas unitarias de `fillGaps`.
