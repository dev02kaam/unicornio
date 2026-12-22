# Preparación de la entrega

## Pendientes y consultas

| Bloque del anexo | Estado | Detalle |
| --- | --- | --- |
| 9 · Permisos | 🟡 Pendiente del cliente tras la presentación | La demo permite cargar un centro ficticio, revisar los permisos y probar campañas. Falta acordar el canal, el formato del archivo del cliente, la referencia de la evidencia y cómo llegarán las revocaciones. |
| 16 · Pruebas y entrega | 🟡 Pendiente | Faltan la validación en el entorno de destino, las pruebas con las tabletas del centro y el despliegue. |
| 12 · Enunciados y audios | 🔵 Implementado · Consulta opcional | Las generales mantienen su enunciado. En las específicas adaptadas, el periodo de dos meses aparece en pantalla. Se conservan las grabaciones actuales y el tratamiento especial de las cuatro preguntas de seguridad. La consulta es si el cliente quiere que también se oiga «Durante los dos últimos meses…». |

El reparto de tabletas del bloque 10 propone números por orden alfabético solo al alumnado habilitado para la sesión. El profesional relaciona los dispositivos con la lista y entrega las tabletas identificadas físicamente. El alumno puede empezar sin introducir un número.

## Ensayo del acceso individual en una copia de producción

Usa datos ficticios y la migración 024. La demo conserva su propio sistema de credenciales.

1. Entra como administrador y abre **Usuarios**. Busca la ficha importada. Para el alumnado comprueba el centro y el grupo. Para una familia comprueba el correo y los hijos vinculados.
2. Pulsa **Invitar** en la fila de la persona que necesite acceso individual. Esta acción aparece en cuentas activas sin contraseña que ya tienen grupo o un hijo activo. Si el alumno solo usa la tableta supervisada, puede continuar con el emparejamiento habitual.
3. Comprueba el destinatario. Si la ficha del alumno tiene un correo provisional, introduce el correo de acceso. Pulsa **Generar enlace**. Cópialo antes de cerrar y entrégalo en privado por el canal acordado. La aplicación no envía correos. El enlace caduca en 24 horas.
4. Abre el enlace en una sesión independiente, crea la contraseña y pulsa **Activar mi cuenta**. Entra con el correo indicado. Verifica que se mantienen el grupo, los permisos y los vínculos anteriores. Repetir el enlace tras la activación debe fallar. Un permiso revocado debe seguir revocado.
5. Para el personal, prueba **Acceso del personal** con el proveedor de identidad configurado para el ensayo. Con la política del piloto real, prueba también el código de seis cifras de la cuenta de administración. Comprueba el cierre de sesión de cada perfil.

En producción, **Dar de baja** desactiva el acceso y conserva la ficha. Antes de dar de baja a un profesional, cierra las campañas activas y transfiere los avisos pendientes. Usa **Traslados** para mover al alumnado ya asignado.

## Demostración de permisos y campañas

