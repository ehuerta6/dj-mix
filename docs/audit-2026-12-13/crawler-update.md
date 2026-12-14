# Crawler · 14 de diciembre de 2026

Comparamos el motor de `d165051` con esta versión. Usamos el [catálogo y la partición de la revisión anterior](review.md). Cada prueba entrega diez semillas y oculta el resto de la playlist. Las consultas al catálogo son simuladas, los atributos de audio llegan después y la relación entre artistas se aproxima con sus perfiles de audio. Esta prueba mide recuperación de canciones conocidas. No mide preferencia del oyente, latencia de Spotify ni disponibilidad de datos en una cuenta concreta. Estas particiones ya se usaron en revisiones anteriores.

El diseño separa la búsqueda de candidatos de la selección final, como en [Two-stage Model for Automatic Playlist Continuation](https://www.cs.toronto.edu/~mvolkovs/recsys2018_challenge.pdf). La evaluación sigue la idea de [continuación de playlists de Spotify](https://research.atspotify.com/publications/recsys-challenge-2018-automatic-music-playlist-continuation). Los límites de consulta y los pesos se eligieron para esta extensión.

## Recuperación en 226 listas de reserva

La precisión indica qué fracción de las primeras 20 propuestas estaba en la parte oculta. nDCG premia los aciertos tempranos. El presupuesto adicional para discos de artistas semilla mejoró ambas métricas y redujo la variedad. En Tight bajaron de 106 a 98 los aciertos de artistas ausentes de las semillas. En Balanced subieron de 113 a 115 y en Deep Cuts bajaron de 119 a 115.

| Modo | Precisión antes → después | nDCG antes → después | Artistas distintos por lista |
| --- | --- | --- | --- |
| Balanced | 18.41% → 19.49% | 0.2472 → 0.2599 | 16.86 → 16.18 |
| Tight | 20.20% → 20.73% | 0.2605 → 0.2682 | 14.10 → 13.75 |
| Deep Cuts | 16.11% → 17.46% | 0.2228 → 0.2389 | 18.19 → 17.52 |

## Cantidad en 36 listas de desarrollo

Contamos pedidos completos, sin incluir las semillas ni aceptar duplicados de URI. El último dato incluye las listas incompletas. Tight mantiene el umbral de audio y puede agotar los candidatos, en especial al pedir 150 canciones.

| Modo | 50 antes → después | 150 antes → después | Fracción media entregada al pedir 150 |
| --- | --- | --- | --- |
| Balanced | 36 → 36 | 1 → 35 | 99.78% |
| Tight | 32 → 35 | 0 → 7 | 74.93% |
| Deep Cuts | 36 → 36 | 8 → 36 | 100% |

Para reproducir, usa el evaluador actual en ambos casos, cambiando solo el código del motor en una copia de trabajo independiente. Los campos `-target` miden la cantidad total. La precisión se calcula siempre sobre los primeros 20 resultados.

```sh
node docs/audit-2026-12-13/catalog.cjs .scratch/spotify_songs.csv reserve delayed
node docs/audit-2026-12-13/catalog.cjs .scratch/spotify_songs.csv development delayed 50
node docs/audit-2026-12-13/catalog.cjs .scratch/spotify_songs.csv development delayed 150
```
