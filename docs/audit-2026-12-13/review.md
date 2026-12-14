# Segunda revisión del mixer y el crawler

Partimos del commit `1ca7e7a`. Se lanzaron tres análisis independientes en contextos separados con acceso al mismo árbol de trabajo. Cada agente recibió dos preguntas, con un enfoque diferente. Después de las entregas iniciales hubo una ronda de objeciones y una revisión del código modificado por los tres agentes. El presupuesto previsto era de dos minutos por primera lectura y 75 segundos por revisión. El encargo autorizó implementar y comprobar mejoras. Las elecciones técnicas y las valoraciones de calidad siguen abiertas a evaluación.

## Q1. ¿Qué puede recomendar DJ Mix sobre una transición?

[Spotify Smart Reorder](https://newsroom.spotify.com/2026-02-25/smart-reorder-playlist-mixing/) organiza por BPM y tonalidad. [Spotify Mix](https://newsroom.spotify.com/2025-08-19/mix-your-favorite-playlists-seamlessly-by-adding-your-own-transitions/) permite ajustar la superposición con la forma de onda, pulso, volumen, ecualización y efectos. [Crossfader](https://wearecrossfader.co.uk/blog/how-to-dj-with-a-laptop-for-free/) enseña a alinear frases y revisar las rejillas de pulsos. DJ Mix solo prepara el orden y sugiere cruces. La descripción pública de Spotify no permite inferir sus umbrales internos de ajuste de tempo.

- **Revisión musical.** Dos ventanas de 12 segundos a 120 BPM en 4/4 admiten seis compases en el modelo. La sugerencia de 16 necesitaba 32 segundos. El agente escéptico reprodujo el caso. Ahora se sugieren cuatro compases y revisión manual. Una marca de fundido puede estar dentro de una frase o coincidir con una voz. Por eso se descartó tratarla como un límite físico garantizado. La preferencia en el orden es suave.
- **Segunda lectura.** Una secuencia con nueve posibles choques vocales obtenía 100 porque el cálculo presuponía cortes ya aplicados. Se mantiene riesgo de solapamiento incluso con un corte sugerido. Las mezclas largas con datos incompletos y los cambios de pulso a mitad o doble tiempo requieren revisión de oído. Se omiten consejos entre pistas separadas por episodios. La prueba de interfaz en Chrome a 365 × 720 abrió la lista de cruces y verificó 302 posiciones con un cliente simulado.

## Q2. ¿Cómo equilibrar continuidad y descubrimiento?

- **Revisión de descubrimiento.** Nueve coincidencias y diez extremos opuestos devolvían 19 canciones en Balanced. Con diez coincidencias desaparecían los diez extremos. La objeción musical fue que un contraste deliberado puede funcionar como puente. Se mantuvo esa posibilidad cuando hay afinidad con el grupo o con alguna referencia individual. Se descartó usar el tamaño de la lista como razón para aceptar extremos. Las pruebas cubren 0, 9, 10 y 11 coincidencias.
- **Cobertura.** En Deep dos artistas podían consumir diez consultas de álbumes. Se alternan artistas dentro de cada prioridad y cuentan también los intentos vacíos. El riesgo es dejar fuera un buen segundo álbum. Se evalúa junto con diversidad, coincidencias y cobertura. Un artista invitado sigue siendo una vía de exploración, pero ya no recibe automáticamente la prioridad del principal.
- **Objeción y réplica.** Con dos referencias opuestas, Tight premiaba el punto medio. Exigir además el centro del grupo podía vetar una referencia minoritaria. La segunda lectura comprobó que esto seguía afectando al orden de selección. Se usa la referencia individual más próxima para admisión, puntuación e informe en Tight. La prueba incluye proporciones de 1 a 1 hasta 10 a 1. Una referencia atípica puede ampliar los resultados.
- **Revisión escéptica.** Recuperar pistas de artistas ya conocidos domina la precisión global. Se añadieron aciertos de artistas ausentes de las diez referencias con igual número de posiciones por lista para el método de comparación. La cobertura de audio mostrada corresponde al resultado elegido.

## Comprobación adicional

Se utilizó el [mismo CSV y hash](follow-up.md) con las 226 listas restantes tras las primeras 18 por género. Cada lista pesa lo mismo. Hay canciones compartidas y distinta cantidad de listas por género. El adaptador simulado oculta los atributos directos hasta el enriquecimiento. Las relaciones entre artistas siguen derivándose del audio de todo el catálogo y la recuperación de atributos no falla. El comparador por audio puede ver todos los candidatos visitados. Diez referencias por lista, 20 puestos solicitados, tres rondas. Cada acierto exige el mismo ID de pista oculto.

| Modo | Precisión antes → después | Artistas por lista antes → después | Puestos cubiertos después | Aciertos de artistas nuevos frente a similitud de audio |
|---|---:|---:|---:|---:|
| Balanced | 18,32 → 18,41 % | 16,16 → 16,86 | 100 % | 113 frente a 90 en 2459 puestos |
| Tight | 19,23 → 20,20 % | 13,79 → 14,10 | 98,50 % | 106 frente a 74 en 1963 puestos |
| Deep Cuts | 16,17 → 16,11 % | 17,22 → 18,19 | 100 % | 119 frente a 99 en 2797 puestos |

[Resultados anteriores](reserve-before.json) y [actuales](reserve-after.json). Los cambios de precisión son descriptivos. El CSV carece de las marcas de fundido necesarias para probar los nuevos consejos. Las dos versiones de Auto dieron los mismos promedios en esta muestra. El 4,16 % de los cruces superó el 6 % de cambio tras ajustar mitad o doble tiempo, el 35,15 % quedó fuera de Camelot básico y el 1,68 % repitió artista principal.

Para repetir desde la raíz, usa la variable `csv` de la comprobación anterior. Ejecuta el mismo evaluador con ambos motores.

```sh
d=docs/audit-2026-12-13
base=$(mktemp -d)
mkdir -p "$base/$d" "$base/src"
cp "$d/catalog.cjs" "$base/$d/"
git show 1ca7e7a:src/core.js > "$base/src/core.js"
git show 1ca7e7a:src/crawler.js > "$base/src/crawler.js"
node "$base/$d/catalog.cjs" "$csv" reserve delayed
node "$d/catalog.cjs" "$csv" reserve delayed
```

## Límites de la valoración

La coincidencia con una playlist no mide cuánto le gustará el resultado a una persona. Falta comprobar en clientes reales la sincronización, la disponibilidad de atributos y la escucha comparativa con Smart Reorder. Para incluir el orden real en la prueba ciega de `evaluate.cjs`, añade al JSON de evaluación `smartOrder` con una permutación de los índices originales de `listeningTracks` desde cero. Si se omite, no se simula Smart Reorder. Se comprobó con un ejemplo local que se conserva cada índice y se rechazan permutaciones con duplicados. Mantén iguales los ajustes de reproducción y compara también las canciones que guardarías del crawler. El [soporte de Spotify](https://support.spotify.com/az-en/article/mixed-playlists/) advierte que con Spotify Connect las listas mezcladas pueden reproducirse como listas normales.
