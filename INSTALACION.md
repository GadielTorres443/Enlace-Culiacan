# Instalación y migración — Enlace Culiacán

## Requisitos
- **Node.js 22.13 o superior**. Funciona en Windows, Linux y macOS.
- **Un servidor PostgreSQL** (14 o superior). La app **no** guarda datos en archivos propios: se conecta a PostgreSQL con `DATABASE_URL`. Tres opciones:
  1. **Local sin instalar nada (desarrollo/pruebas en tu PC):** `npm run bd:local` levanta un PostgreSQL embebido en `%LOCALAPPDATA%\EnlaceCuliacan\postgres` (puerto 5432). Déjalo abierto mientras uses la app (`backend\iniciar.bat` lo hace solo).
  2. **Docker:** `docker compose up -d --build` (PostgreSQL + app).
  3. **Servidor externo / nube:** cualquier PostgreSQL; basta poner su URL en `DATABASE_URL`.
- Git (o copiar la carpeta del proyecto).

## Instalar
```
git clone <repositorio> enlace && cd enlace
npm run setup        # instala dependencias y compila el frontend (demo/dist)
```

## Configurar
Copia `.env.example` como `.env` y ajusta lo necesario. Todas las variables son opcionales en desarrollo.

| Variable | Defecto | Uso |
|---|---|---|
| `PORT` | `4000` | Puerto HTTP (frontend + API). |
| `DATABASE_URL` | PostgreSQL local de `bd:local` | `postgres://usuario:clave@servidor:5432/base`. **Es lo único que cambia al migrar de servidor.** |
| `DATABASE_SSL` | vacío | `1` valida el certificado; `no-verify` cifra sin validar (nubes). |
| `DATABASE_POOL_MAX` | `10` | Conexiones máximas. |
| `APP_TIMEZONE` | `America/Mazatlan` | Zona horaria de las fechas guardadas. |
| `BACKUP_DIR` | `data/respaldos` | Carpeta de respaldos. |
| `GOV_USER` / `GOV_PASS` | credenciales de evaluación | Panel de Administración. **Cambia `GOV_PASS` antes de producción.** |
| `APP_SECRET` | se genera y guarda en la BD | Clave para firmar códigos y huellas de INE. Si la defines, no la cambies después (invalida registros en curso). |
| `NODE_ENV` | vacío | En `production` los códigos **no** se imprimen en consola: exige correo/SMS reales. |
| `REGISTRO_VERIFICADO` | `1` | `0` desactiva el registro verificado de choferes (solo pruebas). |
| `EMAIL_MODE` | `auto` | `smtp`, `consola` o `auto` (SMTP si hay `SMTP_HOST`, si no consola). |
| `SMTP_HOST` `SMTP_PORT` `SMTP_SECURE` `SMTP_USER` `SMTP_PASS` `MAIL_FROM` | vacío | Cualquier proveedor SMTP (Gmail, Outlook, Brevo, Resend, SES…). |
| `SMS_MODE` | `auto` | `twilio`, `consola` o `auto`. |
| `TWILIO_ACCOUNT_SID` `TWILIO_AUTH_TOKEN` `TWILIO_FROM` / `TWILIO_MESSAGING_SERVICE_SID` | vacío | Envío de SMS con Twilio. Otro proveedor = nuevo adaptador en `backend/registro/canales.mjs`. |
| `GOV_VERIFY_MODE` | `simulado` | Validación de licencia e INE: `simulado` (**no es oficial**), `http` (servicio real) u `off`. |
| `LICENCIA_API_URL` `LICENCIA_API_KEY` `INE_API_URL` `INE_API_KEY` | vacío | Servicios reales de gobierno para el modo `http`. El contrato de respuesta (`{status:'verified'\|'not_found'}`) se ajusta en `backend/registro/verificacion.mjs`. |
| `VERIFY_ON_UNAVAILABLE` | `pending` | Si el servicio de gobierno no responde: `pending` (queda pendiente para el administrador) o `block`. |
| `VERIFY_TIMEOUT_MS` | `8000` | Tiempo máximo de espera al servicio de gobierno. |
| `ROUTING_ENGINE` | `publico` | Ruteo por calles: `publico` (servicio gratuito de FOSSGIS) o `valhalla` (motor propio, ver abajo). |
| `ROUTING_URL` | `http://localhost:8002` | Dirección del motor propio. En Docker Compose la app usa `http://valhalla:8002` (`ROUTING_URL_DOCKER`). |
| `ROUTING_CAR_COSTING` | `auto` | Perfil de los trayectos en vehículo: `auto` o `bus`. Las caminatas son siempre peatonales. |
| `ROUTING_FALLBACK` | `1` | Si el motor propio no responde, usa el servicio público; `0` lo desactiva. |
| `ROUTING_TIMEOUT_MS` | `5000` | Espera máxima por trayecto. |
| `ROUTING_CLOSURE_WIDTH_M` `ROUTING_CLOSURE_TRIM_M` `ROUTING_EXCLUDE_MAX_PERIMETER_M` | `14` `25` `9500` | Cómo se bloquea el tramo cerrado en el motor propio (ancho, extremos que se dejan libres, perímetro máximo que acepta Valhalla). |
| `CALLES_DIR` `CALLES_BBOX` `VALHALLA_PORT` | `data/calles` · área de Culiacán · `8002` | Datos y puerto del motor propio (ver `npm run calles:preparar`). |
| `TRUST_PROXY` | vacío | Cuántos proxies inversos propios hay delante (nginx, Caddy, Cloudflare): normalmente `1`. |
| `RETENTION_DAYS` | vacío (no borra) | Días que se conservan historial GPS, eventos y avisos. El borrado es definitivo. |
| `CORS_ORIGIN` | automático | Solo si el frontend se sirve desde otro dominio. |
| `VITE_API_BASE` / `VITE_API_PROXY` | vacío / `http://localhost:4000` | Solo apps empaquetadas / desarrollo de Vite. |

