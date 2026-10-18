import bcrypt from 'bcryptjs';
import { DEMO_EMAILS, DEMO_IDS } from '@shipstream/contracts';

/** Demo accounts (documented in the README). Idempotent: safe to run on every start. */
export async function seed(knex) {
  const users = [
    {
      id: DEMO_IDS.adminUserId,
      email: DEMO_EMAILS.admin,
      name: 'Asha Admin',
      role: 'ADMIN',
      password: 'Admin@12345',
    },
    {
      id: DEMO_IDS.merchantUserId,
      email: DEMO_EMAILS.merchant,
      name: 'Mohan Merchant',
      role: 'MERCHANT',
      password: 'Merchant@12345',
    },
    {
      id: DEMO_IDS.customerUserId,
      email: DEMO_EMAILS.customer,
      name: 'Chitra Customer',
      role: 'CUSTOMER',
      password: 'Customer@12345',
    },
  ];
  for (const u of users) {
    await knex('users')
      .insert({
        id: u.id,
        email: u.email,
        name: u.name,
        role: u.role,
        password_hash: await bcrypt.hash(u.password, 10),
      })
      .onConflict('email')
      .ignore();
  }
}
