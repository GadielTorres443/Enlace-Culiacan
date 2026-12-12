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
| `TRUST_PROXY` | vacío | `1` si hay proxy inverso (nginx, Caddy, Cloudflare). |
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

## Pruebas
`npm test` levanta un PostgreSQL desechable (puerto 55432) y borra sus bases al terminar; con `TEST_DATABASE_URL` usa un servidor existente.

## Respaldar y restaurar la base
- **Respaldar** (con el servidor encendido; conserva los últimos 14, formato `.ndjson.gz` sin necesitar `pg_dump`): `npm run backup` (Windows: `backend\respaldar.bat`). Prográmalo a diario.
- **Restaurar:** `npm run restore -- <archivo.ndjson.gz>` (a una base vacía) o con `--reemplazar` para sobrescribir. Los respaldos no incluyen sesiones de administración ni registros en curso.
- Para producción en la nube, activa además los respaldos nativos de tu proveedor PostgreSQL.

## Migrar de servidor
1. En el origen: `npm run backup` y copia el archivo más reciente.
2. En el destino: crea la base PostgreSQL vacía, instala el proyecto (`npm run setup`) y pon su URL en `DATABASE_URL`.
3. `npm run restore -- <archivo>`; después `npm start`.
(Si solo cambias de servidor sin mover datos, basta con `DATABASE_URL`.)

## Migrar datos desde la versión anterior (SQLite)
`npm run migrar:sqlite -- ruta/enlace_culiacan.db` (agrega `--reemplazar` si el destino ya tiene datos). **Haz antes una copia del `.db` junto con sus archivos `-wal` y `-shm`.**
