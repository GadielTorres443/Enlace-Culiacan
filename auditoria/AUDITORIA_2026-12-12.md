# Auditoría de errores · 12 de diciembre de 2026

Alcance: servidor (`backend/`), registro verificado, migraciones, Docker, y las apps de Pasajero, Chofer y Administración (`demo/src/`).
Método: lectura de todo el servidor y de los flujos críticos del frontend, y pruebas automáticas (58 pasan, 8 son nuevas: `backend/tests/auditoria.test.mjs`).

## 1. Corregidos en esta auditoría (los más graves)

| # | Problema | Causa | Corrección |
|---|---|---|---|
| 1 | Los límites de «1 hora» (envío de códigos por correo/SMS, reenvíos) se olvidaban a los 2 minutos cuando había más de 500 llaves en memoria. | El barrido de memoria usaba una ventana fija de 2 min para todos los límites. | Cada límite guarda su propia ventana. |
| 2 | Inyección de fórmulas en los CSV (`=`, `+`, `-`, `@`): un aviso público como `=HYPERLINK(...)` se ejecutaba al abrir la bitácora en Excel. | `escapeCsvCell` solo escapaba comillas y comas. | Se antepone `'` a los textos peligrosos (los números negativos, como la longitud, no se tocan). |
| 3 | La ubicación de un chofer **fuera de turno** se publicaba: iba en `/api/state`, en el flujo en vivo y se podía mover enviando GPS después de apagar. | `toPublicDriver` no ocultaba coordenadas y `/location` no revisaba el turno. | Fuera de turno las coordenadas salen en `null` en lo público y `/location` las ignora. |
| 4 | Un chofer podía poner cualquier ruta, código o nombre (texto de hasta 1 MB, difundido a todos); el registro y los reportes de espera aceptaban rutas inexistentes. | Se confiaba en lo que mandaba el cliente. | La ruta debe existir en el catálogo oficial y el código/nombre salen del catálogo. |
| 5 | Texto sin tope en registro, perfil, SOS y reportes (datos enormes en la base y en cada difusión). | Sin validación de longitud. | Todos los campos libres se limpian y recortan (`cleanText`). |
| 6 | Cualquiera podía pedir rampa sin límite al chofer de cualquier unidad (molestia/abuso). | El endpoint público no tenía límite. | 12 por minuto por IP y 6 por 5 min por teléfono. |
| 7 | La memoria de suscripciones SSE crecía sin tope con identificadores inventados; el bloqueo de recuperación podía expulsarse llenando el mapa. | Mapas sin límite y expulsión del más viejo. | Tope de 3,000 suscripciones y expulsión preferente de bloqueos ya vencidos. |
| 8 | Las migraciones fallaban («cambió después de aplicarse») al mover la base entre Windows y Linux/Docker. | La huella incluía los saltos de línea (CRLF/LF). | La huella ignora CRLF/LF (acepta también la antigua) y `.gitattributes` fija LF en `*.sql`. |
| 9 | La imagen Docker incluía `_respaldos_bd/*.db` con datos personales de choferes. | `.dockerignore` no excluía las carpetas de respaldo. | Se excluyen `_respaldo*`, `_respaldos_bd`, `_auditoria_visual`, `*.movido`, `*.log`. |
| 10 | `docker compose up` fallaba en una copia limpia si no existía `.env`. | `env_file` obligatorio. | `.env` es opcional (Compose 2.24 o superior). |
| 11 | Si otro teléfono recuperaba el perfil, el chofer seguía viendo «En ruta» sin transmitir nada. | La app tragaba el error 401 de ubicación y latido. | La app desvincula el perfil y lo manda a «Ya estoy registrado». |

## 2. Pendientes, de grave a leve

> **Actualización del mismo día:** corregidos todos menos el 2 (credenciales, se deja para el final). El 6 queda disponible pero apagado hasta definir `RETENTION_DAYS`. Detalle en [pruebas-movil-2026-12-12.md](pruebas-movil-2026-12-12.md).