Usar la [demo local aislada](../README.md#demo-local-aislada) con `APP_PROFILE=demo`, `REAL_DATA_PILOT_ENABLED=false` y los cuestionarios habilitados. La cuenta `profesional@unicornio.local` puede hacer el recorrido entero. Administración también puede cargar y restablecer el ejemplo. Las acciones de demostración están deshabilitadas en producción.

1. Abrir **Usuarios → Cargar datos de ejemplo**. Revisar la tabla por grupo, familiar y estado. Un alumno con dos tutores cuenta una sola vez. **Subir CSV** permite revisar otro archivo compatible con el perfil.
2. Pulsar **Confirmar importación**. Se crea **Colegio Horizonte · Demo** con 75 alumnos, 84 familiares y 90 vínculos. La carga se conserva al volver a entrar.
3. En **Usuarios → Credenciales del alumnado**, filtrar por grupo y permiso. Pulsar **Mostrar** para ver una contraseña de prueba o **Descargar CSV** para obtener las cuentas de la selección. El CSV contiene las claves iniciales. Entregar a cada alumno solo su acceso. Al cambiar una contraseña deja de mostrarse la clave inicial.
4. Pulsar **Crear campaña** y elegir un grupo y un cuestionario compatible con su edad. De los 25 alumnos de cada grupo, están autorizados 20 de 4.º de Primaria, 21 de 1.º de ESO y 22 de 4.º de ESO. En total quedan 8 pendientes y 4 revocados. Pulsar **Crear y comprobar permisos** y después **Abrir sesión**.
5. **Territorio → Reparto de tabletas** muestra el orden de entrega por nombre. El profesional puede usarlo como referencia para los dispositivos numerados. Cada alumno inicia sesión con su propio correo y contraseña. El acceso es independiente de la tableta física.
6. Para simular al alumno en el mismo ordenador, abrir la página de inicio de sesión en una ventana privada, entrar por ejemplo con `a101@aula.test` de 4.º de Primaria y su clave, escuchar la bienvenida y elegir **Procesos de evaluación → Empezar**. Las cuentas pendientes o revocadas pueden iniciar sesión, pero el cuestionario permanece bloqueado.
7. Probar una respuesta y, desde **Usuarios → Gestionar**, registrar una revocación ficticia con la fecha de hoy y una referencia de prueba. Comprobar que el alumno pierde el acceso a la evaluación.
8. Para repetir la presentación, pulsar **Restablecer demostración** y revisar la confirmación. Se eliminan los datos del centro de ejemplo, incluidas las credenciales, las campañas y las respuestas. Al importar de nuevo se generan contraseñas nuevas. Se mantiene la auditoría. Si hay altas o vínculos ajenos en el centro, la operación se bloquea para protegerlos.

## Ensayo de aula del 17 de diciembre de 2026

Se usaron datos ficticios en copias independientes de la demo con PostgreSQL 17.12. Pasaron las 112 pruebas de Node.js, las 7 de Playwright y los 10 recorridos de navegador. Las pruebas de carga se realizaron con sesiones independientes de la API. Se comprobó aparte la interacción táctil en cuatro sesiones de Chrome.

| Comprobación local con 1.000 alumnos adicionales en 40 grupos | 30 sesiones | 60 sesiones |
| --- | ---: | ---: |
| Respuestas recuperadas al reanudar | 300 de 300 | 600 de 600 |
| Entregas completas | 25 | 50 |
| Solicitudes de ayuda confirmadas, sin duplicados al reintentar | 5 de 5 | 10 de 10 |
| Tiempo hasta ver todos los avisos en el panel | 1,68 s | 3,26 s |
| Tiempo de guardado del 95 % de las respuestas | Hasta 285 ms | Hasta 932 ms |

- En un ensayo previo de 30 sesiones se cortó una consulta de confirmación. Las cinco confirmaciones constaban en la base. La repetición de la tabla terminó correctamente. En Chrome, tras interrumpir una consulta, la siguiente recuperó la confirmación automáticamente.
- En el primer ensayo se pudo pedir ayuda y continuar en las diez resoluciones. En 740 × 520 y 520 × 740 había que desplazarse verticalmente y faltaba el icono de la página de preparación. Ambas incidencias se revisaron en la segunda ronda.
- La plantilla CSV de 1.000 filas se probó con 500 alumnos, 500 tutores y 1.000 vínculos. La segunda carga no propuso duplicados. Al retirar un permiso en plena sesión se bloqueó la tableta afectada y el otro alumno pudo continuar.
- **Para el bloque 9**, comprobar cómo representa el cliente una negativa inicial y una retirada posterior. La plantilla rechaza «denegado». «Pendiente» conserva la autorización previa. Para retirarla se necesita «revocado», fecha y referencia de evidencia.
- Se decodificaron las 782 grabaciones en Chrome y se cotejaron con las de los tres ZIP por nombre, duración y señal de audio.

### Segunda ronda tras las mejoras de las tabletas

- Con el índice plegable, en las diez resoluciones de Chrome se veían la pregunta de prueba, las cuatro opciones, el botón de continuar y la ayuda sin desplazarse. Se comprobó también que el icono de preparación se descarga correctamente. Conviene repetir la prueba con enunciados largos en las tabletas del centro.
- Al cortar la red, cambiar dos veces de opción y reconectar, se guardó la última selección y se recuperó al sustituir la tableta. La respuesta pendiente se conserva en memoria mientras la página siga abierta y la sesión esté activa. El envío final y la petición de ayuda requieren una acción del alumno.
- Se interrumpió la respuesta del servidor después de registrar una confirmación profesional. El navegador reintentó con la misma referencia y quedó una sola confirmación en el historial. En otra prueba, las cuatro sesiones táctiles recibieron sus confirmaciones.
- Con 60 sesiones de la API se recuperaron las 600 respuestas, se completaron 50 entregas y se confirmaron 10 avisos sin duplicados. Las 60 sesiones se cerraron y los dispositivos se pudieron volver a preparar. El 95 % de los guardados tardó hasta 757 ms en este entorno local.

## Resultado de la revisión local del 16 de diciembre de 2026

Se ejecutaron 112 pruebas de Node.js, 7 de Playwright y los 10 recorridos de navegador de esta guía con datos de prueba. Todos pasaron. Esta revisión queda pendiente de contraste en el entorno de destino y en las tabletas del centro.

El SQL se ejecutó dos veces en PostgreSQL 17 desde una base vacía y desde las versiones 009, 014 y 023. La demo mantuvo sus 1.034 versiones de preguntas. Se comprobó el rechazo de historiales con huecos y versiones desconocidas, y la reversión del lote tras provocar un error en la 019.

La huella SHA-256 del ZIP 001–023 revisado es `a03ce06ad68f9b9952e84dbabb5541a5388c287082db7f1b818f81393bba5eab`. Si se modifica el paquete, repetir las comprobaciones y registrar la nueva huella.

## Comprobaciones antes de enviar

1. Ejecutar `npm ci` y `npm run verify` con Node.js 24 y `QUESTIONNAIRE_TEST_DATABASE_URL` en una base PostgreSQL exclusiva de pruebas, distinta de `DATABASE_URL`. Comprobar que las pruebas de PostgreSQL se han ejecutado.
2. En una demo recién preparada, ejecutar `npm run test:e2e`. Revisar el acceso de los seis roles y el panel familiar.
3. Probar los recorridos de navegador de la tabla inferior, cada uno en una copia limpia de la demo. Reservar un ensayo con las tabletas físicas del centro para revisar la entrega, la conectividad y la sustitución de un dispositivo.
4. Si cambia alguna migración o documento incluido, regenerar el [ZIP 001–023](../entrega-migracion-bbdd-001-023.zip) con `python scripts/package-migrations.py` desde la raíz. Requiere Python 3 y Node.js. El SQL procede de `server/migrations`. Comprobar la huella SHA-256 que imprime el generador y el listado de archivos en `SHA256SUMS`.
5. Seguir la [guía de BBDD](entrega-migracion-bbdd.md) en una copia restaurada del entorno de destino. Verificar los privilegios del rol de aplicación, el arranque, la carga de preguntas y MP3 y la recuperación desde copia de seguridad.
6. Registrar las respuestas del cliente y los resultados de aceptación. Mantener el piloto con datos reales desactivado hasta completar los [requisitos de activación](../README.md#limites-y-activacion-real).

## Recorridos de navegador

Los scripts de `test/browser/` usan Python, Playwright, Chrome y Chromium. Arrancar la demo en `http://localhost:3197` con `PORT=3197` y `APP_ORIGIN` correspondiente. Para las pruebas con URL propia, usar estas variables en la terminal de pruebas.

```powershell
$env:QUESTIONNAIRE_E2E_BASE_URL = 'http://localhost:3197'
$env:EVALUATION_DEMO_URL = 'http://localhost:3197'
$env:UNICORNIO_E2E_BASE_URL = 'http://localhost:3197'
$env:COMPANION_E2E_BASE_URL = 'http://localhost:3197'
python -X utf8 test/browser/quarterly-flow.py
```

| Archivo | Qué verificar |
| --- | --- |
| `enrollment.py` | Altas, vista previa, cambios simultáneos y revocación |
| `enrollment-example.py` | Ejemplo por perfil, 75 cuentas, CSV filtrable, tres grupos, respuesta con usuario y sin emparejamiento, retirada, cambio de contraseña, restablecimiento y protección de datos ajenos |
| `family-siblings.py` | Varios tutores e hijos, vínculos y cambio de centro |
| `territory.py` | Ámbito territorial, historial y traslados |
| `evaluation-design.py` | Banco, audio versionado, publicación y entrega del cuestionario |
| `classroom-tablets.py` | Emparejamiento, dos orientaciones, guardado al reconectar, sustitución, envío interrumpido y reintento de confirmación de ayuda |
| `questionnaire-smoke.py` | Permiso externo, apertura, respuesta, ayuda y avisos a profesional y familia |
| `quarterly-flow.py` | Orden alfabético, exclusión por edad y permiso, revocación y comparación de tres trimestres. Con cinco alumnos se muestra la media y con cuatro se protege el dato. |
| `companion-media-smoke.py` | Presentación y recursos audiovisuales |
| `login-stale-csrf-smoke.py` | Recuperación del inicio de sesión con token caducado |
| `session-security.py` | Renovación y cierre por inactividad. Configurar `SESSION_IDLE_MINUTES=0.2` solo en el servidor desechable de esta prueba. |

