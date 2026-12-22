const id = '024-invitation-activation';

const sql = `
  alter table unicornio_invitations
    add column activation_user_id uuid references unicornio_users(id);
`;

module.exports = { id, sql };
