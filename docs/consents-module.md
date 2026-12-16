# Autorizaciones de evaluación y consentimientos familiares

## Permiso externo por alumno y centro

Las campañas nuevas usan la autorización externa. Un profesional de un grupo asignado o un administrador registra los cambios en `/altas.html`. El centro, el estado, la fecha y la referencia de la evidencia permiten comprobar la autorización. La procedencia se guarda con el cambio y por defecto es «Centro». El formato definitivo de intercambio con el cliente sigue pendiente de confirmación.

| Estado | Efecto para la evaluación |
| --- | --- |
| `PENDING` | Falta una autorización registrada. El alumno queda fuera del reparto de tabletas. |
| `ACCEPTED` | El alumno puede participar si le corresponde una versión por edad, pertenece al grupo y cumple las condiciones de la sesión. |
| `REVOKED` | Se interrumpen las asignaciones activas afectadas. Una nueva autorización requiere registro manual y otra referencia de evidencia. |

La importación CSV tiene vista previa y confirmación. Las modificaciones manuales comprueban la revisión vigente y la fecha. `unicornio_external_permissions` conserva el estado actual y `unicornio_external_permission_history` registra los cambios. La familia ve el estado, el centro y la fecha por cada hijo vinculado. La evidencia queda fuera de esta consulta.

### API de evaluación

- `GET /api/enrollment/family/evaluation-permissions` y `GET /api/enrollment/students/:id/evaluation-permission` permiten a la familia consultar sus vínculos activos.
- `GET /api/enrollment/groups/:id` y `GET /api/enrollment/groups/:id/students/:student/history` permiten revisar el grupo y el historial dentro del ámbito autorizado.
- `POST /api/enrollment/preview` y `POST /api/enrollment/confirm` procesan los archivos de altas.
- `PUT /api/enrollment/permission` registra una autorización o una revocación.

## Solicitudes de consentimiento en la aplicación

Las solicitudes vinculadas a textos legales mantienen su propio historial. En las campañas anteriores a la migración 020 puede seguir aplicándose el consentimiento de campaña cuando falta un permiso externo. Una solicitud general aceptada no habilita por sí sola una evaluación nueva.

En producción, `unicornio_family_links` admite varios hijos por familia y varios tutores por alumno. Al consultar una ficha se comprueban el vínculo y las cuentas activas. Al cambiar de centro, las solicitudes pendientes del anterior se conservan en el historial de solo lectura y el permiso externo se consulta en el centro actual.

Los estados de las solicitudes son `PENDING`, `ACCEPTED`, `REJECTED`, `REVOKED` y `EXPIRED`. Las familias gestionan sus propias solicitudes. El administrador gestiona las versiones de textos legales. Los textos de demo son provisionales.

### API de consentimientos y textos

- `GET /api/consents`
- `POST /api/consents`
- `GET /api/consents/:id`
- `POST /api/consents/:id/accept`
- `POST /api/consents/:id/reject`
- `POST /api/consents/:id/revoke`
- `POST /api/consents/:id/expire`
- `GET /api/consents/:id/audit`
- `GET /api/students/:studentId/consent-status`
- `GET /api/legal-text-versions`
- `POST /api/legal-text-versions`
- `GET /api/legal-text-versions/active`
- `POST /api/legal-text-versions/:id/activate`
- `POST /api/legal-text-versions/:id/deactivate`

## Pruebas

En una demo aislada, `test/browser/enrollment.py` cubre importación y revocación. `family-siblings.py` comprueba varios tutores, la retirada del vínculo y los traslados. `questionnaire-smoke.py` verifica que la familia puede consultar el permiso y recibir un aviso de ayuda sin tener que aceptar una solicitud nueva por campaña. Véase la [lista de comprobaciones](next-steps.md).
