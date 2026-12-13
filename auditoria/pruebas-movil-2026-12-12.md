# Pruebas con el teléfono real · 12 de diciembre de 2026

**Equipo:** Moto g34, Android 15, Chrome, 411 × 814 px útiles, conectado por USB. Panel de Administración en Edge (1414 px).
**Entorno:** servidor y base de datos temporales (puerto 4100); no se tocaron los datos reales del puerto 4000.
**Resultado:** 12 fallos graves y 34 medianos o leves corregidos. De los 21 pendientes de la auditoría anterior quedan 20 corregidos y 1 para el final (credenciales del administrador). Pruebas automáticas: **87 de 87** (antes 67).

## 1. Fallos graves

En «Comprobación» se indica si el fallo se reprodujo o si se encontró leyendo el código.

### G1. El teclado tapaba el registro del Chofer
- **Qué hacía:** al escribir en el paso 1, el teclado cubría el campo del celular y el botón «Enviar código». Al cerrarlo, la app quedaba desplazada 56 px hacia arriba.
- **Cómo se producía:** abrir `/chofer` en el teléfono, tocar «Correo electrónico» y luego intentar llegar al celular.
- **Causa:** Chrome en Android ya no reduce la página al abrir el teclado si no se le pide. La app seguía midiendo 814 px con solo unos 400 visibles.
- **Corrección:** `interactive-widget=resizes-content` en `index.html` y `chofer.html`, y altura `100dvh`.
- **Comprobación:** reproducido y verificado en el teléfono, también en editar perfil, recuperar perfil y buscadores.

### G2. El registro se perdía al salir a leer el código
- **Qué hacía:** al volver del correo o de los mensajes, el chofer regresaba al paso 1 y debía pedir códigos nuevos. A los 5 intentos quedaba bloqueado una hora.
- **Cómo se producía:** iniciar el registro, cambiar de aplicación y volver cuando Android ya había descartado la pestaña; o recargar; o tocar «Ya estoy registrado» y regresar.
- **Causa:** el avance solo vivía en la memoria de la página.
- **Corrección:** el avance se guarda en la pestaña (la clave de elector nunca) y se retoma en el mismo paso.
- **Comprobación:** reproducido y verificado en el teléfono.

### G3. Si fallaba el SMS, el registro quedaba sin salida
- **Qué hacía:** el correo ya estaba verificado, pero la app mostraba un error y seguía pidiendo el código del correo, que ya no servía.
- **Cómo se producía:** confirmar el código de correo mientras el proveedor de SMS responde con error.
- **Causa:** el servidor contestaba error 502 a toda la operación aunque la primera mitad ya se había guardado.
- **Corrección:** responde que el correo quedó verificado y avisa que falta el SMS; «Reenviar código» lo envía.
- **Comprobación:** prueba automática con un proveedor de SMS simulado; falla con el código anterior.

### G4. Datos personales guardados en el teléfono
- **Qué hacía:** la copia local para trabajar sin conexión incluía correo del chofer y últimos 4 caracteres de su INE, legibles por quien tuviera el teléfono.
- **Cómo se producía:** usar la app del Chofer con el registro verificado.
- **Causa:** la lista de campos privados que se quitan antes de guardar no se actualizó al agregar el registro verificado.
- **Corrección:** lista completa y única de campos privados.
- **Comprobación:** visto en el teléfono; después de corregir, la copia no contiene ninguno.

### G5. El camión retrocedía en el mapa
- **Qué hacía:** al recuperar la señal, la unidad saltaba a un punto por el que ya había pasado, y los minutos de llegada salían mal.
- **Cómo se producía:** perder la señal unos segundos y recuperarla; las posiciones en cola llegaban después de la actual.
- **Causa:** solo se consideraba atrasada una posición con más de 20 segundos; no se comparaba con la última recibida. Un teléfono con la hora adelantada también lo provocaba.
- **Corrección:** toda posición más vieja que la última va al historial sin mover la unidad, y se corrige el desfase del reloj.
- **Comprobación:** reproducido contra el servidor; dos pruebas automáticas.

### G6. El servidor se apagaba si la base fallaba en mal momento
- **Qué hacía:** el proceso completo terminaba y todos quedaban sin servicio.
- **Cómo se producía:** alguien abre la app (conexión de tiempo real) justo cuando la base de datos no responde.
- **Causa:** la respuesta ya había empezado y el manejo del error intentaba enviar otra; ese segundo error no lo atendía nadie.
- **Corrección:** si la respuesta ya empezó, solo se cierra esa conexión.
- **Comprobación:** encontrado leyendo el código y después reproducido: con el código anterior la prueba apaga el servidor.

