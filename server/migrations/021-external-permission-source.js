const id = '021-external-permission-source';
const sql = `
  alter table unicornio_external_permissions add column source text not null default 'Centro';
  alter table unicornio_external_permission_history add column source text not null default 'Centro';
`;
module.exports = { id, sql };
