# Contexto del proyecto · Enlace Culiacán

Resumen de **todo lo cambiado o agregado hasta el 12 de diciembre de 2026**, ordenado por tema. Sirve para retomar el proyecto sin leer el historial de git. El detalle técnico vive en [DOCUMENTACION.md](DOCUMENTACION.md); la instalación en [INSTALACION.md](INSTALACION.md); la auditoría de errores en [auditoria/AUDITORIA_2026-12-12.md](auditoria/AUDITORIA_2026-12-12.md).

## Qué es

Plataforma web progresiva (PWA) de movilidad para el transporte público de Culiacán, Sinaloa, con las **47 rutas oficiales GTFS**. Tres apps sobre un mismo servidor:

| App | Dirección | Para quién |
|---|---|---|
| Pasajero | `/pasajero` | Ver unidades en vivo, planear viajes, recibir avisos, pedir rampa ♿ |
| Chofer | `/chofer` | Registrarse, iniciar jornada, transmitir GPS, reportar, pedir auxilio (SOS) |
| Administración | `/admin` | Monitorear, aprobar choferes, remapear rutas, publicar desvíos, reportes y exportaciones |

La raíz `/` muestra Pasajero y Chofer lado a lado para presentar. El **Modo DEMO** (apagado por defecto, visible y señalado) simula unidades y un desvío de ejemplo solo en el navegador; sin él todo es real.

Stack: React 18 + Vite 6 + Leaflet (frontend), Node.js sin framework (`node:http`) con SSE para tiempo real, PostgreSQL con migraciones, Docker opcional.

## Línea de tiempo

### 10 de diciembre · Base, seguridad y apps del Pasajero y del Chofer
- Primer guardado tras una revisión de seguridad; pruebas de la API y corrección de errores del servidor (URL mal formada, cuerpo inválido, 413, bloqueo de recuperación).
- **Privacidad:** la ubicación de quien pide rampa solo llega a su chofer y al administrador; sin coordenadas en nombres ni alertas; política de contenido (CSP) y cabeceras de seguridad.
- Pasajero y Chofer como **apps independientes** (`/pasajero`, `/chofer`) y aviso de rampa confirmada entre dispositivos; iconos PNG, URL de API configurable (`VITE_API_BASE`) y respaldo de la base.
- **Modo DEMO en el Chofer** (simulación local, interruptor en Ajustes e indicador); se quitó el botón de modo oscuro del mapa del Chofer (queda en Ajustes).
- Pantalla completa en teléfono con *safe areas*; mapa inicial del Pasajero con las rutas cercanas destacadas.
- Accesibilidad y uso real: áreas táctiles de 44/48 px, texto mínimo de 12 px, menos movimiento, controles del mapa sin encimarse, «1 minuto» en singular y «Llegando».
- Avisos de rampa y de conexión, errores en español, SOS simulado en DEMO; en el Panel, acceso antes de ver datos o exportar y alertas con fecha.
- **Aviso de llegada configurable** (en pantalla, sonido y notificación del teléfono).
- **Mala señal:** app precargada, última foto guardada, antigüedad de posiciones, cola de envíos del Chofer y GPS con reintentos.
- **Aprobación de choferes** por el administrador, límites por dispositivo, deduplicación de avisos y marca de «sin verificar»; un registro nuevo queda pendiente y no puede iniciar ruta hasta ser aprobado.
- **Reportes del administrador** por rango de fechas con exportación CSV (empalmes, desvíos, pérdidas de señal, rampas, demanda, SOS).
- Chofer: insignia según aprobación y contador de envíos pendientes. Pasajero: botón **Recibir notificación** (solo a 500 m de la ruta elegida) en lugar de la campana.

### 11 de diciembre · Portabilidad, PostgreSQL y registro verificado
- **Portabilidad:** variables de entorno con `.env` (`.env.example`), scripts npm multiplataforma (`setup`, `build`, `start`, `backup`, `restore`, `test`, `bd:local`, `migrar:sqlite`), **Dockerfile y docker-compose** (app + PostgreSQL) e [INSTALACION.md](INSTALACION.md).
- **Base de datos PostgreSQL** (sustituye a SQLite): `DATABASE_URL`, migraciones SQL versionadas en `backend/migrations/` aplicadas al arrancar (tabla `schema_migrations` con huella), respaldo y restauración lógicos (`npm run backup` / `restore`, últimas 14 copias), migración desde la base SQLite anterior y PostgreSQL local de desarrollo (`npm run bd:local`).
- **Registro verificado del Chofer** (asistente de 5 pasos): correo con código → SMS con código → licencia e INE → datos de la unidad. Los códigos de 6 dígitos vencen a los 10 min, con límite de intentos y reenvíos, y solo se guardan como huella HMAC; la clave de elector no se guarda (solo huella y últimos 4). Correo por SMTP y SMS por Twilio mediante adaptadores (`backend/registro/`); validación de licencia e INE por adaptador: hoy **simulada y marcada como no oficial** (`GOV_VERIFY_MODE=simulado`), lista para conectar un servicio real por HTTP. Con `REGISTRO_VERIFICADO=0` se usa el formulario clásico.
- **Aire acondicionado ❄** de la unidad: se registra, el operador lo cambia en cualquier momento y es dato público; visible en Chofer, Pasajero y Administración.
- Pasajero: aviso de llegada por **distancia de calle**, panel que vuelve al inicio, estados de aviso en alto contraste y sin conexión, un solo botón de GPS y textos que no se cortan en pantallas angostas.

