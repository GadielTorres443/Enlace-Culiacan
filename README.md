# Enlace Culiacán

> Plataforma web progresiva (PWA) de movilidad inteligente, inclusiva y monitoreo en tiempo real para las **47 rutas oficiales GTFS** del transporte público de Culiacán, Sinaloa.

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?logo=node.js&logoColor=white)
![React](https://img.shields.io/badge/React-18.3-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-14%2B-4169E1?logo=postgresql&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-Offline%20Ready-5A0FC8)

**Enlace Culiacán** conecta en tiempo real a pasajeros, operadores y autoridades de movilidad desde una sola plataforma web instalable, sin requerir hardware dedicado en las unidades.

---

## Módulos de la plataforma

| Módulo | Ruta | Público | Funciones principales |
|---|---|---|---|
| **App del Pasajero** | `/pasajero` | Ciudadanía | Mapa en vivo de las 47 rutas (Ida/Vuelta), planificador de viajes (0, 1 y 2 transbordos), avisos de llegada por distancia de calle y solicitud de rampa ♿. |
| **App del Chofer** | `/chofer` | Operadores | Registro verificado en 5 pasos, transmisión GPS con cola offline, radar de separación para evitar empalmes, estado de aire acondicionado ❄️ y botón SOS. |
| **Panel de Administración** | `/admin` | Autoridad / Supervisión | Monitoreo de flota, aprobación de operadores, edición/remapeo de rutas, gestión de desvíos por tramos cerrados, alertas y exportación (CSV / GeoJSON / PDF). |
| **Vista de demostración** | `/` | Presentaciones | Pasajero y Chofer lado a lado. Opera con datos reales por defecto; incluye un **Modo DEMO** local opcional para presentaciones. |

---

## Características destacadas

- **Tiempo real sin fricción:** sincronización por *Server-Sent Events* (`GET /api/events`) con envío por deltas y respaldo offline en el navegador.
- **Desvíos de ruta inteligentes:** definición de tramo cerrado y ruta alterna con motivo y vigencia, sugerencias automáticas de alternativas por calle y aviso en tiempo real al operador y al pasajero.
- **Ruteo unificado (FOSSGIS / Valhalla):** soporte para servicio público OSM o motor propio **Valhalla** (`ROUTING_ENGINE=valhalla`) con datos de OpenStreetMap recortados para Culiacán.
- **Accesibilidad e inclusión:** solicitudes de rampa con privacidad de ubicación (solo visible para el chofer asignado y administración), síntesis de voz (`es-MX`), vibración háptica, 5 temas de color y modo de Alto Contraste.
- **Resiliencia ante mala señal:** Service Worker con caché de interfaz y mosaicos de mapa, cola de envíos GPS en el cliente del chofer y reintentos automáticos.
- **Seguridad y auditoría:** sesiones administrativas, protección CSP, límites de peticiones por IP/dispositivo, códigos HMAC con expiración para registro verificado y migraciones SQL versionadas.

---

## Stack tecnológico

| Capa | Tecnologías |
|---|---|
| **Frontend** | React 18.3, Vite 6, Leaflet 1.9, Lucide React, PWA (`sw.js` + `manifest.webmanifest`) |
| **Backend** | Node.js ESM (`node:http`, `node:zlib`, `node:crypto`), API REST + SSE, `pg`, `nodemailer` |
| **Base de datos** | PostgreSQL 14+ con migraciones SQL versionadas (`backend/migrations/`) y respaldos lógicos (`.ndjson.gz`) |
| **Ruteo y mapas** | OpenStreetMap, Esri World Street/Imagery, Photon, Nominatim, FOSSGIS / Valhalla (Docker opcional) |

---

## Inicio rápido

### Requisitos
- **Node.js 22.13** o superior
- **PostgreSQL 14+** (o usar `npm run bd:local` para levantar un PostgreSQL embebido de desarrollo, o Docker Compose)

### 1. Clonar e instalar

```bash
git clone https://github.com/GadielTorres443/Enlace-Culiacan.git
cd Enlace-Culiacan
npm run setup
```

### 2. Configurar variables de entorno (opcional en desarrollo)

```bash
cp .env.example .env
```

### 3. Levantar base de datos y servidor

```bash
# Opción A: PostgreSQL local embebido + servidor (en dos terminales)
npm run bd:local
npm start

# Opción B: Con Docker Compose (app + PostgreSQL)
docker compose up -d --build
```

La aplicación queda disponible en **`http://localhost:4000/`**.

### Pruebas y respaldos

```bash
npm test      # Ejecuta las pruebas de backend sobre PostgreSQL desechable
npm run backup
npm run restore -- <archivo.ndjson.gz>
```

---

## Estructura del repositorio

```text
Enlace-Culiacan/
├── backend/              # Servidor HTTP, API REST/SSE, migraciones PostgreSQL, registro y pruebas
├── demo/                 # Frontend React + Vite + Leaflet + PWA
├── scripts/              # PostgreSQL local de desarrollo y utilidades de calles/Valhalla
├── auditoria/            # Informes de auditoría técnica, visual y comparativas de ruteo
├── docker-compose.yml    # Orquestación opcional (app + PostgreSQL + Valhalla)
├── Dockerfile            # Imagen de producción
├── CONTEXTO.md           # Resumen cronológico de funcionalidades y cambios
├── DOCUMENTACION.md      # Documentación técnica y referencia de la API
├── INSTALACION.md        # Guía detallada de despliegue, variables de entorno y motor Valhalla
└── PROPUESTA.md          # Propuesta institucional del proyecto
```

---

## Documentación adicional

- [DOCUMENTACION.md](DOCUMENTACION.md) — Arquitectura, flujos por módulo y referencia completa de endpoints.
- [INSTALACION.md](INSTALACION.md) — Variables de entorno, despliegue en producción, respaldos y motor de calles Valhalla.
- [CONTEXTO.md](CONTEXTO.md) — Resumen funcional del proyecto y estado de cada módulo.
- [PROPUESTA.md](PROPUESTA.md) — Propuesta institucional y alcance de prueba piloto.

---

Desarrollado por **Gadiel Torres** ([@GadielTorres443](https://github.com/GadielTorres443)).
