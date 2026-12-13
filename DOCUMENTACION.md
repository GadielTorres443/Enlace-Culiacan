# Documentación Técnica y Funcional — Enlace Culiacán

**Enlace Culiacán** es una plataforma web progresiva (PWA) de movilidad inteligente e inclusiva para el transporte público de **Culiacán, Sinaloa**. Integra las **47 rutas oficiales GTFS** (ordenadas de la A a la Z) y conecta en tiempo real tres experiencias dentro de una sola aplicación:

| # | Módulo | Para quién | Qué resuelve |
|---|---|---|---|
| 1 | **App del Pasajero** | Ciudadanía | Consultar rutas y unidades en vivo, planear viajes puerta a puerta con 0, 1 y 2 transbordos, recibir avisos de llegada/bajada y solicitar rampa ♿. |
| 2 | **App del Chofer / Operador** | Conductores | Registrarse, iniciar jornada, transmitir GPS optimizado, reportar incidencias, recibir solicitudes de rampa y pedir auxilio (SOS). |
| 3 | **Panel de Administración** | Autoridad de movilidad | Monitorear la flota, administrar paradas oficiales y operadores, **remapear rutas**, atender alertas y exportar reportes (CSV / GeoJSON / PDF). |

Por defecto la plataforma opera en **Modo Operación Real** (sin unidades simuladas). Existe un **Modo DEMO** temporal (apagado por defecto, en el submenú `⋮` del Panel de Administración) pensado solo para presentaciones.

> Documentos relacionados: [CONTEXTO.md](CONTEXTO.md) (todo lo cambiado hasta hoy), [auditoria/AUDITORIA_2026-12-12.md](auditoria/AUDITORIA_2026-12-12.md) (errores corregidos y pendientes), [PROPUESTA.md](PROPUESTA.md) (propuesta institucional) y `Resumen_Ejecutivo_Enlace_Culiacan.pdf` (resumen de 1 página para Gobierno).

---

## Contenido