### G7. Camiones fantasma
- **Qué hacía:** una unidad cerrada por 15 minutos sin señal seguía apareciendo activa para quienes ya tenían la app abierta, y podían generarse avisos repetidos.
- **Cómo se producía:** que el cierre lo disparara la conexión de otra persona.
- **Causa:** ese cierre no se difundía a los demás.
- **Corrección:** se difunde siempre y cada unidad se cierra una sola vez.
- **Comprobación:** encontrado leyendo el código; prueba automática que falla con el código anterior.

### G8. El SOS fuera de turno publicaba la ubicación del chofer
- **Qué hacía:** el aviso, visible para cualquiera, incluía sus coordenadas aunque no estuviera trabajando.
- **Cómo se producía:** enviar SOS con el turno apagado.
- **Corrección:** el aviso público ya no lleva coordenadas fuera de turno.
- **Comprobación:** encontrado leyendo el código; prueba automática que falla con el código anterior.

### G9. Los límites de intentos se podían evadir
- **Qué hacía:** detrás de un proxy con `TRUST_PROXY=1`, inventando una dirección en cada solicitud se podían probar contraseñas sin límite.
- **Cómo se producía:** enviar `X-Forwarded-For` con un valor distinto cada vez.
- **Causa:** se tomaba la primera dirección de la lista, que la escribe el cliente.
- **Corrección:** `TRUST_PROXY` indica cuántos proxies propios hay y se toma la dirección que escribió el propio.
- **Comprobación:** encontrado leyendo el código; prueba automática.

### G10. El aviso «Tu camión llega» no podía sonar con el teléfono guardado
- **Qué hacía:** el pasajero pedía el aviso, guardaba el teléfono y no recibía nada.
- **Cómo se producía:** «Recibir notificación» y después salir de Chrome o apagar la pantalla.
- **Causa:** para ahorrar datos, la app cortaba el tiempo real en segundo plano aunque hubiera un aviso pedido.
- **Corrección:** con un aviso pedido la conexión sigue abierta.
- **Comprobación:** encontrado leyendo el código; verificado en el teléfono: la notificación de Android llegó con Chrome en segundo plano.
- **Límite medido:** en este teléfono Android congeló Chrome unos 60 segundos después de salir de la app. Pasado ese tiempo el aviso **no llega** hasta volver a abrirla. Para garantizarlo hacen falta notificaciones push desde el servidor, que hoy no existen.

### G11. Recuperar el perfil de un chofer era fácil de adivinar (pendiente 1 de la auditoría)
- **Qué hacía:** con el número económico, que es público, y 4 dígitos del teléfono se tomaba el control de la unidad.
- **Corrección:** ahora se envía un código al celular registrado (o al correo si el SMS falla): 5 intentos, 10 minutos, un solo uso.
- **Comprobación:** prueba automática y verificado en el teléfono, incluso recargando a media captura.

### G12. El camión seguía «en vivo» en un punto viejo cuando el Chofer no tenía GPS
- **Qué hacía:** el pasajero veía la unidad como reciente aunque llevara minutos sin moverse en el mapa, y el turno no se cerraba.
- **Cómo se producía:** con el turno activo, dejar la app sin lecturas de GPS. En el teléfono pasó al salir de Chrome, y al caducar el permiso «Permitir esta vez».
- **Causa:** la app manda un latido cada minuto y el servidor lo tomaba como una posición nueva.
- **Corrección:** sin lecturas del GPS en los últimos 90 segundos no se manda el latido. A los 5 minutos la unidad sale «sin señal» y a los 15 se cierra el turno, con aviso al chofer.
- **Comprobación:** reproducido con el GPS real; después de corregir, 2 minutos sin GPS no generaron ningún envío.
- **Límite:** Chrome no entrega GPS en segundo plano. El chofer debe dejar la app abierta (la pantalla se mantiene encendida) y elegir «Permitir al visitar el sitio». Transmitir con el teléfono guardado requiere una app nativa.

## 2. Fallos medianos y leves corregidos

**Chofer**
1. Decía «Enviado» aunque el reporte fallara o quedara en cola. Ahora distingue enviado, en cola y no enviado.
2. Confirmar rampa sin señal anunciaba por voz que el pasajero estaba avisado. Ahora espera al servidor.
3. Si el turno se cerraba a distancia, el chofer no se enteraba. Ahora hay aviso, sonido y voz.
4. Un SOS en cola rechazado por el servidor se borraba en silencio. Ahora se conserva, se avisa con botón al 911 y se entrega solo al volver a vincular el perfil.
5. La lista de rutas quedaba bajo el teclado.
6. Un registro vencido no tenía salida en los pasos 4 y 5.
7. Con texto grande, los botones «Ida» y «Satélite» se encimaban con la fila de arriba.
8. La unidad aparecía en un lugar que el servidor había rechazado.

