# Propuesta de Proyecto: Enlace Culiacán
**Plataforma de movilidad inteligente, inclusiva y de monitoreo en tiempo real del transporte público**

| | |
|---|---|
| **Ámbito** | Culiacán, Sinaloa — red de **47 rutas urbanas** |
| **Estado** | Prototipo funcional listo para prueba piloto |
| **Propuesta** | Piloto controlado de 2 a 4 semanas en 1 o 2 rutas, sin costo de licencia durante la evaluación |
| **Autor** | Jesus Gadiel Torres Camacho · 6681182463 · jg.torres25@info.uas.edu.mx |

---

## 1. Resumen Ejecutivo
**Enlace Culiacán** es una plataforma tecnológica para modernizar el transporte público de la ciudad, pensada para trabajarse junto con el gobierno y los concesionarios. Con rastreo GPS en tiempo real, coordinación con los choferes y análisis de la demanda ciudadana, busca **reducir los tiempos de espera, evitar el empalme de unidades y definir paradas estratégicas con datos reales**, con una arquitectura preparada para crecer a nivel estatal (**Enlace Sinaloa**).

Ya existe un **prototipo funcional** con tres módulos conectados en tiempo real —App del Pasajero, App del Chofer y Panel de Administración— sobre la red completa de 47 rutas. No requiere instalar equipo en las unidades: el chofer usa su propio teléfono.

---

## 2. Definición del Problema
El principal reto del transporte público no es la falta de unidades, sino la **falta de administración de tiempos, coordinación en ruta y orden en las paradas**:

- **Largas esperas e incertidumbre:** el pasajero no sabe cuándo pasará la siguiente unidad, sobre todo en horas pico escolares y laborales (**6:00 am, 12:00 pm y 6:00 pm**).
- **Efecto «empalmado» (*bus bunching*):** dos unidades de la misma ruta llegan juntas. El chofer de atrás recoge poco pasaje y el siguiente camión deja un hueco enorme de espera.
- **Paradas informales:** al no respetarse paradas fijas, las unidades se detienen cada dos cuadras, frenan toda la ruta y rompen cualquier horario.
- **Barreras de accesibilidad:** personas con discapacidad visual o motriz y adultos mayores no tienen cómo saber qué unidad cuenta con rampa ni cómo avisar al chofer.
- **Impacto urbano y económico:** ante la falta de confiabilidad, muchas personas recurren a plataformas privadas (Uber/DiDi), que cuestan más y aumentan el tráfico.
- **Percepción de la tarifa:** hay quejas por el costo del pasaje; mejorar la espera y la calidad del servicio hace que la tarifa se perciba justa.

---

## 3. Solución Propuesta (Ecosistema de tres módulos)

Los módulos se sincronizan en tiempo real mediante un servidor propio y una base de datos local.

### 3.1. App para Choferes (cero fricción)
Diseñada para facilitar el trabajo del operador y no distraerlo al conducir:
- **Inicio rápido:** registro único del operador y su unidad; selección de ruta y sentido (Ida/Vuelta) con un toque al iniciar turno.
- **Radar de separación:** muestra la distancia y los minutos respecto a otras unidades de la misma ruta, para regular la velocidad y evitar empalmes.
- **Reportes de 1 toque:** *Tráfico*, *Unidad llena*, *Desvío* y **Auxilio (SOS)**, con confirmación de 2 toques en las acciones críticas.
- **Transmisión GPS inteligente:** solo durante la jornada activa y optimizada para ahorrar batería y datos (envía únicamente cuando hay movimiento relevante).
- **Aviso de rampa ♿:** alerta visual, sonora y de voz cuando un pasajero solicita asistencia, con botón para confirmarla.
- **Resumen de jornada:** duración, kilómetros recorridos y rampas atendidas.
- **Modo nocturno de cabina** opcional.

### 3.2. App para Pasajeros (información en tiempo real e inclusión)
- **Mapa en vivo** de las 47 rutas, con las unidades activas, su dirección y tiempo estimado de llegada (ETA) calculado sobre el trazo real.
- **Planificador «¿A dónde vas?»:** viaje puerta a puerta con ruta directa, **1 o 2 transbordos**, caminatas por banquetas reales, guía paso a paso y aviso antes de bajar.
- **Mapa local sin consumo extra de datos:** al pedir la ubicación, el mapa de Culiacán se guarda en segundo plano en el teléfono.
- **Demanda ciudadana:** el botón *«Estoy esperando aquí»* registra la zona donde hay personas esperando, sin datos personales, para alimentar el mapa de calor.
- **Accesibilidad e inclusión:**
  - **Lectura por voz** de tiempos de llegada, rutas e itinerarios.
  - **Texto grande (A+)** y **Alto contraste AAA** para baja visión y adultos mayores.
  - **Unidades accesibles ♿ y solicitud de rampa:** el pasajero avisa al chofer con anticipación y ve cuando la asistencia fue confirmada.
- **Personalización:** modo oscuro y cinco temas de color inspirados en Culiacán (Tierra Rojiza, Tres Ríos, Valle y Botánico, Atardecer de Lomita y Puente Negro).

