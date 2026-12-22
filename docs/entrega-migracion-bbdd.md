# Entrega de PostgreSQL · Proyecto Unicornio

El paquete `entrega-migracion-bbdd-001-024.zip` contiene el esquema y los cambios de datos de las 24 migraciones. Se puede partir de una base vacía o de un historial consecutivo y conocido, incluidas las versiones 009 y 014. El destino es `024-invitation-activation`.

Para el equipo de BBDD basta este ZIP. Los paquetes anteriores se conservan como históricos. Una instalación con la versión 023 solo necesita el cambio 024. Evita encadenarlos.

## Antes de cambiar la base

1. Ensaya primero en una restauración aislada con PostgreSQL 17 o una versión compatible. Comprueba que se puede restaurar el respaldo. Reserva una ventana sin escrituras, despliegues ni otros procesos de migración.
2. Descomprime el ZIP en una carpeta nueva. `SHA256SUMS` contiene la huella SHA-256 de cada archivo. Contrasta también la huella del ZIP con la proporcionada por el equipo de entrega.
3. Ejecuta `docs/preflight-migracion-bbdd.sql` con el rol DDL. Comprueba base, esquema activo, propietarios, permisos de creación y disponibilidad de `pgcrypto`. El rol debe poder modificar los objetos existentes e instalar la extensión si falta.
4. Si existe `unicornio_migrations`, consulta `SELECT id, applied_at FROM unicornio_migrations ORDER BY id` y contrasta el listado con `docs/postcheck-migracion-bbdd.sql`. Detente si hay huecos, versiones desconocidas o tablas de Unicornio sin historial. Revisa con el equipo cualquier dato de negocio en `unicornio_collections` antes de continuar.
5. Comprueba los duplicados indicados al final del preflight antes de la 003 y resuelve cualquier exceso de administradores activos antes de la 009. La 006 revisa textos legales y datos sensibles heredados. Estima los tiempos y bloqueos con un volumen representativo.

## Elige una vía de ejecución

Ambas vías usan las migraciones de `server/migrations/index.js`. Ejecuta solo una y conserva los mensajes de la sesión sin datos personales ni secretos.

### Opción A · pgAdmin o psql

Con la sesión del rol DDL en la base y el esquema previstos, ejecuta completo `migracion-unicornio-001-024.sql` en la herramienta de consultas de pgAdmin. Con psql y la conexión ya configurada puedes usar el siguiente comando.

```sh
psql -X -v ON_ERROR_STOP=1 -f migracion-unicornio-001-024.sql
```

El SQL comprueba el historial, omite el tramo ya aplicado y agrupa todos los cambios pendientes en una transacción. Mantiene los bloqueos hasta el final. Si falla, revisa el primer error y ejecuta `ROLLBACK` si la sesión sigue en una transacción abortada. La última consulta debe indicar 24 migraciones en la base y el esquema previstos.

### Opción B · Ejecutor de la aplicación

Desde la raíz del ZIP descomprimido, usa Node.js 24 e instala con `npm ci --omit=dev`. Inyecta `MIGRATION_DATABASE_URL` desde el gestor de secretos con un rol DDL separado del rol de `DATABASE_URL`. Conserva `MIGRATION_DATABASE_SSL_MODE=verify-full` y configura `MIGRATION_DATABASE_CA` cuando la CA sea privada. El modo `disable` queda reservado a pruebas locales aisladas sin TLS.

Ejecuta `npm run migrate`. El ejecutor consulta el historial por identificador y confirma cada migración en una transacción independiente. El tiempo máximo por sentencia es de 60 segundos. Si una falla, las anteriores quedan confirmadas. Tras corregir la causa, repite el comando. Al finalizar debe aparecer `Migraciones aplicadas correctamente con el rol DDL.`

## Validación posterior

Ejecuta `docs/postcheck-migracion-bbdd.sql`. En pgAdmin puedes ejecutar cada consulta por separado para ver todos los resultados.

- Deben aparecer 24 versiones y cero filas en las dos consultas de diferencias. Estas comprueban los identificadores y una selección de tablas, columnas, índices y políticas recientes.
- Comprueba `pgcrypto`, las cinco tablas con RLS habilitado y forzado, sus políticas y los tres índices listados. Debe haber como máximo un administrador activo.
- Comprueba los contadores de recifrado, que incluyen los valores heredados aún en claro. Si RLS limita la visibilidad del rol, la consulta devuelve `NULL` y BBDD debe verificar los totales con un procedimiento autorizado. Mantén la activación detenida hasta confirmar ambos ceros y resolver cualquier dato de negocio heredado. Conserva las políticas de acceso durante la revisión.
- Repite la comprobación de privilegios con el rol de aplicación. Debe ser `NOBYPASSRLS`, sin DDL ni permisos de `UPDATE` o `DELETE` en `unicornio_audit_events`. Revisa también los permisos de las tablas nuevas.
- Comprueba el arranque y el acceso por rol en pruebas antes de reabrir las escrituras. Para deshacer cambios ya confirmados se necesita restaurar la copia o aplicar una migración correctiva revisada.

## Alcance del paquete

| Versiones | Cambios principales |
| --- | --- |
| 001–009 | Cuestionarios, identidad, sesiones, centros, grupos, auditoría, RLS, controles de abuso y administrador de emergencia |
| 010–014 | Varias áreas por campaña, versiones por edad y políticas de lectura y escritura |
| 015–018 | Banco de preguntas, audios, procesos de evaluación, categorías, territorio y traslados |
| 019–021 | Tabletas, altas, permisos externos, historial y procedencia |
| 022–023 | Revisión de alertas, confirmación de ayuda y acceso familiar por vínculo vigente |
| 024 | Activación por invitación de una ficha existente sin duplicar permisos ni vínculos |

La creación de base, roles, permisos y secretos corresponde a BBDD. El paquete excluye semillas, datos personales, grabaciones y contenido del banco. Los datos del banco y los MP3 se distribuyen con la aplicación. La conversión de datos heredados y el recifrado pendiente se gestionan por separado. Nunca ejecutes la semilla de demo sobre datos reales.
