'use strict';

const { signIn, db, uniquePhone } = require('./helpers');
const seed = require('../scripts/seed');

/** setup.bat runs the seed again on every update, on a salon full of real records. */
test('demo data is never loaded into a salon that has its own records', async () => {
  const demoAccounts = async () => Number((await db.queryOne("SELECT COUNT(*) AS n FROM users WHERE email = 'accountant.demo@zolastylish.local'")).n);
  await (await signIn()).post('/customers', { fullName: 'A Real Customer', phone: uniquePhone() });
  await db.query("UPDATE users SET email = 'moved@test.local' WHERE email = 'accountant.demo@zolastylish.local'");
  const before = process.env.SEED_DEMO_DATA;
  process.env.SEED_DEMO_DATA = 'true';
  try {
    await seed();
    expect(await demoAccounts()).toBe(0);
  } finally {
    process.env.SEED_DEMO_DATA = before;
    await db.query("DELETE FROM users WHERE email = 'accountant.demo@zolastylish.local'");
    await db.query("UPDATE users SET email = 'accountant.demo@zolastylish.local' WHERE email = 'moved@test.local'");
  }
});
