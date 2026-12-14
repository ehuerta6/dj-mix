# Comprobación posterior a la auditoría

> Resultados históricos del commit `1ca7e7a`. Para reproducir esta página utiliza esa revisión. Consulta la [segunda revisión y sus 226 listas](review.md).

Desde la raíz del proyecto se puede repetir la comprobación sin cuenta, cambios en Spotify ni datos privados.

```sh
node build.ts
node --check dj-mix.js
npx --yes bun test
node docs/audit-2026-12-13/probes.cjs
node docs/audit-2026-12-13/evaluate.cjs
```

## Integridad del orden

El simulador conserva cada pareja UID y URI, incluidos dos usuarios que agregaron Starships. En una inversión de 95 entradas, la séptima operación devolvió dos veces el estado de la cuarta. Se completaron los siete movimientos sin repetir escrituras y se verificó la restauración. También se simuló perder la respuesta del séptimo movimiento por tiempo de espera. Si se había aplicado, se confirmó por lectura sin reenviarlo. Si no se había aplicado, la operación quedó en pausa. Una orden ignorada permitió reanudar o volver al inicio tras confirmación. Una edición desconocida impidió seguir escribiendo. Estas pruebas reproducen hipótesis compatibles con la captura. La captura no permite identificar la causa concreta.

El cliente puede aceptar una edición entre lectura y escritura. No hay transacción atómica en esta integración. Los estados de recuperación solo existen en la sesión que los registró. Las copias se comprueban por secuencia completa de URI porque reciben UID nuevos. Un error puede dejar una copia que requiere revisión.

## Motor

Journey con 450, 451 y 600 entradas a 125 BPM y 8A terminó con energías medias de 0.178, 0.171 y 0.155 en las últimas diez canciones. Antes del cambio, las dos listas largas terminaban en torno a 0.99. Los empates reciben el rango medio. El ajuste del arco es cien veces uno menos el error absoluto medio entre rango de energía y objetivo, sobre las pistas mezclables con mediciones. Se omite cuando no hay variación o hay menos de tres mediciones. La calidad estimada de las transiciones se calcula aparte.

## Descubrimiento

Tight exige tres dimensiones de audio compartidas en un mismo grupo, sin contar el año, y afinidad de al menos 0.80. En los controles con 0, 9, 10 y 30 canciones afines de un solo artista devolvió 0, 3, 3 y 3 canciones. Ninguna opuesta pasó el filtro. Con 60 semillas excluidas no reapareció ninguna. Los tres formatos de créditos de la auditoría devolvieron el productor esperado.

La clasificación combina la relación en el grafo, el perfil del grupo y la proximidad a una referencia individual. El factor de popularidad usa (50 + popularidad) elevado a menos beta para limitar la ventaja de las canciones con valores cercanos a cero. La caché de similitud conserva el máximo por candidato y lo actualiza solo contra la pista recién elegida.

El ejemplo de evaluate.cjs reserva 24 canciones en un catálogo sintético de 12 artistas. Se usó para ajustar el algoritmo. No es una evaluación independiente ni una predicción de preferencias. La precisión divide los aciertos por las 20 posiciones solicitadas. NDCG premia los aciertos al inicio. La cobertura de artistas nuevos compara artistas principales con los de las semillas.

| Método | Aciertos de 20 | NDCG@20 | Artistas | Popularidad media |
|---|---:|---:|---:|---:|
| Populares de los artistas de referencia | 2 | 0.065 | 6 | 85.4 |
| Vecinos por audio | 15 | 0.826 | 10 | 62.6 |
| Balanced | 15 | 0.798 | 12 | 57.0 |
| Tight | 17 | 0.901 | 12 | 61.0 |
| Deep Cuts | 12 | 0.723 | 12 | 51.8 |

## Validación con 72 playlists reservadas