**Pasajero**
9. Los pasos del viaje de tres líneas salían cortados.
10. Al elegir destino en el mapa se abría el teclado y tapaba los resultados.
11. El aviso de llegada sonaba una sola vez por camión; ahora se rearma en la siguiente vuelta.
12. «Avísame antes de bajar» hablaba con el sonido apagado.
13. «Estoy esperando aquí» lejos de toda ruta contaba para todas; ahora pide elegir una.
14. La voz leía coordenadas al registrar la espera.
15. La X de los buscadores estaba descentrada y los botones pequeños del viaje medían 24 px de ancho.
16. Un texto trataba de «usted» dentro de una app que tutea.

**Administración**
17. El panel seguía mostrando nombre y teléfono anteriores después de un cambio.
18. Aprobar, dar de baja, activar, exportar o revisar paradas fallaba sin decir por qué.

**Servidor**
19. El resumen del turno sumaba kilómetros de más si los puntos llegaban desordenados, y aceptaba velocidades imposibles.
20. Rechazar a un chofer dejaba viva su solicitud de rampa o SOS.
21. Identificadores enormes o con caracteres nulos daban error interno.
22. La demanda de una parada se inflaba cambiando el identificador del teléfono: máximo 5 por IP y parada cada 10 minutos.
23. Las sesiones del administrador se guardaban en texto plano.
24. `/api/health` mostraba conteos al público.
25. Los reportes aceptaban fechas como 31 de febrero.
26. Licencias con espacios dobles, o iguales al número económico de otro chofer, recuperaban el perfil equivocado.
27. Nombres de paradas sin tope y con rutas inexistentes.
28. Muchas conexiones simultáneas repetían las mismas consultas y podían rebasar el cupo.
29. Si un servicio externo de mapas caía, cada búsqueda esperaba el tiempo completo.
30. El padrón en CSV no incluía aire acondicionado ni estado del registro.
31. El respaldo podía mezclar datos de dos momentos y no avisaba que la clave `APP_SECRET` no va incluida (`npm run clave` la muestra).
32. Las tablas crecían sin límite. La limpieza existe, pero está **apagada** hasta definir `RETENTION_DAYS`.
33. El contenedor Docker corría como administrador y sin chequeo de salud.
34. Dos archivos de prueba podían tomar el mismo puerto y fallar al azar.

## 3. Qué se probó

| Área | Pruebas | Resultado |
|---|---|---|
| Chofer, teléfono | Registro de 5 pasos, aprobación en vivo, editar y recuperar perfil, turno, GPS real, aire, reportes, rampa, SOS con y sin señal, cola sin conexión, cierre propio y a distancia, desvíos en espera y en ruta, DEMO | Pasa |
| Pasajero, teléfono | Buscadores con teclado, planificador, elegir en el mapa, aviso de llegada y de bajada, notificación en segundo plano, rampa, demanda, recarga sin conexión, GPS negado | Pasa |
| Presentación, teléfono | 411 px sin desbordes, vista lado a lado, submenús de Ajustes, oscuro, alto contraste, texto grande, reducir movimiento | Pasa |
| Administración, navegador | Desvío con sugerencia automática (3 alternativas), publicar, desactivar y eliminar, pestañas, reportes, ajustes y DEMO | Pasa |
| Seguridad | 14 acciones privadas sin sesión (todas 401), datos personales en lo público (ninguno), JSON inválido, rutas de archivo maliciosas, cuerpo de 9 MB, cabeceras | Pasa |
| Automáticas | `npm test`, 87 pruebas | 87 de 87 |
| Docker | La imagen compila, corre sin privilegios y escribe solo en `/data` | Pasa |

**Corregido en código, sin comprobar en pantalla:** los puntos 6, 8, 12 y 18 de la sección 2, y el mensaje «no se pudo enviar» del punto 1.

**No se probó:** envío real de SMS y correo (faltan credenciales), lector de pantalla TalkBack, iPhone, batería en un turno completo, y la imagen Docker junto con su base de datos.

## 4. Pendiente

1. **Reiniciar el servidor del puerto 4000.** Las apps ya están actualizadas ahí, pero las correcciones del servidor se activan al reiniciar; se aplicará la migración `0004` y habrá que volver a iniciar sesión en el panel solo si la sesión ya venció.
2. **Retención de datos:** decidir cuántos días conservar (`RETENTION_DAYS`). El borrado es definitivo.
3. **Credenciales del administrador:** se cambian al final, como estaba indicado.
4. En algunas avenidas divididas, la sugerencia de desvío baja hasta el siguiente retorno y regresa; se puede ajustar arrastrando los puntos antes de publicar.
