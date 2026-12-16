# Preparación de la entrega

## Decisiones pendientes del cliente

| Bloque del anexo | Situación actual | Pendiente |
| --- | --- | --- |
| 9 · Permisos | Se admite el alta manual y la importación CSV con historial por alumno y centro. | Confirmar el canal, el formato, la referencia de la evidencia y cómo se comunicarán las revocaciones. |
| 12 · Audios | Las generales mantienen su enunciado. En las específicas adaptadas se muestra el periodo de dos meses en pantalla y se conservan las grabaciones actuales. | Confirmar si el periodo debe leerse. Revisar por separado las cuatro grabaciones de seguridad que se refieren al momento actual. |

El reparto de tabletas del bloque 10 propone números por orden alfabético solo al alumnado habilitado para la sesión. El profesional relaciona los dispositivos con la lista y entrega las tabletas identificadas físicamente. El alumno puede empezar sin introducir un número.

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
| `family-siblings.py` | Varios tutores e hijos, vínculos y cambio de centro |
| `territory.py` | Ámbito territorial, historial y traslados |
| `evaluation-design.py` | Banco, audio versionado, publicación y entrega del cuestionario |
| `classroom-tablets.py` | Emparejamiento, sustitución, recuperación de conexión y confirmación de ayuda |
| `questionnaire-smoke.py` | Permiso externo, apertura, respuesta, ayuda y avisos a profesional y familia |
| `quarterly-flow.py` | Orden alfabético, exclusión por edad y permiso, revocación y comparación de tres trimestres. Con cinco alumnos se muestra la media y con cuatro se protege el dato. |
| `companion-media-smoke.py` | Presentación y recursos audiovisuales |
| `login-stale-csrf-smoke.py` | Recuperación del inicio de sesión con token caducado |
| `session-security.py` | Renovación y cierre por inactividad. Configurar `SESSION_IDLE_MINUTES=0.2` solo en el servidor desechable de esta prueba. |

