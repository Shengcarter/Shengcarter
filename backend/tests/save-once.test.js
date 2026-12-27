'use strict';

const crypto = require('crypto');
const { signIn, getApp, db, request, uniquePhone } = require('./helpers');
const { prune } = require('../src/utils/saveOnce');

/**
 * A form whose answer was lost is sent again with the same Idempotency-Key:
 * whatever it is, it is saved once and answered the same way.
 */
describe('forms sent again after a lost answer', () => {
  let admin;
  let product;
  let supplier;
  let customer;
  const today = new Date().toISOString().slice(0, 10);
  const newKey = () => crypto.randomBytes(16).toString('hex');
  const send = async (url, body, key) => request(await getApp()).post(`/api${url}`).set('Authorization', `Bearer ${admin.token}`).set('Idempotency-Key', key).send(body);
  const count = async (table, where = '1 = 1', params = []) => Number((await db.queryOne(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, params)).n);

  /** Sent twice at the same moment and once more later; then again with a change. */
  async function sendRepeatedly(url, body, change) {
    const key = newKey();
    const both = await Promise.all([send(url, body, key), send(url, body, key)]);
    const later = await send(url, body, key);
    for (const res of [both[1], later]) {
      expect(res.status).toBe(both[0].status);
      expect(res.body).toEqual(both[0].body);
    }
    expect(both[0].body.success).toBe(true);
    const changed = await send(url, { ...body, ...change }, key);
    expect(changed.status).toBe(409);
    expect(changed.body.message).toMatch(/already saved/);
    return both[0].body.data;
  }

  beforeAll(async () => {
    admin = await signIn();
    product = (await admin.post('/products', { name: 'Once Shampoo', sku: `ONCE-${Date.now()}`, purchasePrice: 1000, sellingPrice: 5000, unit: 'bottle', openingStock: 20, isRetail: true })).body.data;
    supplier = await db.queryOne('SELECT id FROM suppliers WHERE is_active = 1 LIMIT 1');
    customer = (await admin.post('/customers', { fullName: 'Once Customer', phone: uniquePhone() })).body.data;
  });

  test('a payment on a balance', async () => {
    const sale = (await admin.post('/sales', { customerId: customer.id, items: [{ type: 'product', productId: product.id, quantity: 2 }] })).body.data;
    expect(sale.balanceDue).toBe(sale.total);
    const alerts = () => count('notifications', "type = 'payment.received' AND link = ?", [`/pos/sales/${sale.id}`]);
    await sendRepeatedly(`/sales/${sale.id}/payments`, { method: 'cash', amount: 1000 }, { amount: 2000 });
    expect(await count('payments', 'sale_id = ?', [sale.id])).toBe(1);
    expect((await admin.get(`/sales/${sale.id}`)).body.data.balanceDue).toBe(sale.total - 1000);
    // The rest, sent again: paid, not "already fully paid".
    const before = await alerts();
    const rest = { key: newKey(), body: { method: 'cash', amount: sale.total } };
    const [first, again] = [await send(`/sales/${sale.id}/payments`, rest.body, rest.key), await send(`/sales/${sale.id}/payments`, rest.body, rest.key)];
    expect([first.status, again.status]).toEqual([200, 200]);
    expect(again.body.message).toBe(first.body.message); // "Give change: 1000"
    expect(await alerts()).toBe(before * 2); // each person is told once per payment
  });

  test('a purchase with its stock and first payment, and a later payment', async () => {
    const stock = async () => Number((await db.queryOne('SELECT quantity FROM products WHERE id = ?', [product.id])).quantity);
    const before = await stock();
    const body = { supplierId: supplier.id, purchaseDate: today, items: [{ productId: product.id, quantity: 5, unitCost: 1000 }], receiveNow: true, initialPayment: { amount: 1000, paymentMethod: 'cash' } };
    const purchases = await count('purchases');
    const purchase = await sendRepeatedly('/purchases', body, { notes: 'Changed' });
    expect(await count('purchases')).toBe(purchases + 1);
    expect(await stock()).toBe(before + 5);
    await sendRepeatedly(`/purchases/${purchase.id}/payments`, { amount: 1500, paymentMethod: 'cash', paymentDate: today }, { amount: 1 });
    expect(Number((await db.queryOne('SELECT amount_paid FROM purchases WHERE id = ?', [purchase.id])).amount_paid)).toBe(2500);
  });

  test('an expense, a stock change and loyalty points', async () => {
    const category = await db.queryOne("SELECT id FROM expense_categories WHERE slug = 'supplies'");
    const expense = { categoryId: category.id, expenseDate: today, amount: 7000, description: 'Saved once', paymentMethod: 'cash' };
    await sendRepeatedly('/expenses', expense, { amount: 8000 });
    expect(await count('expenses', "description = 'Saved once'")).toBe(1);
    const moved = await sendRepeatedly('/inventory/adjust', { productId: product.id, type: 'damage', quantity: 1, reason: 'Broken once' }, { quantity: 2 });
    expect(moved.after).toBe(moved.before - 1);
    expect(await count('inventory_transactions', "reason = 'Broken once'")).toBe(1);
    const points = (await db.queryOne('SELECT loyalty_points AS p FROM customers WHERE id = ?', [customer.id])).p;
    expect((await sendRepeatedly(`/customers/${customer.id}/loyalty/adjust`, { points: 50, reason: 'Gift' }, { points: 60 })).balance).toBe(points + 50);

    // Two forms with the same content are two expenses, and so is a request without an id.
    await send('/expenses', expense, newKey());
    await admin.post('/expenses', expense);
    expect(await count('expenses', "description = 'Saved once'")).toBe(3);
  });

  test('a refused form saves nothing, so the corrected one goes through with the same id', async () => {
    const key = newKey();
    const body = { productId: product.id, type: 'stock_out', quantity: 100000, reason: 'Typing mistake' };
    expect((await send('/inventory/adjust', body, key)).status).toBeGreaterThanOrEqual(400);
    expect((await send('/inventory/adjust', { ...body, quantity: 1 }, key)).status).toBe(200);
    // Old ids are cleaned up at night; recent ones stay.
    await db.query('UPDATE saved_requests SET created_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 31 DAY) WHERE request_id = ?', [key]);
    const before = await count('saved_requests');
    await prune();
    expect(await count('saved_requests')).toBe(before - 1);
  });
});