### 3.3. Panel de Administración (toma de decisiones)
- **Monitoreo de flota** en tiempo real: unidades en ruta, operadores activos, desvíos, empalmes y señal GPS.
- **Alertas** en vivo: SOS, solicitudes de rampa, inicios y fines de turno, y desvíos.
- **Mapa de calor de demanda y paradas estratégicas:** permite aprobar propuestas ciudadanas o crear paradas oficiales que agrupan varias rutas, en lugar de detenerse cada dos cuadras.
- **Remapeo de rutas:** editor visual para mover el trazo por otras calles y avenidas (por ejemplo, ante obras o desvíos), con ajuste automático a vialidades reales y guardado en base de datos. El cambio se ve de inmediato en las apps de Pasajero y Chofer y en la detección de desvíos.
- **Padrón de operadores:** alta, pausa y baja de unidades.
- **Reportes oficiales exportables:** padrón y alertas en CSV, paradas en CSV y GeoJSON, y resumen imprimible en PDF.
- **Acceso protegido:** las acciones de escritura requieren sesión institucional.

### 3.4. Qué ya está construido y qué sigue
| Capacidad | Estado |
|---|---|
| Rastreo GPS, ETA y radar de separación | ✅ Disponible en el prototipo |
| Planificador con transbordos y avisos de bajada | ✅ Disponible en el prototipo |
| Accesibilidad (voz, texto grande, alto contraste, rampa ♿) | ✅ Disponible en el prototipo |
| Mapa de calor, paradas oficiales y remapeo de rutas | ✅ Disponible en el prototipo |
| Exportación de reportes (CSV / GeoJSON / PDF) | ✅ Disponible en el prototipo |
| Métricas históricas de horas pico (tiempos de espera, velocidades promedio, cobertura accesible) | 🔜 Se construirá con los datos del piloto |
| Despliegue permanente en la nube y respaldo de datos | 🔜 Previo al piloto en campo |

---

## 4. Cobertura de Rutas en la Demostración
La demo integra la **red completa de 47 rutas urbanas de Culiacán (`R001` a `R047`)** con geometrías GTFS de Ida y Vuelta de la Dirección de Vialidad y Transportes del Estado de Sinaloa (vía Mapasin). Algunas rutas de alta demanda:

| Código | Ruta |
|---|---|
| R001 | Loma de Rodriguera |
| R004 | Aguaruto |
| R008 | Huertas - Centro |
| R009 | Bugambilias |
| R013 | Mirador - Centro |
| R017 | Nuevo Culiacán |
| R022 | U. A. de O. |
| R041 | Margarita - Ciudad Universitaria |

*(Y el resto de las 47 rutas oficiales, como Lomita Cañadas, Barrancos - CU, Zapata, Canal 3, Huizaches, Ruiz Cortines y Vegas.)*

---

## 5. Riesgos Clave y Mitigación

| Riesgo | Mitigación |
|---|---|
| **Resistencia de algunos choferes al uso de la app** (el riesgo operativo más importante). | Presentarla como beneficio directo (mejor reparto de pasaje, menos estrés por empalmes), mantener una interfaz muy sencilla que no distraiga y acordar lineamientos con gobierno y concesionarios. |
| **Privacidad de los datos de ubicación.** | El GPS del chofer se transmite solo durante la jornada activa; la demanda ciudadana se registra sin datos personales y de forma agregada. |
| **Cobertura de internet y datos móviles.** | Mapa local guardado en el teléfono, comunicación por eventos ligeros y GPS adaptativo. |
| **Dependencia de servicios externos de mapas.** | Uso de mapas guardados localmente y servicios abiertos; los trazos oficiales se almacenan en la propia base de datos. |
| **Continuidad del servicio durante el piloto.** | Despliegue en un servidor permanente con respaldos antes de operar en campo. |

---

## 6. Plan de Implementación por Fases

1. **Fase 0 — Preparación (1 a 2 semanas):** despliegue en servidor permanente, definición de las rutas piloto y de las personas responsables en gobierno y concesionarios, y capacitación breve a los choferes participantes.
2. **Fase 1 — Piloto controlado (2 a 4 semanas):**
   - 1 o 2 rutas de alta demanda (de 5 a 10 unidades), con acompañamiento técnico completo y **sin costo de licencia durante el piloto**.
   - Validar la estabilidad del GPS, la precisión del ETA y la adopción por parte de los choferes.
   - Meta de victoria rápida: **reducir los tiempos de espera y regular los intervalos entre unidades**.
   - Entregables: métricas de puntualidad, alertas atendidas, mapa de calor y un informe de resultados.
3. **Fase 2 — Optimización de paradas con datos:** análisis del mapa de calor generado, y definición y señalización de paradas oficiales junto con el gobierno.
4. **Fase 3 — Escalamiento a toda la ciudad:** incorporación progresiva del resto de las rutas, reportes históricos de horas pico y alertas de tráfico dinámicas, con base para crecer hacia **Enlace Sinaloa**.

---

## 7. Indicadores de Éxito del Piloto
- Reducción del tiempo de espera promedio en las rutas piloto.
- Reducción de empalmes (unidades de la misma ruta a menos de 450 m).
- Porcentaje de choferes que inician turno con la app.
- Rampas ♿ solicitadas y atendidas.
- Usuarios activos y paradas propuestas desde el mapa de calor.

---

## 8. Próximos Pasos
- [x] Construir el prototipo funcional con las tres aplicaciones y las 47 rutas.
- [ ] Presentar la demostración a Vialidad y Transportes, IMPLAN y el Ayuntamiento de Culiacán.
- [ ] Acordar las rutas del piloto y los responsables por parte de gobierno y concesionarios.
- [ ] Desplegar en un servidor permanente y capacitar a los choferes participantes.
- [ ] Iniciar el piloto y presentar el informe de resultados.

---

## 9. Contacto
**Jesus Gadiel Torres Camacho**
Tel. / WhatsApp: 6681182463
Correo: jg.torres25@info.uas.edu.mx
Culiacán, Sinaloa.