Usamos el [catálogo de TidyTuesday del 21 de enero de 2020](https://github.com/rfordatascience/tidytuesday/blob/main/data/2020/2020-01-21/readme.md). El CSV incluye 32 833 filas. Tras filtrar y deduplicar quedaron 28 351 grabaciones por ID. Se eligieron listas de 50 a 150 canciones distintas de pop, rap, rock, latin, R&B y EDM. Por género, ordenando el identificador de playlist por SHA-256, se usaron seis listas para desarrollo y las siguientes doce para validación. Pueden aparecer canciones compartidas entre listas. Cada lista pesa lo mismo en la media.

Para reproducir [los resultados](validation.json) se necesitan Node y Python 3.

```sh
csv=$(mktemp)
curl -fsSL https://raw.githubusercontent.com/rfordatascience/tidytuesday/main/data/2020/2020-01-21/spotify_songs.csv -o "$csv"
echo "9902920cfe4940f0914ebb6716801a42f7f19ac88fbd6693eaae7e2822b16845  $csv" | shasum -a 256 -c - &&
node docs/audit-2026-12-13/catalog.cjs "$csv" validation
```

| Orden | Saltos superiores al 6 % | Con mitad y doble tiempo | Artista consecutivo | Fuera de Camelot básico |
|---|---:|---:|---:|---:|
| CSV | 68.75 % | 65.12 % | 10.93 % | 80.34 % |
| BPM ascendente | 3.23 % | 3.23 % | 4.68 % | 80.90 % |
| Auto previo al ajuste de doble tiempo | 7.27 % | 4.60 % | 1.54 % | 34.74 % |
| Auto actual | 8.74 % | 4.44 % | 1.51 % | 34.80 % |

La comparación usa diferencia absoluta de tempo dividida por la media geométrica. Camelot básico acepta el mismo número o un vecino circular con la misma letra. El orden del CSV puede diferir del original en Spotify. El ajuste favorece coincidencias de pulso 2 a 1 y aumenta los cambios de BPM en bruto. Los metadatos no permiten confirmar que los golpes o las frases coincidan al escuchar.

Para el crawler, diez canciones de cada lista se dan como referencia. El resto queda oculto. Un acierto requiere el ID exacto de una canción oculta entre los 20 resultados solicitados. Se comparan tres rondas contra los mismos candidatos visitados por cada modo. Las variantes por popularidad y por audio excluyen las diez referencias. El catálogo carece de relaciones reales de artistas. Se aproximaron con los doce perfiles medios de audio más cercanos y se identificó a los artistas por nombre. No se usó la pertenencia a playlists para crear estas relaciones.

| Modo | Precisión a 20 | Por audio | Por popularidad | Artistas distintos | Cupos cubiertos |
|---|---:|---:|---:|---:|---:|
| Balanced | 16.32 % | 10.56 % | 3.33 % | 16.33 | 100 % |
| Tight | 16.88 % | 10.62 % | 3.47 % | 13.97 | 97.92 % |
| Deep Cuts | 14.86 % | 10.62 % | 3.26 % | 17.53 | 100 % |

La recuperación mide coincidencias con las listas reservadas. Una recomendación fuera de esas listas también podría gustar. Las cifras del crawler coincidieron con la versión anterior en este escenario de diez referencias disponibles. Las pruebas de integración cubren por separado las listas largas, las referencias inaccesibles y la lectura de atributos v2.

## Validación pendiente

Para repetir la comparación con material autorizado, pasa a evaluate.cjs la ruta de un JSON con seeds (pistas normalizadas), heldOut (URI reservadas), artists (mapa de URI a respuestas de getArtistGraph) y opcionalmente albums (mapa de URI a respuestas de getAlbumTracks). Evita incluir ediciones equivalentes de las pistas reservadas entre las semillas. La simulación mide llamadas al adaptador local. En el cliente, getDiagnostics registra solicitudes de catálogo y su latencia p95, excluyendo la cola y la descarga separada de atributos de audio.

Si el archivo contiene listeningTracks, la herramienta guarda tres órdenes aleatorios en sets.json y la correspondencia de métodos en key.json dentro de una carpeta local nueva. Compara pasajes de igual duración con la misma configuración de reproducción antes de abrir la clave. Registra preferencias, saltos y canciones que guardarías en listas de distintos géneros. La herramienta no reproduce ni publica canciones.

Las comprobaciones de interfaz usaron Chrome con Spicetify simulado. Al aplicar Auto, las 302 entradas quedaron en el orden previsto. Queda por verificar la sincronización del cliente real, la disponibilidad de sus consultas internas y la preferencia de oyentes.
