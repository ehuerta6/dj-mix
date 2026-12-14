# Auditoría de DJ Mix y Seed Crawler · 13 de diciembre de 2026

> Esta auditoría describe la versión anterior. Consulta las [correcciones y pruebas posteriores](follow-up.md).

**Mixer 7/10. Crawler 5/10.** El primer problema que resolvería es la sobrescritura de cambios de orden en playlists compartidas. Para descubrimiento, empezaría por la exclusión de semillas y el comportamiento de Tight.

## Qué significan las notas

Son juicios de producto, redondeados al entero más próximo. Un 10 requiere resultados útiles para oyentes, integridad de datos, rendimiento con entradas diversas y evidencia independiente en clientes reales. No representan el porcentaje de mezclas buenas. Se evaluó el orden musical, sin pedir al motor que cambie las transiciones nativas.

| Criterio | Peso | Mixer | Crawler |
|---|---:|---:|---:|
| Resultado para el usuario | 40% | 8 | 5 |
| Integridad y recuperación de errores | 25% | 5 | 4 |
| Escala y eficiencia | 15% | 8 | 6 |
| Evidencia de calidad en uso real | 20% | 5 | 4 |
| Media ponderada | | 6.65 | 4.70 |

El mixer funciona bien en la prueba combinada de ritmo, tonalidad y variedad. El crawler usa un grafo musical y selección diversa, pero puede devolver material ya conocido o lejano al perfil solicitado. Hay más evidencia local del comportamiento del optimizador que de la cobertura del catálogo por red. La prueba anterior de «neo» acredita una versión previa del reordenamiento. No evalúa esta versión del motor o del crawler.

## Alcance y reproducción

Base Git `59825b0` más cambios locales, incluidos los archivos sin seguimiento. Huella SHA-1 del conjunto `9566c075656b4318b1e43092324a46717bba57b2`. Bundle `87418af10961ae1772c99459125f3b7a53bc7208`, idéntico al instalado en disco al cierre. No se verificó qué versión estaba cargada en memoria.

```sh
shasum src/* tests/* build.ts dj-mix.js | shasum
node --check dj-mix.js
npx --yes bun test
node docs/audit-2026-12-13/probes.cjs
```

Bun 1.4.5 dio 72 pruebas correctas, 457 aserciones. Hay 30 pruebas de motor, 33 de playlist y 9 de crawler. Node 26.8.2 recompiló una copia aislada idéntica al bundle. Los escenarios de [probes.cjs](probes.cjs) usan datos sintéticos y un adaptador simulado. No acceden a cuentas ni modifican playlists. Los tiempos dependen de la máquina, excluyen la red y no miden cuánto se bloquea la interfaz.

## Q1 · ¿Qué tan bueno es el orden musical?

Medí tres cosas por separado, sin usar la nota de fluidez del motor. Cada celda muestra **saltos de tempo / pares fuera de la regla armónica simple / repeticiones inmediatas de artista**. Un salto es una diferencia absoluta superior al 6% de la media geométrica de BPM, sin plegar octavas. La regla acepta el mismo número Camelot o números adyacentes con la misma letra, incluido 12↔1. Es más estricta que el motor. No identifica por sí sola cómo sonará una transición.

| Canciones sintéticas | Entrada | Orden ascendente por BPM | Auto con agrupación | Tiempo del motor |
|---:|---:|---:|---:|---:|
| 302 | 239 / 245 / 4 | 0 / 246 / 3 | 24 / 97 / 0 | 0.39 s |
| 1,000 | 813 / 808 / 13 | 0 / 831 / 9 | 91 / 298 / 0 | 1.01 s |
| 5,000 | 4,157 / 4,162 / 91 | 0 / 4,151 / 90 | 404 / 1,461 / 2 | 4.72 s |

Los tres resultados conservaron todos los índices. Cada tamaño usa una secuencia pseudoaleatoria determinista. Ordenar solo por BPM gana en tempo en este ejemplo, pero empeora la compatibilidad armónica respecto al mixer. En otro control con cuatro tempos intercalados, Auto redujo los saltos superiores al 10% con equivalencia de octavas de 47 a 3 y de 450 a 3. Los umbrales de estas dos pruebas son diferentes.