### Registro verificado de choferes
El chofer captura correo y teléfono, confirma un código enviado por correo y otro por SMS, y valida licencia e INE. Los códigos expiran a los 10 min, tienen 5 intentos, reenvío cada 30 s (máx. 4) y solo se guardan como huella (HMAC). La INE se guarda únicamente como huella + últimos 4 caracteres; nunca se escribe en bitácoras. En desarrollo (sin SMTP/Twilio) los códigos aparecen en la consola del servidor con la leyenda `SOLO DESARROLLO`. El administrador sigue aprobando a cada chofer.

## Arrancar
```
npm start            # http://localhost:4000/  (Windows: backend\iniciar.bat, que también levanta el PostgreSQL local)
```
Las migraciones de esquema (`backend/migrations/*.sql`) se aplican solas al arrancar y quedan registradas en `schema_migrations`.

Para dejarlo como servicio usa systemd, pm2 o el Programador de tareas. Para internet usa un proxy inverso con HTTPS y `TRUST_PROXY=1`; el túnel `cloudflared ... trycloudflare.com` es solo para demostraciones.

## Motor de calles propio (opcional)
Por defecto el trazo de rutas, los desvíos y las caminatas usan el servicio público gratuito de FOSSGIS: lento, con cola de una petición por segundo y sin poder bloquear calles. El motor propio (**Valhalla** con datos de OpenStreetMap) elimina la cola, permite **bloquear el tramo cerrado** en cada petición y usar el perfil de autobús. No cambia nada hasta que se active con `ROUTING_ENGINE=valhalla`; el servicio público queda como respaldo (`ROUTING_FALLBACK`).

Requisitos: Docker (con Compose) y ~2 GB de RAM libres; ~1 GB de disco para el extracto y los tiles. En Windows: Docker Desktop (en PowerShell como administrador: `wsl --install --no-distribution` y `winget install -e --id Docker.DockerDesktop`, luego reiniciar y abrir Docker Desktop una vez).
1. `npm run calles:preparar` descarga el extracto de México de Geofabrik (≈650 MB, una vez), lo recorta al área de Culiacán (`CALLES_BBOX`) con osmium (instalado o vía Docker) y deja `data/calles/culiacan.osm.pbf`.
2. `docker compose --profile calles up -d valhalla` (o `npm run calles:preparar -- --iniciar`). La primera vez construye los tiles (minutos); revisa `docker compose logs -f valhalla`. Está en el puerto local 8002.
3. `npm run calles:comparar` compara el motor con el servicio público sobre trayectos reales de las 47 rutas y guarda `auditoria/calles-comparacion.json`. `npm run calles:desvios` cierra tramos de rutas reales y compara el rodeo de ambos motores; `npm run calles:calidad` revisa el trazo GTFS contra las calles y sus sentidos. `node scripts/osm-cobertura.mjs` mide la cobertura de OSM (nombres, sentidos).
4. Para activarlo: `ROUTING_ENGINE=valhalla` en `.env` y reiniciar el servidor. `GET /api/health` con la sesión del panel muestra el motor activo y cuántas veces se usó el respaldo. Para volver atrás, quita la variable.

**Migrar a otro equipo:** copia el proyecto, `npm run setup`, `npm run calles:preparar` y levanta el perfil `calles`; no hay rutas fijas (todo sale de variables). **Actualizar datos de OSM:** `npm run calles:preparar -- --actualizar --iniciar` (reconstruye los tiles). Los datos son © colaboradores de OpenStreetMap (ODbL). Valhalla rechaza en una petición más de 10 000 m de perímetro de bloqueo; un cierre muy largo no se bloquea en el motor y se valida por solape como antes. Si un tramo cerrado bloquea también las calles que lo cruzan en el interior del cierre, es intencional (es conservador).

## Pruebas
`npm test` levanta un PostgreSQL desechable (puerto 55432) y borra sus bases al terminar; con `TEST_DATABASE_URL` usa un servidor existente.

## Respaldar y restaurar la base
- **Respaldar** (con el servidor encendido; conserva los últimos 14, formato `.ndjson.gz` sin necesitar `pg_dump`): `npm run backup` (Windows: `backend\respaldar.bat`). Prográmalo a diario.
- **Restaurar:** `npm run restore -- <archivo.ndjson.gz>` (a una base vacía) o con `--reemplazar` para sobrescribir. Los respaldos no incluyen sesiones de administración, registros en curso ni la clave interna: ejecuta `npm run clave` y guarda ese `APP_SECRET` junto al respaldo.
- **Docker:** el contenedor corre sin privilegios. Si el volumen `/data` viene de una versión anterior, ejecuta una vez `docker compose run --rm --no-deps --user root enlace chown -R node:node /data`.
- Para producción en la nube, activa además los respaldos nativos de tu proveedor PostgreSQL.

## Migrar de servidor
1. En el origen: `npm run backup` y copia el archivo más reciente.
2. En el destino: crea la base PostgreSQL vacía, instala el proyecto (`npm run setup`) y pon su URL en `DATABASE_URL`.
3. `npm run restore -- <archivo>`; después `npm start`.
(Si solo cambias de servidor sin mover datos, basta con `DATABASE_URL`.)

## Migrar datos desde la versión anterior (SQLite)
`npm run migrar:sqlite -- ruta/enlace_culiacan.db` (agrega `--reemplazar` si el destino ya tiene datos). **Haz antes una copia del `.db` junto con sus archivos `-wal` y `-shm`.**
