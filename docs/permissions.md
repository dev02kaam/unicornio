# Permisos por perfil

La aplicación comprueba el rol y el ámbito de cada operación. En producción, el acceso depende de las asignaciones y los vínculos relacionales vigentes. Los campos históricos `schoolId`, `groupId` y `linkedStudentId` por sí solos no conceden acceso.

| Rol | Acceso dentro de su ámbito | Restricciones principales |
| --- | --- | --- |
| STUDENT | Perfil propio, cuestionarios asignados, estado de participación y solicitud de ayuda | Sin acceso a resultados, otros perfiles ni cambios de centro, grupo o rol |
| FAMILY | Hijos con vínculo activo, estado de autorización externa por centro, solicitudes propias y avisos familiares | Sin edición del permiso externo, respuestas ni puntuaciones |
| TEACHER | Estructura de grupos asignados y estado operativo mínimo | Sin resultados, respuestas ni alertas clínicas |
| PROFESSIONAL | Grupos asignados, altas, permisos externos, procesos, campañas, tabletas, alertas a su cargo e informes agregados | La revisión individual exige una alerta que autorice el acceso. La transferencia retira el acceso asociado al anterior responsable |
| SCHOOL | Estructura y estado operativo del centro, invitaciones y solicitudes de consentimiento de su ámbito | Sin respuestas, resultados ni notas clínicas |
| ADMIN | Administración, altas, permisos externos, identidad y textos legales | Sin acceso clínico ordinario |

La revisión individual se registra en auditoría. El informe trimestral protege las agrupaciones con menos de cinco participantes y distingue las revisiones que solo cambian el audio. El acceso desde una tableta se limita a la asignación y sesión de aula vigentes.

Consulta [autorizaciones y consentimientos](consents-module.md) para distinguir la consulta familiar del registro del permiso externo.
