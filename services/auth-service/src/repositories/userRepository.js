const PUBLIC_COLUMNS = ['id', 'email', 'name', 'role', 'created_at'];

/** @param {import('knex').Knex} knex */
export function createUserRepository(knex) {
  return {
    findByEmail: (email) => knex('users').where({ email: email.toLowerCase() }).first(),
    findById: (id) => knex('users').select(PUBLIC_COLUMNS).where({ id }).first(),
    async create(user, trx = knex) {
      const [row] = await trx('users')
        .insert({ ...user, email: user.email.toLowerCase() })
        .returning(PUBLIC_COLUMNS);
      return row;
    },
  };
}