### 12 de diciembre · Errores visuales, Ajustes, Desvíos y auditoría
- **Corrección de errores visuales** de la auditoría visual (carpeta `_auditoria_visual`, ignorada por git).
- **Ajustes con submenús tipo acordeón** en Pasajero, Chofer y Administración.
- **Desvíos de ruta:** el administrador marca el **tramo cerrado** (en rojo, sobre el trazo de la ruta) y la **ruta alterna** (morada) con motivo y vigencia opcional; el trazo sigue las calles reales, evita el tramo cerrado e ignora los sentidos de calle salvo que se pida respetarlos; el botón **Sugerir ruta alterna** propone 2 o 3 alternativas (`POST /api/detours/suggest`); el asistente es de 3 pasos y se puede editar motivo y fechas de un desvío existente; se resalta el sentido elegido (Ida o Vuelta). El Pasajero ve el cierre y el desvío con aviso; el Chofer recibe un aviso con tono y voz en tiempo real al crearse, cambiar o terminar. Migración `0003_desvios_de_ruta.sql`, endpoints `POST /api/routes/:id/detours`, `POST /api/detours/suggest` y `PATCH|DELETE /api/detours/:id`, pruebas en `desvios.test.mjs`.
- **Auditoría de errores** (este documento y [auditoria/AUDITORIA_2026-12-12.md](auditoria/AUDITORIA_2026-12-12.md)): 11 fallos graves corregidos y 21 pendientes listados con causa y mejora. Resumen de lo corregido:
  - Los límites de «1 hora» ya no se olvidan bajo carga.
  - Los CSV neutralizan fórmulas (`=`, `+`, `-`, `@`).
  - Un chofer **fuera de turno** ya no publica su posición (ni en `/api/state` ni por SSE) y el servidor ignora el GPS que mande.
  - La ruta debe ser oficial en registro, perfil, turno y reportes de espera; el código y nombre de ruta salen del catálogo; los textos libres se recortan.
  - Pedir rampa tiene límite por IP y por teléfono; la nota del SOS se limpia y acota.
  - Suscripciones SSE y bloqueos de recuperación con tope de memoria.
  - Las migraciones son independientes de CRLF/LF (`.gitattributes`).
  - Docker ya no copia los respaldos de la base; `.env` es opcional en `docker-compose.yml`.
  - Si otro teléfono recupera un perfil, el Chofer anterior queda desvinculado y lo ve.

- **Chofer con datos reales (revisado de punta a punta):** el Chofer real recibe del servidor los desvíos publicados por el Administrador (aviso antes de iniciar la ruta y, ya en ruta, por SSE al crear, editar, desactivar o borrar; tramo cerrado en rojo y desvío en el mapa), además de la aprobación del registro y el aire acondicionado. Corregido: con el Modo DEMO del panel encendido en el mismo navegador, los desvíos y unidades de ejemplo ya no se mezclan con la app real del Chofer (solo ve lo real; los ejemplos viven únicamente en el Modo DEMO propio del Chofer y en el Pasajero/Panel, señalados). Prueba nueva: el flujo SSE completo de un desvío en `desvios.test.mjs`.

## Estructura de la carpeta