### Medios
1. **Recuperar perfil es débil.** Solo pide licencia o número económico + últimos 4 dígitos del teléfono; el número económico es público en `/api/state`. Con 5 intentos por operador cada 15 min, alguien puede adivinar los 10,000 posibles en unas semanas, o bloquear a propósito a un chofer (5 fallos = 15 min). *Mejora:* validar con un código SMS/correo (ya existen los canales del registro) o un PIN propio.
2. **Credenciales por defecto del administrador** (`GOV_USER`/`GOV_PASS`, hoy «Completar credenciales de evaluación»): se dejan para el final por indicación; hay un solo usuario, sin segundo factor. *Mejora:* usuarios en base con contraseña con hash y bloqueo por usuario, y opcionalmente 2FA.
3. **Detrás de un proxy sin `TRUST_PROXY=1`** todos los usuarios comparten IP: el límite de SSE (40 por IP) y los de login/búsqueda se vuelven globales. *Mejora:* avisar al arrancar en producción si falta `TRUST_PROXY`, o detectarlo con `X-Forwarded-For`.
4. **Las demandas de espera se pueden inflar** rotando `X-Device-Id` (el límite por teléfono usa un identificador que el cliente controla; el de IP es de 10/min). *Mejora:* ponderar por IP y rechazar picos, o confirmar el reporte con la ubicación real del chofer cercano.
5. **Los respaldos no incluyen `app_secrets`** (la llave HMAC). Al restaurar en otro servidor sin `APP_SECRET` se genera una llave nueva y deja de detectarse un INE duplicado. *Mejora:* definir siempre `APP_SECRET` en `.env` (documentado) o respaldar la tabla cifrada.
6. **Las tablas crecen sin límite**: `gps_history` (~3,400 filas por unidad y día), `events`, `alerts`; `gov_sessions` solo se limpia al iniciar sesión. *Mejora:* purga diaria con retención (p. ej. 90 días) y respaldo antes de purgar.

### Leves
7. **Licencia con espacios dobles**: se guarda `TRIM+MAYÚSCULAS` pero se valida/hashea con espacios colapsados, así que «AB  12» y «AB 12» pueden convivir. *Mejora:* guardar el valor normalizado.
8. **Sesiones del administrador en texto plano** en `gov_sessions.token` (los tokens de chofer sí van con hash). *Mejora:* guardar SHA-256 del token.
9. **El administrador no ve por qué falla** activar, aprobar o dar de baja (el 403/401 se descarta en silencio en `App.jsx`). *Mejora:* mostrar el mensaje del servidor.
10. **Ubicación optimista del chofer**: la app mueve la unidad en pantalla antes de que el servidor confirme; si lo rechaza, se ve en un lugar donde no está. *Mejora:* revertir al fallar.
11. **El aviso de llegada se dispara una sola vez por camión y ruta**; si el mismo camión da la vuelta no vuelve a avisar. *Mejora:* rearmarlo cuando el camión se aleje más de 1 km.
12. **«Avísame antes de bajar» habla aunque el sonido esté apagado** (`speakText(..., true)`). *Mejora:* respetar `arrivalPrefs.sound`/voz.
13. **La cola sin señal descarta el SOS** si el servidor responde 401/403 al reenviar, sin avisar al chofer. *Mejora:* avisar y conservarlo hasta que se resuelva.
14. **Recuperar perfil con licencia que coincide con el número económico de otro** devuelve uno cualquiera (`LIMIT 1` sin orden). *Mejora:* exigir el tipo de identificador.
15. **Reportes aceptan fechas imposibles** (`2026-02-31` rueda a marzo). *Mejora:* validar el calendario.
16. **`/api/health` y `/api/state` son públicos**; el primero revela conteos. *Mejora:* dejar solo `ok` en lo público.
17. **Cada conexión SSE ejecuta el barrido y 5 consultas**: 500 reconexiones a la vez producen un pico. *Mejora:* caché de 1–2 s del estado completo.
18. **El tope de conexiones SSE se revisa antes de un `await`**, por lo que una ráfaga puede excederlo ligeramente. *Mejora:* reservar el cupo antes de la consulta.
19. **Nombres y rutas de paradas oficiales sin tope de longitud** (solo administrador). *Mejora:* usar `cleanText`.
20. **El contenedor corre como root y sin `HEALTHCHECK`.** *Mejora:* `USER node` (ajustando permisos de `/data`) y chequeo a `/api/health`.
21. **Servicios externos** (Photon, Nominatim, OSRM) sin disyuntor: si uno cae, cada búsqueda espera su tiempo de espera completo. *Mejora:* recordar el fallo unos minutos.

## 3. Verificación

- `npm test`: 58 de 58 pasan (50 anteriores + 8 de la auditoría).
- `npm --prefix demo run build`: compila sin errores.