1. [Guía rápida](#1-guía-rápida)
2. [Stack tecnológico](#2-stack-tecnológico)
3. [Estructura del proyecto](#3-estructura-del-proyecto-qué-hace-cada-archivo)
4. [Arquitectura y flujo de datos](#4-arquitectura-y-flujo-de-datos)
5. [Funcionalidad por módulo](#5-funcionalidad-detallada-por-módulo)
6. [Temas de color, modo oscuro y accesibilidad](#6-temas-de-color-modo-oscuro-y-accesibilidad)
7. [Ahorro de datos móviles y PWA](#7-ahorro-automático-de-datos-móviles-y-pwa)
8. [Referencia de la API](#8-referencia-de-endpoints-de-la-api)
9. [Base de datos PostgreSQL](#9-base-de-datos-postgresql)
10. [Preferencias guardadas en el navegador](#10-preferencias-guardadas-en-el-navegador)
11. [Instalación y ejecución](#11-instalación-y-ejecución)
12. [Guía para presentar la demo](#12-guía-para-presentar-la-demo)
13. [Seguridad y solución de problemas](#13-seguridad-y-solución-de-problemas)

---

## 1. Guía rápida

```powershell
npm run setup                      # una sola vez: dependencias + compilar frontend
npm start                          # sirve frontend + API en http://localhost:4000/
```

- **Apps en Vivo:** celular del Pasajero y celular del Chofer lado a lado.
- **Panel de Administración:** centro de control a pantalla completa.
- **Compartir en línea (temporal):** `npx --yes cloudflared tunnel --url http://localhost:4000` genera una URL pública `*.trycloudflare.com` que cambia cada vez y solo funciona mientras la computadora y el servidor estén encendidos.

---

## 2. Stack tecnológico

| Capa | Tecnología | Detalle |
|---|---|---|
| **Frontend** | React 18.3 + Vite 6 | SPA con *code-splitting* (`GovDashboard` se carga bajo demanda) y diseño adaptable (escritorio, tablet y móvil). |
| **Mapas** | Leaflet 1.9 | Tres capas: **Urbano** (Esri World Street Map), **Calles** (OpenStreetMap) y **Satélite** (Esri World Imagery). |
| **Iconografía** | Lucide React | Íconos vectoriales accesibles. |
| **Backend** | Node.js (`node:http`, `node:zlib`, `node:crypto`) + `pg` y `nodemailer` | Sirve API REST, SSE en tiempo real y el frontend compilado (`demo/dist`). |
| **Base de datos** | PostgreSQL (externa a la app, `DATABASE_URL`) | Migraciones SQL versionadas en `backend/migrations/`, aplicadas al arrancar. |
| **Servicios externos** | FOSSGIS OSM (`routed-foot`, `routed-car`; sustituible por un motor Valhalla propio, ver `INSTALACION.md`), Photon y Nominatim | Caminata peatonal real, ajuste de trazos a calles y geocodificación acotada a Culiacán. |
| **PWA / Offline** | Service Worker (`sw.js`) + `manifest.webmanifest` | Instalable en móvil; caché de recursos, fuentes y hasta **450 mosaicos** de mapa. |

---

## 3. Estructura del proyecto (qué hace cada archivo)

```text
FastCuliacan/
├── DOCUMENTACION.md                 # Esta guía completa del proyecto
├── PROPUESTA.md                     # Propuesta ejecutiva / institucional
├── Resumen_Ejecutivo_Enlace_Culiacan.pdf  # Resumen de 1 página para presentar a Gobierno
├── backend/
│   ├── package.json                 # Configuración ESM y script `npm start`
│   ├── conexion.mjs                 # Pool PostgreSQL, API `db.prepare().get/all/run` asíncrona y migraciones
│   ├── db.mjs                       # Arranque de la conexión y formateadores de filas
│   ├── migrations/                  # Migraciones SQL versionadas (0001 esquema, 0002 registro verificado y aire)
│   ├── registro/                    # Registro verificado: códigos, canales correo/SMS, adaptadores de licencia/INE, rutas
│   ├── respaldar.mjs, restaurar.mjs, migrar-sqlite.mjs, volcado.mjs  # Respaldo, restauración y migración desde SQLite
│   ├── tests/                       # Pruebas (`npm test`, PostgreSQL desechable)
│   ├── server.mjs                   # Servidor HTTP unificado: API REST, SSE por deltas, compresión Brotli/Gzip y estáticos
└── demo/
    ├── index.html                   # HTML base, metadatos PWA y carga de la fuente Plus Jakarta Sans
    ├── package.json                 # Dependencias y scripts de Vite (`dev`, `build`, `preview`)
    ├── vite.config.js               # Proxy `/api -> localhost:4000` y separación de chunks
    ├── public/
    │   ├── icon.svg                 # Ícono institucional (PWA y favicon)
    │   ├── manifest.webmanifest     # Manifiesto PWA (nombre, colores, orientación, ícono)
    │   └── sw.js                    # Service Worker (Network-First en HTML, Cache-First en assets, fuentes y mosaicos)
    └── src/
        ├── main.jsx                 # Punto de entrada React y registro del Service Worker en producción
        ├── index.css                # Sistema de diseño: variables de tema, 5 temas de Culiacán, modo oscuro, Alto Contraste AAA, responsive y print
        ├── App.jsx                  # Estado global, GPS real + precarga offline, SSE por deltas, selector de temas, accesibilidad y vistas
        ├── components/
        │   ├── PassengerApp.jsx     # App del pasajero: selector A–Z, planificador «¿A dónde vas?» y menú oculto de apariencia
        │   ├── DriverApp.jsx        # App del operador: registro, recuperación, espera y cabina en ruta (modo nocturno manual)
        │   ├── GovDashboard.jsx     # Panel de Administración (mapa, paradas, choferes, alertas, exportaciones y remapeo)
        │   ├── RouteRemapDrawer.jsx # Editor visual para remapear el trazo de una ruta y guardarlo en la base de datos
        │   ├── RouteDetourDrawer.jsx # Editor de desvíos: tramo cerrado + ruta alterna, motivo y vigencia
        │   ├── CityMap.jsx          # Motor de mapa Leaflet reutilizable (47 rutas, buses, calor, paradas, viaje, editor de trazo)
        │   ├── DraggableSheet.jsx   # Panel inferior deslizable para las apps móviles
        │   ├── RouteSearchSelect.jsx# Selector de rutas con búsqueda sin acentos (A–Z) y etiqueta «Actualizada»
        │   └── CuliacanBrandMark.jsx# Logotipo vectorial «Tres Ríos»; sus colores siguen el tema activo
        ├── data/
        │   ├── officialRoutes.json  # Geometría oficial GTFS de las 47 rutas (`ida`, `vuelta`, `waypoints`, `stops`, horarios)
        │   ├── culiacanRoutes.js    # Catálogo A–Z, lugares clave, ETA por calles, planificador 0/1/2 transbordos y `applyRouteOverrides`
        │   └── culiacanThemes.js    # Catálogo de los 5 temas de color de Culiacán y lectura del tema guardado
        ├── hooks/
        │   └── useDeviceLayout.js   # Detecta `mobile` (<768 px), `tablet` (<1160 px) o `desktop`
        └── utils/
            ├── api.js               # Cliente HTTP/SSE con caché en `sessionStorage` y manejo del token administrativo
            ├── offlineMapCache.js   # Descarga silenciosa del mapa de Culiacán al pedir ubicación (solo Pasajero y Operador)
            ├── routeEditorMath.js   # Cálculos del editor de rutas: puntos de control, distancia e inserción de puntos
            └── accessibility.js     # Voz (`SpeechSynthesis` en `es-MX`), timbre Web Audio y vibración háptica
```

---

## 4. Arquitectura y flujo de datos

1. **Un solo servidor en producción (`backend/server.mjs`, puerto `4000`):**
   - Sirve el frontend compilado desde `demo/dist` con compresión **Brotli** o **Gzip** y caché en memoria.
   - Atiende todas las rutas `/api/*` y mantiene un canal **Server-Sent Events** (`GET /api/events`) que sincroniza Pasajeros, Choferes y Panel de Administración.
2. **En desarrollo (`demo/vite.config.js`, puerto `5173`):** Vite recarga en caliente y redirige `/api/*` a `http://localhost:4000`.
3. **Sincronización por deltas:**
   - Al conectar, el cliente recibe una instantánea inicial (`event: state`).
   - Cada movimiento GPS emite `event: loc` (~184 B) solo a los clientes suscritos a esa ruta (y al Panel de Administración).
   - Altas, ediciones y cambios de rutas emiten `event: patch` (~350 B) en lugar de retransmitir toda la base.
4. **Rutas remapeadas:** el trazo guardado en `route_overrides` se aplica sobre el catálogo GTFS (`applyRouteOverrides`) y se propaga por SSE; Pasajero, Chofer y la detección de desvíos usan de inmediato la geometría nueva.

```mermaid
flowchart LR
  P["App del Pasajero"] -- "SSE + REST" --> S["server.mjs (puerto 4000)"]
  C["App del Chofer"] -- "GPS, alertas, SOS" --> S
  A["Panel de Administración"] -- "REST autenticado + SSE" --> S
  S <--> DB[("PostgreSQL")]
  S -- "calles y caminata" --> X["FOSSGIS · Photon · Nominatim"]
```

---

## 5. Funcionalidad detallada por módulo

### 5.1 Cabecera global y vistas (`App.jsx`)

- **Selector de vistas:**
  - **Apps en Vivo:** en escritorio muestra lado a lado el celular del **Pasajero** y el del **Chofer**; en móvil usa pestañas *Pasajero / Chofer* y una barra de navegación inferior.
  - **Panel de Administración:** se carga bajo demanda (`React.lazy`).
- **Botón `Temas`:** abre el selector de los 5 temas de color de Culiacán (ver [sección 6](#6-temas-de-color-modo-oscuro-y-accesibilidad)).
- **Botón `Accesibilidad`:** **Texto grande (A+)**, **Alto contraste AAA** y **Lectura por voz**; todo se guarda en `localStorage`.
- **Modo DEMO activo:** aparecen la insignia `DEMO` (con botón para salir) y el comparador de escenario **Sin Control / Con Enlace Culiacán**.

### 5.2 App del Pasajero (`PassengerApp.jsx`)

#### Vista inicial y selección de rutas
- Inicia en **«Seleccionar ruta (47)»**, sin ruta preseleccionada. Se dibujan las **47 rutas** en el mapa, **sin marcadores de bus** hasta elegir una ruta.
- Se puede elegir una ruta de tres maneras:
  1. Tocando cualquier línea de ruta en el mapa.
  2. Con las sugerencias **Rutas cerca de tu ubicación**.
  3. Con el selector superior de 3 pestañas: **Rutas A–Z** (buscador sin acentos, opción *Todas*, favoritas ★ y etiqueta **`Actualizada`** en rutas remapeadas), **Cerca** (rutas a ≤ 350 m / ≤ 650 m del GPS real) y **¿A dónde vas?**.
- **Menú oculto `⋮`** (junto al botón de voz), sección **Apariencia**: tira de 5 muestras de **Tema Culiacán** e interruptor de **Modo oscuro** del pasajero.
- **Rutas con trazo actualizado:** las rutas remapeadas desde el Panel de Administración aparecen en el resumen inicial (*«Rutas con trazo actualizado»*), en los selectores y con la insignia **`Trazo actualizado`** al seleccionarlas.

#### Ubicación GPS fija por permiso real
- Al abrir las apps se solicita la geolocalización (`navigator.geolocation.watchPosition`) y, **en ese mismo instante**, comienza la descarga silenciosa del mapa de Culiacán (`offlineMapCache.js`; **solo Pasajero y Operador**, el Panel de Administración no la usa).
- Al fijarse el GPS dentro de Culiacán también se guardan los mosaicos de detalle (zoom 14) de la zona del usuario.
- El pin azul y el radio de **2 km** quedan fijos en el GPS real: tocar el mapa **nunca** mueve la ubicación del usuario.
- La barra **«Ubicación GPS fija»** informa el estado (`±X m`, `Solicitando permiso GPS...`, `Permiso de ubicación bloqueado`, `GPS fuera de Culiacán`), el avance de *Mapa local de Culiacán guardado* y ofrece **Centrar** / **Activar GPS**.

#### Planificador puerta a puerta «¿A dónde vas?»
- Llega a **cualquier punto del área metropolitana** (radio ≤ 35 km del centro).
- **Origen y destino:** origen por defecto en el GPS real (editable) e intercambio con `⇅`; catálogo offline de **48 lugares clave**, todas las paradas de las 47 rutas y las paradas oficiales; búsqueda en línea acotada a Culiacán (`GET /api/geocode`); botón **Mapa** para elegir el destino tocando; **destinos recientes** (últimos 5).
- **Motor `planTripOptions`:** rutas **directas**, con **1** y con **2 transbordos** sobre un grafo de cruces reales (transbordos ≤ 220 m). Avisa cuando conviene caminar (< 300 m) o el destino queda fuera de Culiacán. Prioriza unidades activas y, con **Solo ♿**, las accesibles.
- **Ruteo por calles (`backend/ruteo.mjs`):** un solo punto de entrada (`ruteo.rutear`) con motor `publico` (FOSSGIS, con cola) o `valhalla` (propio, con bloqueo del tramo cerrado por petición); se elige con `ROUTING_ENGINE`.
- **Caminatas reales (`POST /api/trip-details`):** trazadas sobre banquetas con el perfil peatonal del motor de calles, con nombres reales de calles y esquinas.
- **Guía paso a paso:** cada paso es clickeable y enfoca el mapa; se dibujan tramos a pie (azul inicial, ámbar transbordo, verde final), tramos en camión con el color de la ruta y pines `A`, `S`, `⇄`, `B`, `★`.
- **«Avísame antes de bajar»:** vigila por GPS cada transbordo y la parada final (≤ 350 m) con timbre, vibración y voz.
- **Botón de bocina:** narra el itinerario completo o el tiempo de llegada de la unidad.

#### Seguimiento de unidades, accesibilidad y demanda
- **ETA por recorrido real (`computeRouteEta`):** sigue la geometría dirigida `Ida`/`Vuelta` con la velocidad real o estimada.
- **Campana de llegada:** timbre y voz cuando la unidad está a ≤ 3 min o ≤ 0.5 km.
- **Filtro `Solo ♿`** y **Solicitar rampa al chofer** (notificación prioritaria con tu ubicación y confirmación cuando el chofer acepta).
- **Estoy esperando aquí (+Demanda):** registra tu posición real en el mapa de calor del Panel de Administración (agrupa reportes dentro de 80 m).
- **Botón de capa de mapa:** alterna entre calles y **Satélite**.

### 5.3 App del Chofer / Operador (`DriverApp.jsx`)

#### Registro, recuperación y edición
- **Nuevo registro verificado (asistente de 5 pasos):** Contacto → código por correo → código por SMS → licencia e INE → unidad (incluye **aire acondicionado ❄**, por defecto el último elegido). Con `REGISTRO_VERIFICADO=0` se usa el formulario clásico:
- **Formulario clásico:** sin datos de relleno con **Nombre(s)**, **Apellido paterno** y **Apellido materno**, teléfono (mín. 7 dígitos), licencia estatal, número económico, placas, **ruta oficial asignada (A–Z)**, concesionario/alianza e interruptor de **Rampa de accesibilidad ♿**. El interruptor de **Aire acondicionado ❄** se puede cambiar en cualquier momento (en espera y durante el turno) y se muestra al pasajero y en el panel.
- **Ya estoy registrado:** recupera el perfil con **licencia estatal** o **número económico** (con verificación obligatoria de los últimos 4 dígitos del teléfono) sin duplicar registros.
- **Menú `⋮` en espera:** *Editar datos / unidad*, *Registrar nuevo operador* o *Cambiar de operador*.

#### Pantalla en espera (fuera de turno)
- Tarjeta del operador verificado (nombre, unidad, placas, licencia, ♿) y etiqueta **`Trazo actualizado`** si su ruta fue remapeada.
- Selección de ruta de la jornada y sentido (**Ida / Vuelta**) antes de **Iniciar Ruta**.
- Al terminar el turno, **resumen real**: duración, recorrido (km sobre el historial GPS del turno) y rampas ♿ atendidas.

#### Cabina activa en ruta
- **GPS inteligente:** `watchPosition` con filtro adaptativo (envía si avanzó ≥ 30 m o pasaron ≥ 15 s; detenido < 3 km/h, una vez cada 45 s) y *heartbeat* cada 60 s solo si no hubo reporte reciente.
- **Wake Lock:** mantiene la pantalla encendida durante la jornada.
- **Controles del mapa:** indicador GPS/Desvío, cambio rápido `Ida`/`Vuelta`, actualizar con GPS real, **modo nocturno de cabina** (botón luna/sol), capa de mapa y botón **Apagar** de **2 toques** (*Apagar → ¿Finalizar?*).
- **Modo nocturno:** inicia **siempre en claro** y se activa solo de forma manual; usa la misma paleta oscura del tema elegido.
- **Telemetría en vivo:** cronómetro del turno, velocidad (km/h) y próxima parada (oficial o GTFS) con distancia.
- **Alertas prioritarias:**
  - **Rampa solicitada ♿:** alerta visual, timbre, vibración, voz, pin del pasajero y botón **Confirmar asistencia**.
  - **Desvío de ruta:** el servidor lo detecta a > 350 m del trazo `Ida`/`Vuelta` vigente (incluye rutas remapeadas).
  - **Auxilio Vial (SOS):** protegido por **2 toques** (*Auxilio → ¿Enviar?*); envía coordenadas al Panel de Administración.
- **Radar de separación:** distancia y minutos respecto a otras unidades de la misma ruta; avisa empalmes (< 450–600 m).
- **Reportes de 1 toque:** *Tráfico*, *Llena*, *Desvío* y *Auxilio*, con enfriamiento de 4 s contra toques accidentales.

### 5.4 Panel de Administración (`GovDashboard.jsx`)

- **Acceso:** las acciones de escritura, borrado, remapeo y exportación requieren iniciar sesión (`POST /api/auth/login`; token en `sessionStorage`, válido 24 h). Las credenciales se configuran con `GOV_USER` y `GOV_PASS` (ver [sección 11](#11-instalación-y-ejecución)).
- **Mapa de control a pantalla completa:**
  - Selector A–Z de **Todas las rutas (47)** o de una ruta (unidades, horario, longitud).
  - Capas **Urbano**, **Calles** y **Satélite** siempre a máxima resolución (sin ahorro de datos).
  - Indicadores flotantes: unidades en ruta, unidades con rampa ♿ y padrón oficial.
- **Remapear ruta** (`RouteRemapDrawer.jsx`): editor visual para mover el trazo por otras calles y avenidas.
  - Buscador A–Z de las 47 rutas y conmutador de sentido `Ida` / `Vuelta`.
  - Herramientas **Mover**, **Agregar** y **Quitar** puntos de control.
  - **Ajuste a calles y avenidas** reales (`POST /api/routes/snap`) con interruptor.
  - **Deshacer / Rehacer**, **Restaurar** el trazo GTFS original y **Guardar ruta** (`PUT /api/routes/:id/geometry`).
  - Al guardar, el cambio llega por SSE a Pasajero y Chofer y se usa en la detección de desvíos.
- **Desvíos de ruta** (`RouteDetourDrawer.jsx`): botón **Desvíos (N)** junto a *Remapear ruta*. Sirve para publicar una ruta alterna cuando un tramo está cerrado por una obra o un evento; la ruta normal no se modifica.
  - Asistente de 3 pasos con indicador de avance (cada paso aparece cuando el anterior está listo, y el mapa se encuadra en lo que se trabaja): (1) elegir ruta y sentido y marcar el **tramo cerrado** con 2 clics sobre la línea de la ruta; (2) el **desvío**: botón **Sugerir ruta alterna** (2 o 3 alternativas por calles que evitan el cierre y vuelven a la ruta en su extremo final, con kilómetros y rodeo extra; se elige una, se usa y luego se puede ajustar) o trazarlo a mano tocando el mapa (se traza por calles reales con `POST /api/routes/snap`; los puntos se arrastran, se quitan con clic derecho, *Quitar último* o *Quitar todos*; el cálculo espera 0.3 s tras el último cambio y reutiliza los tramos ya calculados); (3) **motivo** (con atajos: obra, evento, bloqueo) y, de forma opcional, fecha de inicio y de fin (hora local).
  - El sentido elegido (Ida o Vuelta) se resalta en el mapa con línea llena y el otro queda rayado. El trazo entre cada par de puntos sigue las calles reales (el administrador decide por dónde pasa con sus puntos). El trazo **evita el tramo cerrado** (busca una alternativa por otra calle y, si no la hay, avisa cuántos metros siguen sobre el cierre y no deja publicar). Por defecto **ignora los sentidos de calle** para dar el camino más directo; la casilla *Respetar el sentido de las calles* usa el ruteo vehicular (puede dar rodeos); mientras se calcula se ve una guía punteada y, si el servicio de calles no responde, se avisa, no se deja una línea recta y se ofrece **Reintentar trazado**.
  - Interruptor **Publicar al guardar**. En la lista (los vigentes primero) se puede **activar / desactivar**, **ver en el mapa**, **editar el motivo y las fechas** y **eliminar** (con confirmación) cada desvío; para cambiar el trazo se crea uno nuevo. Estados: *En vigor*, *Programado*, *Vencido* y *Desactivado*; los vencidos hace más de 7 días ya no se listan.
  - **Pasajero:** ve la ruta normal, el **tramo cerrado en rojo** (pin ✕) y el **desvío en morado rayado** (pin ↪), con un aviso con el motivo y las fechas.
  - **Chofer:** si hay un desvío vigente, ve el aviso antes de iniciar la ruta y, ya en ruta, recibe en tiempo real (SSE) un aviso con tono y voz cuando se crea, cambia o termina un desvío; el aviso queda hasta tocar *Entendido*.
  - **Chofer real:** solo recibe datos reales del servidor (desvíos en vivo por SSE, aprobación, aire); los ejemplos del Modo DEMO del panel no se le mezclan.
  - **Modo DEMO:** muestra un desvío de ejemplo (marcado *Ejemplo*, solo en el navegador) y, en el Chofer de demostración, otro desvío llega 30 s después de iniciar la ruta.
- **Cajón lateral con 3 pestañas:**
  1. **Paradas:** asignar parada por zona (clic en un crucero → detecta rutas a 350 m o 600 m, selecciona rutas y publica la parada oficial); mapa de calor; aprobar o rechazar propuestas ciudadanas; editar o eliminar paradas.
  2. **Choferes:** estado de sincronización, buscador (nombre, unidad, placa, ruta, concesionario) y filtros *Todos / Activos / Pausa*; etiquetas **SOS**, **Fuera de ruta** y **Sin señal GPS** (a los 5 min sin señal; a los 15 min el servidor desconecta la unidad); acciones **Ver ruta**, **Activar / Pausar** y **Dar de baja**.
  3. **Alertas:** bitácora de registros, turnos, desvíos, empalmes, rampas, demanda y SOS.
- **Submenú `⋮`:**
  - **Apariencia:** tira de 5 temas de Culiacán e interruptor de **Modo oscuro** del panel.
  - **Exportar reportes oficiales:** padrón de operadores (CSV), paradas (CSV y GeoJSON), bitácora de alertas (CSV) e **Imprimir resumen (PDF)** con `window.print()`.
  - **Presentación (temporal): Modo DEMO** — simula unidades en las 47 rutas solo en memoria del navegador, sin escribir alertas simuladas en la base.

### 5.5 Mapa reutilizable (`CityMap.jsx`) y panel deslizable (`DraggableSheet.jsx`)

- **`CityMap.jsx`** administra capas independientes de Leaflet (rutas, calor, paradas oficiales, viaje, pasajero, buses y editor de trazo) para evitar redibujados.
  - Vista general: las 47 rutas clickeables, con realce y tooltip **«Trazo actualizado»** en rutas remapeadas.
  - Vista de una ruta: `Ida` sólida con halo, `Vuelta` punteada y paradas base.
  - Marcadores de bus con código, `♿` o `SOS`, color por estado y flecha según el rumbo.
  - En las apps móviles (`mini`) reduce el búfer de mosaicos y reutiliza los guardados en segundo plano; en el Panel de Administración renderiza sin restricciones.
  - En modo **Satélite** agrega la clase `fc-map-satellite` para no invertir los colores de la imagen aérea en modo oscuro.
- **`DraggableSheet.jsx`:** arrastre táctil y con ratón, toque rápido y teclado (`Enter`/`Espacio`) para colapsar el panel y ver el mapa completo con un resumen compacto.

---

## 6. Temas de color, modo oscuro y accesibilidad

### 6.1 Temas de color de Culiacán
El botón **`Temas`** del encabezado (y la tira de muestras dentro de `⋮ → Apariencia` del Pasajero y del Panel de Administración) cambia la paleta de **toda** la app, incluido el logotipo y el color de la barra del navegador móvil. El tema se guarda en `localStorage` y se aplica con `data-theme` en `<body>`.

| Tema (`id`) | Inspiración | Color principal |
|---|---|---|
| **Tierra Rojiza** (`terracota`, por defecto) | Escudo y ladrillo tradicional de Culiacán | `#822026` |
| **Tres Ríos** (`tres-rios`) | Confluencia de los ríos Humaya, Tamazula y Culiacán | `#14567b` |
| **Valle y Botánico** (`valle`) | Las Riberas, Jardín Botánico y valle agrícola | `#195e41` |
| **Atardecer de Lomita** (`atardecer`) | Cielo cobrizo visto desde La Lomita | `#963412` |
| **Puente Negro** (`puente-negro`) | Acero ferroviario histórico sobre el río | `#2e3b4c` |

Cada tema define su variante clara y su variante oscura. Los colores están en variables CSS (`--terra-*`, `--brand-*`, `--ivory`, `--white`, `--ink*`) dentro de `index.css`; los metadatos (nombre, subtítulo, muestras y `theme-color`) están en `demo/src/data/culiacanThemes.js`. Para agregar un tema basta con añadirlo a ese catálogo y crear sus dos bloques `body[data-theme='...']` en `index.css`.

### 6.2 Modo claro y modo oscuro
- **Todo inicia en modo claro por defecto.**
- **Modo oscuro** independiente por vista, desde menús ocultos `⋮ → Apariencia`:
  - **Panel de Administración** (clase `admin-dark`).
  - **App del Pasajero** (clase `passenger-dark`).
  - **App del Chofer:** botón luna/sol dentro de la cabina (clase `driver-night`, solo con turno activo).
- El mapa oscuro de calles reutiliza los mosaicos ya guardados con un filtro CSS (**0 KB extra**); la vista **Satélite** conserva sus colores reales.
- Cada modo oscuro toma sus colores del **tema activo** (por ejemplo, verde profundo con *Valle y Botánico*).

### 6.3 Accesibilidad
| Opción | Efecto |
|---|---|
| **Texto grande (A+)** | Aumenta ~19 % el tamaño base (`html.large-text`), por lo que escalan todos los textos y controles en `rem`. |
| **Alto contraste AAA** | Paleta negro/amarillo/blanco que tiene prioridad sobre cualquier tema y modo oscuro. |
| **Lectura por voz** | Síntesis `es-MX` de avisos, itinerarios y tiempos de llegada. |

Además: botones de gran tamaño en la cabina del chofer, confirmaciones de 2 toques para acciones críticas, etiquetas `aria-*` en controles, timbres y vibración para alertas.

---

## 7. Ahorro automático de datos móviles y PWA

El ahorro funciona de forma **automática y sin botones**, y aplica **únicamente a las apps de Pasajero y Operador** (el Panel de Administración no lo usa):

| Mecanismo | Dónde vive | Qué hace |
|---|---|---|
| **Descarga en segundo plano del mapa local** | `offlineMapCache.js`, `App.jsx`, `sw.js` | Al pedir permiso de ubicación descarga los mosaicos Esri de Culiacán (zoom 12–14 + zona real del GPS) en `enlace-culiacan-tiles-v3` (vigencia 14 días); después se sirven desde caché (~0 KB). |
| **Compresión Brotli / Gzip** | `server.mjs` | Comprime estáticos, JSON y exportaciones, con caché en memoria. |
| **SSE por deltas filtrados** | `server.mjs`, `api.js`, `App.jsx` | `loc` (~184 B) solo de las rutas visibles y `patch` (~350 B) en cambios; `PATCH /api/events/sub` cambia filtros sin reconectar. |
| **Pausa en segundo plano** | `App.jsx` | Detiene SSE cuando se minimiza la pestaña y reconecta al volver, salvo que el pasajero tenga un aviso pedido. |
| **Caché PWA** | `sw.js` | `enlace-culiacan-v7` (recursos), `enlace-culiacan-tiles-v3` (hasta **450** mosaicos, Cache-First) y `enlace-culiacan-fonts-v1`; HTML en Network-First para no mostrar versiones viejas; nunca cachea la API ni SSE. |
| **GPS adaptativo y respuesta compacta** | `DriverApp.jsx`, `api.js`, `server.mjs` | Filtra puntos estacionarios, heartbeat condicional y respuesta `?compact=1` (~40 B). |
| **Búsqueda local primero y caché de caminatas** | `PassengerApp.jsx`, `api.js` | Consulta el catálogo offline antes de `/api/geocode` y guarda `/api/trip-details` en `sessionStorage`. |

---

## 8. Referencia de endpoints de la API

Todas las rutas están en `backend/server.mjs`. «Auth Admin» significa que requiere el token `Bearer` del Panel de Administración. «Chofer o Admin» significa que acepta el token del propio operador (encabezado `X-Driver-Token`, emitido al registrarse o recuperar el perfil) o una sesión del panel.

**Validaciones del servidor:** `routeId` debe ser una de las 47 rutas oficiales (registro, perfil, turno y reportes de espera) y el código y nombre de la ruta salen del catálogo; los textos libres se limpian y recortan; las unidades fuera de turno no publican su posición (`lat`, `lng`, `heading` y `speedKmh` salen en `null` en lo público).

Las respuestas públicas (`/api/state`, `/api/events` y los avisos) no incluyen nombre completo, apellidos, teléfono ni licencia de los operadores; solo el nombre de pila, unidad, placas, ruta y estado en vivo.

| Método | Ruta | Auth Admin | Descripción |
|---|---|---|---|
| `GET` | `/api/health` | Opcional | Público: solo `{ok:true}`. Con sesión: motor de calles, clientes SSE y conteos de tablas. |
| `GET` | `/api/state` | No | Instantánea: `drivers`, `hotspots`, últimas 50 `alerts`, `routeOverrides` y `routeDetours`. |
| `GET` | `/api/events` | No | Flujo SSE (`?cid=&scope=all\|filtered&routes=&driverId=`). Emite `state`, `loc` y `patch`. |
| `PATCH` | `/api/events/sub` | No | Cambia el filtro de un cliente SSE y devuelve posiciones compactas activas. |
| `GET` | `/api/geocode?q=...` | No | Calles, colonias y lugares de Culiacán (Photon + Nominatim, caché 15 min). |
| `POST` | `/api/trip-details` | No | Caminatas peatonales reales y nombres de cruces/calles. |
| `POST` | `/api/routes/snap` | No | Ajusta un tramo a calles y avenidas reales (FOSSGIS). `profile` opcional: `car` (respeta sentidos de calle, por defecto) o `foot` (los ignora, camino más directo); permite retorno en los puntos intermedios. Con `avoid` (el tramo cerrado) rutea tramo a tramo y elige la alternativa que no lo recorra; devuelve `avoidsClosed` y `overlapKm`. |
| `POST` | `/api/auth/login` | No | Inicia sesión administrativa y genera token de 24 h. |
| `GET` | `/api/auth/me` | Opcional | Verifica la sesión vigente. |
| `POST` | `/api/auth/logout` | Opcional | Revoca la sesión actual. |
| `GET` | `/api/export/:file` | **Sí** | Descarga `drivers.csv`, `stops.csv`, `stops.geojson` o `alerts.csv`. |
| `PUT` / `PATCH` | `/api/routes/:id/geometry` | **Sí** | Guarda el trazo remapeado (`ida`, `vuelta`, `waypoints`, `kmIda`) en `route_overrides` y lo sincroniza por SSE. |
| `DELETE` | `/api/routes/:id/geometry` | **Sí** | Restaura la geometría GTFS original de la ruta. |
| `POST` | `/api/detours/suggest` | **Sí** | Sugiere hasta 3 desvíos por calles para un tramo cerrado (`routeId`, `direction`, `closed`, `profile`): prueba el rodeo directo, las calles paralelas de cada lado y un rodeo más amplio, y descarta los que recorren el cierre. Todas las consultas de trazado del panel van en una sola fila, espaciadas 1.1 s, porque el servicio público bloquea las ráfagas y devuelve `proposals` con `coords`, `waypoints`, `distanceKm` y `extraKm` (o `unavailable` si el servicio de calles no responde). |
| `POST` | `/api/routes/:id/detours` | **Sí** | Crea un desvío (`direction`, `reason`, `closed`, `detour`, `startsAt`, `endsAt`, `active`). Valida que el tramo cerrado siga la ruta, que el desvío empalme con sus extremos y que **no recorra el tramo cerrado** (más de 50 m). Emite el patch SSE `routeDetour` y registra una alerta. |
| `PATCH` | `/api/detours/:id` | **Sí** | Activa/desactiva o edita motivo y fechas; incrementa `version` para que los choferes vuelvan a recibir el aviso. |
| `DELETE` | `/api/detours/:id` | **Sí** | Elimina el desvío (patch SSE `deletedRouteDetourId`). |
| `GET` | `/api/drivers` | **Sí** | Lista completa del padrón de operadores (con datos personales). |
| `GET` | `/api/drivers/:id/profile` | Chofer o Admin | Perfil completo de un operador. |
| `GET` | `/api/registro/config` | No | Indica si el registro verificado está activo y el modo de verificación (simulado/real). |
| `POST` | `/api/registro/iniciar` · `/verificar` · `/reenviar` · `/documentos` | No (encabezado `X-Registro-Token`) | Pasos del registro: envía y valida códigos de correo y SMS (expiran, intentos y reenvíos limitados) y valida licencia e INE mediante el adaptador configurado. |
| `POST` | `/api/drivers` | No | Registra un operador (con registro verificado completo cuando está activo; valida licencia/unidad únicas) y devuelve su `driverToken`. Queda pendiente de aprobación. |
| `PATCH` | `/api/drivers/:id/ac` | Chofer o Admin | Activa o desactiva el aire acondicionado de la unidad. |
| `POST` | `/api/drivers/recover` | No | Recupera perfil por licencia o número económico **más** los últimos 4 dígitos del teléfono. Con registro verificado responde `202` y envía un código al celular registrado (o al correo si el SMS falla). |
| `POST` | `/api/drivers/recover/confirm` | No | `{recoveryId, code}`: emite un `driverToken` nuevo y desvincula el dispositivo anterior. |
| `PATCH` | `/api/drivers/:id` | Chofer o Admin | Actualiza datos personales, unidad, placas, ruta o accesibilidad. |
| `PATCH` | `/api/drivers/:id/location` | Chofer o Admin | Recibe GPS (solo en turno: fuera de turno responde `ignored` y no lo guarda ni lo publica), calcula rumbo, detecta desvío (> 350 m) y empalmes (< 450 m), guarda historial cada 25 s y emite `loc`. Soporta `?compact=1`. |
| `PATCH` | `/api/drivers/:id/heartbeat` | Chofer o Admin | Mantiene viva la señal sin mover coordenadas. |
| `GET` | `/api/drivers/:id/history` | Chofer o Admin | Hasta 120 puntos GPS recientes. |
| `PATCH` | `/api/drivers/:id/emergency` | Chofer o Admin | Activa o finaliza el **SOS**. |
| `PATCH` | `/api/drivers/:id/ramp` | No para solicitar; Chofer o Admin para confirmar | Registra solicitud de rampa ♿ (límite de 12/min por IP y 6 cada 5 min por teléfono) o confirma asistencia. |
| `PATCH` | `/api/drivers/:id/status` | Chofer o Admin | Inicia o finaliza turno y devuelve el resumen (`durationSec`, `distanceKm`, `rampsAssisted`). |
| `DELETE` | `/api/drivers/:id` | **Sí** | Da de baja a un operador y borra su historial GPS. |
| `POST` | `/api/hotspots/report` | No | Reporte ciudadano de espera (agrupa dentro de 80 m en la misma ruta). |
| `POST` | `/api/hotspots/official` | **Sí** | Crea una parada oficial para una o varias rutas. |
| `PATCH` | `/api/hotspots/:id/approve` | **Sí** | Aprueba una propuesta como parada oficial. |
| `PATCH` | `/api/hotspots/:id` | **Sí** | Edita nombre y rutas de una parada. |
| `DELETE` | `/api/hotspots/:id` | **Sí** | Rechaza una propuesta o elimina una parada. |
| `POST` | `/api/alerts` | No | Registra un aviso operativo (reporte rápido o solicitud de rampa). |

---

## 9. Base de datos PostgreSQL

La app se conecta a un servidor PostgreSQL con `DATABASE_URL` (por defecto el local de `npm run bd:local`). Para cambiar de servidor solo se cambia esa variable; ver [INSTALACION.md](INSTALACION.md). El esquema vive en `backend/migrations/*.sql` (control en la tabla `schema_migrations` con checksum) y se aplica solo al arrancar.

1. **`drivers`:** padrón y estado en vivo (nombre separado, teléfono, `license_number` y `unit_code` únicos, placa, concesionario, ruta, accesibilidad, `has_ac`, estado, posición, turno, `driver_token_hash`) y datos de verificación: `email`, `email_verified_at`, `phone_verified_at`, `ine_hash` (solo huella) y `ine_last4`, `license_check`, `ine_check`, `docs_check_mode` (simulado/real) y `docs_checked_at`.
2. **`strategic_stops`:** propuestas ciudadanas y paradas oficiales.
3. **`alerts`:** bitácora de incidencias.
4. **`gps_history`:** trazas GPS (≥ 25 s), con borrado en cascada al dar de baja al operador.
5. **`gov_sessions`:** sesiones del Panel de Administración.
6. **`route_overrides`:** trazos remapeados.
7. **`driver_registrations`:** registros en curso (huellas de códigos, intentos, reenvíos, caducidad); se purgan solas.
8. **`route_detours`:** desvíos de ruta (tramo cerrado y ruta alterna en JSON, motivo, vigencia en milisegundos, `active`, `version`); migración `0003_desvios_de_ruta.sql`.
9. **`app_secrets`:** clave interna generada si no se define `APP_SECRET`.

**Verificación de licencia e INE:** hoy opera el adaptador `simulado` (marcado «no oficial» en la interfaz). Para conectar el servicio real de gobierno: `GOV_VERIFY_MODE=http` más `LICENCIA_API_URL/KEY` e `INE_API_URL/KEY`, ajustando el contrato en `backend/registro/verificacion.mjs`. Correo y SMS usan adaptadores SMTP y Twilio (`backend/registro/canales.mjs`).

---

## 10. Preferencias guardadas en el navegador

| Clave | Almacén | Contenido |
|---|---|---|
| `enlace_culiacan_color_theme` | `localStorage` | Tema de color activo. |
| `enlace_culiacan_a11y_prefs` | `localStorage` | Texto grande, alto contraste y lectura por voz. |
| `enlace_culiacan_admin_dark` | `localStorage` | Modo oscuro del Panel de Administración. |
| `enlace_culiacan_passenger_dark` | `localStorage` | Modo oscuro de la App del Pasajero. |
| `enlace_culiacan_favorite_routes` | `localStorage` | Rutas favoritas del pasajero. |
| `enlace_culiacan_recent_dests` | `localStorage` | Últimos 5 destinos buscados. |
| `enlace_culiacan_device_driver_id` | `localStorage` | Operador vinculado a este dispositivo. |
| `enlace_culiacan_driver_auth` | `localStorage` | Token del operador vinculado (`{ id, token }`); sin él, el dispositivo se desvincula y el chofer debe recuperar su perfil. |
| Token administrativo y caché de `/api/trip-details` | `sessionStorage` | Sesión del panel (24 h) y caminatas ya calculadas. |

Para restablecer la apariencia, borra estas claves desde las herramientas del navegador o limpia los datos del sitio.

---

## 11. Instalación y ejecución

**Requisitos:** Node.js **v22.13 o superior** y un servidor PostgreSQL (el local se levanta con `npm run bd:local`). Ver [INSTALACION.md](INSTALACION.md).

### 1. Instalar dependencias del frontend (una sola vez)
```powershell
npm --prefix demo install
```

### 2. Producción unificada (recomendado: frontend + API en el puerto `4000`)
```powershell
npm --prefix demo run build
node backend/server.mjs
```
Abrir `http://localhost:4000/`. Después de cambiar código del frontend hay que volver a ejecutar `npm --prefix demo run build`.

### 3. Desarrollo con recarga en caliente
En dos terminales:
```powershell
# Terminal 1: API (requiere PostgreSQL: npm run bd:local)
node backend/server.mjs

# Terminal 2: Vite con proxy /api -> :4000
npm --prefix demo run dev
```
Abrir `http://localhost:5173/`.

### 4. URL pública temporal (para probar en celulares o mostrar a terceros)
Con el servidor corriendo en el puerto `4000`:
```powershell
npx --yes cloudflared tunnel --url http://localhost:4000
```
La URL `*.trycloudflare.com` aparece en la salida; cambia en cada ejecución y deja de funcionar al apagar el túnel o la computadora.

### Variables de entorno opcionales (`backend/server.mjs`)
| Variable | Valor por defecto | Uso |
|---|---|---|
| `PORT` | `4000` | Puerto HTTP del servidor unificado. |
| `GOV_USER` | `movilidad@culiacan.gob.mx` | Correo de acceso al Panel de Administración. |
| `GOV_PASS` | `EnlaceCLN2026` | Contraseña de acceso (**credencial de evaluación**; cámbiala antes de cualquier uso real). |
| `CORS_ORIGIN` | Automático según host/localhost | Restringe el origen CORS permitido en producción. |
| `DATABASE_URL`, `BACKUP_DIR`, `APP_SECRET`, `EMAIL_MODE`, `SMS_MODE`, `GOV_VERIFY_MODE`, `TRUST_PROXY`, `RETENTION_DAYS`, `VITE_API_BASE` | Ver `.env.example` | Instalación, respaldos y migración: ver [INSTALACION.md](INSTALACION.md). |

Ejemplo: `$env:GOV_PASS = 'UnaClaveSegura'; node backend/server.mjs`

---

## 12. Guía para presentar la demo

Recorrido sugerido de 4 a 5 minutos:

1. **Apps en Vivo (valor ciudadano):** en el Pasajero muestra las 47 rutas, **¿A dónde vas?** con transbordos y el mapa local sin consumo extra de datos. En **Temas** y **Accesibilidad** enseña los colores de Culiacán, **Texto grande (A+)**, **Alto contraste AAA** y **Lectura por voz**.
2. **Chofer ↔ Pasajero:** en el Chofer pulsa **Iniciar Ruta**; en el Pasajero elige esa ruta y pulsa **Solicitar rampa al chofer ♿** para ver la alerta en tiempo real. Apaga la unidad al terminar (**Apagar → ¿Finalizar?**).
3. **Panel de Administración (control de Gobierno):** activa `⋮ → Presentación → Modo DEMO` para ver las 47 rutas con unidades simuladas; abre **Remapear ruta**, inicia sesión, mueve un tramo y guarda; regresa a **Apps en Vivo** para mostrar la insignia **Trazo actualizado**.
4. **Cierre:** `⋮ → Exportar reportes oficiales` (CSV, GeoJSON y PDF) y propuesta de **piloto sin costo en 1 o 2 rutas** (ver [PROPUESTA.md](PROPUESTA.md)).

Antes de presentar: ejecuta `npm --prefix demo run build`, enciende el servidor, desactiva el Modo DEMO si vas a mostrar datos reales y, si usas el túnel, comparte la URL recién generada.

---

## 13. Seguridad y solución de problemas

### Buenas prácticas de seguridad
- Cambia `GOV_PASS` (y `GOV_USER`) antes de exponer la plataforma fuera de una demo.
- La API pública (sin token) no expone acciones administrativas: escritura de paradas, remapeo, borrado de operadores y exportaciones exigen sesión.
- El GPS del chofer solo se transmite mientras la jornada está activa.
- El túnel de Cloudflare expone toda la aplicación a internet; apágalo cuando no se necesite.
- No subas `.env` ni respaldos de la base a repositorios: contienen credenciales y datos de operadores. `.dockerignore` ya excluye `_respaldo*`, `_respaldos_bd` y `*.db` de la imagen.
- Los CSV exportados neutralizan fórmulas (`=`, `+`, `-`, `@`) que lleguen en avisos públicos.
- Detrás de un proxy inverso define `TRUST_PROXY` con el número de proxies propios (normalmente `1`); sin él todos los usuarios comparten IP y los límites de intentos se vuelven globales.
- Define `APP_SECRET` en `.env` y consérvalo con los respaldos: sin él, al restaurar en otro servidor no se detectan INE duplicados.
- Las migraciones se comparan por huella sin importar CRLF/LF (`.gitattributes` fija LF en `*.sql`): nunca edites una migración ya aplicada, crea otra.
- Auditoría y pruebas con el teléfono: [auditoria/AUDITORIA_2026-12-12.md](auditoria/AUDITORIA_2026-12-12.md) y [auditoria/pruebas-movil-2026-12-12.md](auditoria/pruebas-movil-2026-12-12.md).
- En producción define `NODE_ENV=production` (los códigos de verificación nunca se imprimen) y configura SMTP/SMS reales.

### Problemas frecuentes
| Síntoma | Causa probable | Solución |
|---|---|---|
| La página no carga en `localhost:4000` | El servidor no está encendido (por ejemplo, tras reiniciar el equipo). | Ejecuta `node backend/server.mjs`. |
| Se ve una versión vieja tras cambiar código | Falta recompilar o el Service Worker conserva recursos. | Ejecuta `npm --prefix demo run build` y recarga con `Ctrl + F5`. |
| El enlace `trycloudflare.com` dejó de funcionar | El túnel se cerró o cambió de URL. | Reinicia el túnel y comparte la nueva URL. |
| Aparece modo oscuro o un tema que no esperabas | Preferencia guardada en `localStorage`. | Usa `⋮ → Apariencia` / **Temas**, o limpia los datos del sitio. |
| `Alto contraste` ignora los temas | Es intencional: prioriza la legibilidad AAA. | Desactívalo en **Accesibilidad** para volver al tema. |
| El pasajero no ve su ubicación | Permiso de GPS bloqueado o ubicación fuera de Culiacán. | Permite la ubicación en el navegador y toca **Centrar / Activar GPS**. |
| «Sin señal GPS» en una unidad | Sin reportes por más de 5 min (a los 15 min se desconecta sola). | Verifica la conexión del chofer y que la jornada siga activa. |
| `ECONNREFUSED` al arrancar | PostgreSQL no está encendido. | Ejecuta `npm run bd:local` (o usa `backend\iniciar.bat`). |