| Ruta | Contenido |
|---|---|
| `backend/server.mjs` | API REST, SSE, autenticación, reglas del servicio y archivos estáticos |
| `backend/db.mjs` · `conexion.mjs` · `env.mjs` | Formateo de filas, conexión PostgreSQL con migraciones y lectura de `.env` |
| `backend/registro/` | Registro verificado: rutas, correo/SMS, validación de documentos, huellas |
| `backend/reports.mjs` · `volcado.mjs` · `respaldar.mjs` · `restaurar.mjs` · `migrar-sqlite.mjs` | Reportes, respaldos y migración |
| `backend/migrations/` | `0001` esquema base · `0002` registro verificado y aire · `0003` desvíos · `0004` sesiones con huella |
| `backend/tests/` | Pruebas (`npm test`, sobre un PostgreSQL desechable): API, aprobación, aire, desvíos, registro, reportes, respaldo y auditoría |
| `demo/src/` | Frontend: `App.jsx`, `components/`, `utils/`, `data/` (47 rutas oficiales), `hooks/` |
| `scripts/` | PostgreSQL local de desarrollo; datos de calles (`calles-preparar`, `calles-comparar`, `osm-cobertura`) |
| `auditoria/` | Informe de errores (corregidos y pendientes) |
| `Dockerfile` · `docker-compose.yml` · `.env.example` · `INSTALACION.md` | Despliegue |
| `PROPUESTA.md` y PDFs | Propuesta institucional y resumen ejecutivo |

### 12 de diciembre · Datos de calles y motor propio (preparado, apagado por defecto)
- Informe [auditoria/CALLES_Culiacan.md](auditoria/CALLES_Culiacan.md): la base de calles será OpenStreetMap; INEGI sirve para contrastar; no se encontraron calles publicadas por el IMPLAN (pendiente pedirlas).
- `backend/ruteo.mjs` unifica el ruteo (trazo, desvíos, caminatas) con dos motores: `publico` (por defecto) y `valhalla` (propio, `ROUTING_ENGINE=valhalla`), con respaldo al servicio público. Con Valhalla el tramo cerrado se bloquea en la petición.
- `docker-compose.yml` ahora tiene el servicio opcional `valhalla` (perfil `calles`); scripts `npm run calles:preparar` (descarga y recorta Culiacán), `calles:comparar` y `scripts/osm-cobertura.mjs`. Instrucciones en [INSTALACION.md](INSTALACION.md).
- **Estado:** motor propio **activo** en el equipo de desarrollo (`ROUTING_ENGINE=valhalla` en `.env`, contenedor `valhalla` en el puerto 8002). Pruebas: 11 ms de mediana contra 193 ms del público; evita el tramo cerrado en 11 de 12 casos (el público, 1 de 12); trazos GTFS a < 5 m de una calle ([auditoria/](auditoria/)). **Volver atrás:** borrar `ROUTING_ENGINE` del `.env` y reiniciar el servidor (`GET /api/health` con sesión del panel muestra el motor activo). Pendiente: calles del IMPLAN y revisar el cierre en R004.

### 12 de diciembre · Pruebas con el teléfono real
- Informe [auditoria/pruebas-movil-2026-12-12.md](auditoria/pruebas-movil-2026-12-12.md): 12 fallos graves y 34 medianos o leves corregidos; de los 21 pendientes de la auditoría solo quedan las credenciales del administrador.
- Nuevo: recuperar perfil exige un código al celular registrado (`backend/registro/recuperar.mjs`, `RecoverCode.jsx`); `backend/retencion.mjs` (apagado sin `RETENTION_DAYS`); `backend/disyuntor.mjs` para servicios externos; `npm run clave`; migración `0004`.
- `TRUST_PROXY` ahora es el **número** de proxies propios.

## Cómo correrlo

```powershell
npm run setup        # una sola vez: dependencias y compilación
npm run bd:local     # PostgreSQL local (en otra terminal), o define DATABASE_URL
npm start            # http://localhost:4000
npm test             # 87 pruebas
npm --prefix demo run build
```

## Reglas del proyecto

- Compilar el frontend tras cada cambio (`npm --prefix demo run build`) y correr las pruebas.
- El **Modo DEMO** debe seguir visible y señalado; lo real nunca se mezcla con lo simulado.
- El proyecto debe seguir siendo **portable**: sin rutas fijas, todo por variables de entorno, migraciones versionadas (nunca editar una ya aplicada: crear otra).
- Commits pequeños y locales.

## Pendientes conocidos

- **Credenciales por defecto del administrador** (`GOV_USER` / `GOV_PASS`, la tarea «Completar credenciales de evaluación»): se cambian al final, antes de cualquier uso fuera de una demo.
- La validación de licencia e INE es **simulada** hasta contar con el convenio y la documentación del servicio oficial.
- Decidir `RETENTION_DAYS`: la limpieza de historial, eventos y avisos existe, pero está apagada porque borra en definitiva.
- **Segundo plano en Android:** Chrome se congela cerca de 1 minuto después de salir de la app. El aviso de llegada necesita push desde el servidor, y el GPS del Chofer con el teléfono guardado, una app nativa.