**M1 · Alta.** Journey cambia de comportamiento al superar 450 canciones. En el control de 125 BPM con tonalidad 8A, la energía original media de las diez últimas pistas fue 0.179 con 450 canciones, 0.990 con 451 y 0.990 con 600. Los tres órdenes puntuaron 99/100. El algoritmo por secciones elige perfiles locales según la pendiente. El puntaje de fluidez evalúa pares y no mide si se respetó el cierre. Ver [motor](../../src/core.js) líneas 1734–1768, 1847–1927 y 2186–2239. **Propuesta** medir el error sobre la curva global por separado y probar 449, 450, 451 y 600 con varios perfiles y semillas.

**M2 · Media.** Los empates de energía reciben rangos distintos por posición de entrada. La recomendación de beatmatch puede ser positiva incluso sin BPM (motor, líneas 527–534 y 2061–2074). El mapeador de PlaylistAPI inspeccionado en Spotify Desktop 1.3.13.2972 expone BPM y clave. No se pudo confirmar la cobertura de cues, actividad vocal y mixabilidad. [Extracción](../../src/extension.js) líneas 277–349. **Propuesta** rangos medios para empates, distinguir datos medidos de estimaciones y medir cobertura antes de confiar en los consejos de transición.

Para validar calidad percibida, comparar a ciegas Auto, el orden original y un orden por BPM en los mismos fragmentos con idéntica configuración de transiciones, registrando preferencia y fallos por género. [Spotify Research, ISMIR 2017](https://research.atspotify.com/publications/automatic-playlist-sequencing-and-transitions) separa secuenciación y transición y describe la evaluación de curadores. [El análisis de mezclas reales de ISMIR 2020](https://mir-aidj.github.io/djmix-analysis/) aporta una referencia para medir estructura y puntos de mezcla.

## Q2 · ¿Encuentra música nueva que encaja?

**C1 · Alta.** Tight en dos rondas, objetivo 30, sin incluir semillas, un álbum y un solo artista. Las pistas cercanas comparten el perfil de 124 BPM y energía 0.80. Las opuestas tienen 83 BPM, energía 0.08 y acústica 0.99. El filtro de [crawler.js](../../src/crawler.js) líneas 1271–1275 solo se adopta si sobreviven al menos diez candidatos. También acepta pistas con menos de tres características presentes.

| Afines disponibles | Devueltas | Opuestas | Afinidad media interna |
|---:|---:|---:|---:|
| 0 | 30 | 30 | 0.28 |
| 9 | 30 | 21 | 0.49 |
| 10 | 10 | 0 | 1.00 |
| 30 | 30 | 0 | 1.00 |

El caso extremo demuestra una discontinuidad, no su frecuencia en Spotify. **Propuesta** devolver menos canciones y avisar cuando falte evidencia. Ofrecer ampliar voluntariamente en Balanced.

**C2 · Alta.** Al desmarcar Include seed tracks, una lista de 60 canciones volvió a aportar las posiciones 51–60 como los diez únicos resultados. Solo las 50 primeras se incorporan al conjunto de exclusión (crawler, líneas 775–783 y 1265–1270). La muestra para aprender el perfil puede ser pequeña, pero la exclusión debe cubrir todos los identificadores, grabaciones equivalentes y semillas superpuestas.

**C3 · Alta.** El mismo dúo encontrado en populares y álbum puede contar dos veces como respaldo para explorar al invitado. Dos revisores reprodujeron la expansión. El contador recibe artistas sin identidad de grabación (crawler, líneas 466–480, 845, 1092, 1170, 1211–1217). Exigir evidencias por grabación distinta.

**C4 · Alta.** El [adaptador](../../src/crawler-adapter.js) líneas 11–12 y 394–416 devolvió un crédito con Producer y cero con Produced by o con la estructura creditsTrait.contributors.items observada en el código del cliente. El [test de integración](../../tests/crawler.test.js) líneas 529–567 no exige que los créditos hayan influido en el resultado. No se midió la frecuencia de esos formatos en respuestas reales. Los campos de disponibilidad también se pierden al normalizar. Probar contratos por versión, comprobar reproducibilidad en el mercado del usuario y mostrar qué fuentes contribuyeron.

**C5 · Media.** El adaptador usa pausas de 1 y 2 segundos en varias rutas y puede continuar por otra vía tras un 429 (líneas 50–89, 116–124). Para la Web API respetar [Retry-After y cuotas de Spotify](https://developer.spotify.com/documentation/web-api/concepts/rate-limits). Esa documentación no garantiza el comportamiento de Pathfinder. Medir peticiones, latencia p95 y resultados incompletos por ronda.

Para validar descubrimiento, reservar canciones de playlists autorizadas y comparar con populares del artista y vecinos por audio usando NDCG@20, precisión y cobertura. [El reto Million Playlist](https://www.aicrowd.com/challenges/spotify-million-playlist-dataset-challenge) evalúa la recuperación de música relevante. Complementarlo con evaluación humana de novedades que sí guardarían, diversidad de artistas, duplicados y disponibilidad. Una buena canción nueva puede no figurar entre las reservadas.

## Integridad compartida y prioridad

1. **Bloqueante para listas compartidas.** [playlist.js](../../src/playlist.js) líneas 136–158 intenta reparar dos veces una discrepancia de orden si se conserva el conjunto UID/URI. También se activa en listas con más de un movimiento. El [test de sincronización](../../tests/playlist.test.js) líneas 387–407 exige revertir un intercambio de dos pistas. La misma observación puede corresponder a una edición humana. Ante orden desconocido, detenerse y solicitar confirmación con el estado actualizado. Conservar la verificación por UID y las lecturas ante demora.
2. **Alta para copias y crawler.** [extension.js](../../src/extension.js) líneas 354–417, 493–516 y 603–641 ignora el false de verificación o registra la excepción sin advertir al usuario. Con AutoMix puede ordenar solo lo leído y mostrar éxito aunque falten canciones. Exigir coincidencia del contenido con multiplicidades y distinguir creación, mezcla parcial y resultado verificado.
3. Corregir C1–C4 y M1 antes de calibrar pesos. Un aumento del puntaje interno por sí solo no demuestra preferencia humana.

## Registro de contraste

Se utilizaron los tres puestos de análisis disponibles en paralelo y un cuarto revisor posterior. Mismo modelo, contextos iniciales separados, mismo código. No hay independencia estadística. Se aplicaron los roles pertinentes del AI Toolkit, una ronda de objeciones y una comprobación final. El árbol cambió durante la toma de muestras. Las huellas eac48d17 y ef7173cd tuvieron 70 y 71 pruebas correctas. Los cambios posteriores corrigieron pruebas. Se comprobó que src/ era idéntico a la captura final 9566c075 y se repitió la suite. Sin especificación formal nueva. Coordinación y síntesis por Codex.

| Registro | Evaluación inicial | Objeción y resolución |
|---|---|---|
| A1 · pr-reviewer, orden musical | 7 y 5 | Los resultados de Auto son favorables. Repetir Journey con agrupación activa mantuvo el fallo M1. |
| A2 · test-engineer, recuperación | 7.5 y 5 | Rellenar una lista escasa podría ser intencional. El salto de nueve a diez contradice una política uniforme de tamaño. Mantiene C1. |
| A3 · security-auditor, integración | 7 y 5 | Las alternativas permiten resultados incluso sin créditos. Se limita C4 a formatos reproducidos. La reparación puede ser razonable en una copia nueva bajo control exclusivo. |
| A4 · spec-reviewer, contraste final | Cambios requeridos | Amplió el riesgo de reparación a listas con varios movimientos y exigió separar inclusión activada de exclusión explícita. |

Las fuentes externas aportan criterios de evaluación. Ninguna certifica estas notas. Recomendaciones pendientes de aprobación. No se realizaron cambios de implementación, publicación ni operaciones sobre Spotify.
