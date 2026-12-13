# Datos precisos de las calles de Culiacán — informe y recomendación

Fecha: 2026-12-12. Estado: **solo investigación y prototipo de medición; el ruteo en producción no se tocó.**

## 1. Situación actual

El servidor depende de `routing.openstreetmap.de` (FOSSGIS), un servicio público gratuito:

- `backend/server.mjs` ~L1131-1230: cola de una petición por segundo (`OSRM_GAP_MS`), tope de 20 en cola, timeout de 5 s. Se usa en el trazo/remapeo y en los desvíos (`osrmCandidates`, `snapAvoidingClosed`).
- `backend/server.mjs` ~L250: caminatas peatonales (`routed-foot`) en `/api/trip-details`.
- Nominatim y Photon (geocodificación) son otro servicio externo aparte.

Problemas de raíz: límite de uso (se satura), latencia de red, **no se pueden bloquear calles** (por eso el código prueba alternativas y mide solapamiento con el tramo cerrado) y los sentidos de calle no se pueden configurar por petición.

## 2. Fuentes de datos

| Fuente | Qué es | Pros | Contras |
|---|---|---|---|
| **OpenStreetMap** (extracto) | Red vial colaborativa. Geofabrik publica México completo (~620-650 MB, [descarga](https://download.geofabrik.de/north-america/mexico.html)); BBBike permite [recortar](https://extract.bbbike.org/extract.html) un polígono propio (Culiacán serían pocos MB). | Gratis, licencia ODbL, se puede corregir uno mismo, trae sentidos, nombres, velocidades, giros, y lo consumen directamente todos los motores de ruteo. | Calidad desigual por zona; hay que medirla (ver §4). |
| **INEGI Red Nacional de Caminos (RNC)** | Red oficial, edición anual (la 2024 existe, ~2.4 GB el Shapefile nacional, [metadatos](http://geoportal.conabio.gob.mx/metadatos/doc/html/rvrnc24gw.html); [API de ruteo INEGI](https://www.inegi.org.mx/servicios/Ruteo/Default.html)). | Oficial, buena para comparar y detectar vacíos. | Pensada para carreteras y vialidades principales: la cobertura de calles locales y los sentidos no están garantizados; no es un grafo listo para ruteo urbano; hay que filtrar a Culiacán. |
| **IMPLAN Culiacán / datos abiertos** | No encontré un conjunto de calles de Culiacán publicado (otros IMPLAN, como Morelia, sí publican capas). | Podría ser el más detallado localmente. | Hay que solicitarlo directamente al IMPLAN; no es verificable desde aquí. |
| Google/Here/Mapbox (pago) | APIs comerciales. | Buena calidad y tráfico. | Costo por uso, términos que limitan almacenar y bloquear calles. No encaja con el objetivo. |

**Conclusión:** la mejor base es **OSM**; INEGI/IMPLAN sirven como referencia para medir y corregir, no como grafo de ruteo.

## 3. Motor de ruteo propio (autoalojado)

Los tres motores leen el mismo extracto OSM. Comparación para este proyecto ([comparativas](https://www.pistack.xyz/posts/2026-04-25-graphhopper-vs-osrm-vs-valhalla-self-hosted-routing-engines-guide-2026/), cifras de RAM de blogs que no coinciden entre sí; a escala de una ciudad todos caben de sobra):

| | OSRM | Valhalla | GraphHopper |
|---|---|---|---|
| Cambio respecto a lo que ya se usa | **Mínimo**: la API es la misma que ya consume `server.mjs`; solo cambia la URL. | Cambiar a su API JSON. | Cambiar a su API. |
| Bloquear una calle o tramo en cada petición | No por petición (hay que reconstruir los datos, o bloquear con `exclude`/clases). | **Sí**: `exclude_polygons`/`exclude_locations` por petición. | **Sí**: `custom_model` con áreas bloqueadas por petición. |
| Perfil de autobús | Sí, con un perfil Lua propio. | Perfil `bus` incluido. | Perfiles personalizados. |
| Velocidad | La más rápida. | Rápida, tiles. | Rápida (Java). |
| Docker | Imágenes oficiales. | Imágenes oficiales. | Imagen oficial. |

**Recomendación: Valhalla** (si el bloqueo de tramos por petición es prioritario, que es el caso de los desvíos). Si se prefiere cero cambios de código y el bloqueo se resuelve por otro camino, OSRM. Para solo caminatas peatonales, OSRM o Valhalla con perfil peatonal funcionan igual.

La integración debe quedar detrás de variables de entorno, sin rutas fijas, por ejemplo:

- `ROUTING_URL_CAR`, `ROUTING_URL_FOOT` (si no están definidas se usa el servicio público actual: así nada se rompe en equipos sin el motor).
- `ROUTING_GAP_MS` (0 con motor propio; la cola de 1 petición/s solo aplica al público).

Se añadiría un servicio al `docker-compose.yml` (que ya tiene `db` y `enlace`): contenedor del motor con un volumen para el extracto y un script `npm run calles:actualizar` que descargue el extracto de Culiacán, regenere los datos y reinicie solo ese contenedor.

## 4. Cómo medir y mejorar la calidad

Prototipo incluido: `scripts/osm-cobertura.mjs` (solo lectura, configurable con `OSM_BBOX`, `OVERPASS_URL`, `OSM_SALIDA`). Consulta Overpass y calcula, por clase de vía, tramos, kilómetros, % con nombre, con sentido, con velocidad.

Primer resultado (prueba en el centro, zona de ~6×6 km, 2026-12-12):

- **4 290 tramos, ~1 005 km** de red vial.
- **86.6 % de los km tienen nombre**. Vías principales/secundarias: casi 100 % con nombre y velocidad; calles residenciales: ~85 % con nombre (2 013 de 2 380), pero solo ~22 % con sentido explícito (522) — muchas serán de doble sentido, y eso hay que verificarlo.
- La consulta del área urbana completa falló por saturación de Overpass (502), lo que también muestra por qué conviene un extracto local. El script ya reintenta; con extracto local no hay ese problema.

Plan de calidad (en orden):

1. **Cobertura geométrica:** comparar la red OSM con las imágenes satelitales (OSM lo permite) y con la RNC de INEGI; los tramos de INEGI sin equivalente en OSM (a menos de ~25 m) son candidatos a vacíos.
2. **Sentidos:** revisar las calles `residential` sin etiqueta de sentido en las zonas por donde pasan las rutas de camión; las que realmente son de un solo sentido se corrigen en OSM.
3. **Nombres:** listar los tramos sin nombre en zonas por donde pasan rutas y completarlos.
4. **Contra la verdad de campo:** las 47 rutas GTFS ya son una verificación excelente: calcular qué fracción del trazo oficial queda a menos de ~15 m de una calle OSM; lo que no se acople son vacíos o errores de trazo.
5. Las correcciones se hacen en OSM (beneficia a todos y vuelve en el siguiente extracto) o, si hace falta rapidez, en una capa de parches propia aplicada al extracto antes de generar el grafo.

## 5. Requisitos, costos y riesgos

- **Hardware:** un extracto de ciudad cabe en un contenedor con ~1-2 GB de RAM y < 1 GB de disco; la preparación inicial parte de ~600 MB si se baja México completo desde Geofabrik (se recorta una vez). Corre en el mismo equipo del servidor actual.
- **Costo:** $0 (datos ODbL, motores de código abierto). Exige atribución «© colaboradores de OpenStreetMap».
- **Dependencia nueva:** Docker. Hoy no está instalado en esta computadora (se comprobó), pero el proyecto ya incluye `Dockerfile` y `docker-compose.yml`; sin Docker también se puede ejecutar el motor como binario, pero es menos portable.
- **Riesgos:** (a) calidad desigual de OSM fuera del centro; se mitiga con las medidas de §4. (b) Mantener el extracto al día; se mitiga con un comando de actualización. (c) Cambiar de OSRM a Valhalla toca el código del trazo y los desvíos; se mitiga con la variable de entorno y dejando el servicio público como respaldo. (d) Los motores públicos no deben usarse como respaldo a escala.

## 6. Pasos propuestos (cada uno reversible)

1. Instalar Docker y levantar el motor con el extracto de Culiacán, en paralelo (no cambia producción).
2. Correr la medición de cobertura sobre el extracto local y el contraste con las rutas GTFS e INEGI; entregar el mapa de vacíos.
3. Adaptar `server.mjs` para leer `ROUTING_URL_*` y probar con las rutas existentes (lado a lado con el servicio público).
4. Con la aprobación de Angel, activar el motor propio y retirar la cola de 1 petición/s.
5. Cargar a Valhalla el bloqueo del tramo cerrado por petición y simplificar `snapAvoidingClosed`.

## 7. Preguntas pendientes para Angel

- ¿Se puede instalar Docker en el equipo del servidor (o hay otro equipo/VPS)?
- ¿Prefieren el motor con bloqueo por petición (Valhalla) aunque implique cambiar la API, o el cambio mínimo (OSRM)?
- ¿Hay contacto con el IMPLAN Culiacán para pedir su capa de calles?
