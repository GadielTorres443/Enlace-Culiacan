# Instalación y migración — Enlace Culiacán

## Requisitos
- **Node.js 22.13 o superior** (usa `node:sqlite`; no hay base de datos que instalar aparte). Funciona en Windows, Linux y macOS.
- Git (o copiar la carpeta del proyecto). Nada más: no requiere adb ni servicios externos.

## Instalar
```
git clone <repositorio> enlace && cd enlace
npm run setup        # instala dependencias del frontend y lo compila (demo/dist)
```

## Configurar
Copia `.env.example` como `.env` y ajusta lo necesario. Todas las variables son opcionales:

| Variable | Defecto | Uso |
|---|---|---|
| `PORT` | `4000` | Puerto HTTP (frontend + API). |
| `DB_PATH` | `data/enlace_culiacan.db` | Archivo SQLite. Relativa = desde la raíz del proyecto. Evita carpetas sincronizadas (OneDrive). |
| `BACKUP_DIR` | `data/respaldos` | Carpeta de copias de seguridad. |
| `GOV_USER` / `GOV_PASS` | credenciales de evaluación | Acceso al Panel de Administración. **Cambia `GOV_PASS` antes de producción.** |
| `TRUST_PROXY` | vacío | `1` si hay proxy inverso (nginx, Caddy, Cloudflare). |
| `CORS_ORIGIN` | automático | Solo si el frontend se sirve desde otro dominio. |
| `VITE_API_BASE` | vacío (mismo origen) | Solo al compilar apps empaquetadas: URL del servidor. |
| `VITE_API_PROXY` | `http://localhost:4000` | Solo en desarrollo (`npm --prefix demo run dev`). |

## Arrancar
```
npm start            # http://localhost:4000/  (Windows: backend\iniciar.bat)
```
Para dejarlo como servicio usa systemd, pm2 o el Programador de tareas ejecutando `npm start` en la carpeta del proyecto. Para exponerlo a internet usa un proxy inverso con HTTPS y `TRUST_PROXY=1`; el túnel temporal `cloudflared ... trycloudflare.com` es solo para demostraciones.

**Docker (opcional):** `docker compose up -d --build` (usa `.env`; los datos quedan en el volumen `enlace-data`).

## Respaldar y restaurar la base
- **Respaldar** (copia consistente con el servidor encendido; conserva las últimas 14): `npm run backup` (Windows: `backend\respaldar.bat`). Prográmalo a diario con cron o el Programador de tareas.
- **Restaurar:** detén el servidor, borra `enlace_culiacan.db-wal` y `-shm` junto a la base, copia el respaldo `.db` como `DB_PATH` y arranca.

## Migrar a otro equipo o servidor
1. En el equipo viejo: `npm run backup` y copia el `.db` más reciente de `BACKUP_DIR`, además de tu `.env`.
2. En el nuevo: instala Node, clona el repositorio y ejecuta `npm run setup`.
3. Coloca el `.env` (ajusta las rutas al nuevo sistema) y el respaldo como `DB_PATH`.
4. `npm test` (opcional) y `npm start`.
