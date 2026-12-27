'use strict';

const { signIn, db } = require('./helpers');

const stock = async (id) => (await db.queryOne('SELECT quantity FROM products WHERE id = ?', [id])).quantity;

describe('inventory', () => {
  let admin;
  let product;

  beforeAll(async () => {
    admin = await signIn();
    const res = await admin.post('/products', { name: `Test Serum ${Date.now()}`, sku: `TST-${Date.now()}`, purchasePrice: 8000, sellingPrice: 15000, unit: 'bottle', minStock: 3, openingStock: 10, isRetail: true });
    expect(res.status).toBe(201);
    product = res.body.data;
  });

  test('the till can load more than 100 products at once', async () => {
    const before = (await admin.get('/products?limit=100')).body.pagination.total;
    const branch = await db.queryOne('SELECT branch_id FROM products WHERE id = ?', [product.id]);
    const values = Array.from({ length: Math.max(0, 101 - before) }, (_, i) => [branch.branch_id, `Bulk Product ${i}`, `BULK-${i}`, 'piece', 0]);
    if (values.length) await db.query('INSERT INTO products (branch_id, name, sku, unit, min_stock) VALUES ?', [values]);
    try {
      const res = await admin.get('/products?limit=1000');
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBeGreaterThan(100);
      expect(res.body.pagination.limit).toBe(1000);
      expect((await admin.get('/products?limit=1001')).status).toBe(422);
      // Other lists keep their limit of 100.
      expect((await admin.get('/customers?limit=1000')).status).toBe(422);
    } finally {
      await db.query("DELETE FROM products WHERE sku LIKE 'BULK-%'");
    }
  });

  test('opening stock is recorded in the ledger', async () => {
    expect(await stock(product.id)).toBe(10);
    const row = await db.queryOne("SELECT quantity_change FROM inventory_transactions WHERE product_id = ? AND type = 'opening'", [product.id]);
    expect(row.quantity_change).toBe(10);
  });

  test('receiving a purchase increases stock and updates the cost price', async () => {
    const supplier = await db.queryOne('SELECT id FROM suppliers WHERE is_active = 1 LIMIT 1');
    const res = await admin.post('/purchases', { supplierId: supplier.id, purchaseDate: new Date().toISOString().slice(0, 10), items: [{ productId: product.id, quantity: 6, unitCost: 7500 }], receiveNow: true });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('received');
    expect(await stock(product.id)).toBe(16);
    expect(Number((await db.queryOne('SELECT purchase_price FROM products WHERE id = ?', [product.id])).purchase_price)).toBe(7500);
  });

  test('a purchase whose first payment is refused is not saved', async () => {
    const supplier = await db.queryOne('SELECT id FROM suppliers WHERE is_active = 1 LIMIT 1');
    const count = async () => (await db.queryOne('SELECT COUNT(*) AS n FROM purchases')).n;
    const before = await count();
    const buy = (amount) => admin.post('/purchases', {
      supplierId: supplier.id, purchaseDate: new Date().toISOString().slice(0, 10), items: [{ productId: product.id, quantity: 1, unitCost: 7500 }],
      receiveNow: true, initialPayment: { amount, paymentMethod: 'cash' },
    });
    const refused = await buy(75000);
    expect(refused.status).toBe(422);
    expect(refused.body.errors[0].message).toMatch(/exceeds the balance/);
    expect(await count()).toBe(before);
    expect(await stock(product.id)).toBe(16);

    const corrected = await buy(7500);
    expect(corrected.status).toBe(201);
    expect(corrected.body.data).toMatchObject({ status: 'received', amountPaid: 7500, paymentStatus: 'paid' });
    expect(await stock(product.id)).toBe(17);
    await admin.post('/inventory/adjust', { productId: product.id, type: 'adjustment', quantity: 16, reason: 'Back to the count the next tests use' });
  });

  test('a purchase received and cancelled at the same moment is only one of the two', async () => {
    const supplier = await db.queryOne('SELECT id FROM suppliers WHERE is_active = 1 LIMIT 1');
    const start = await stock(product.id);
    let received = 0;
    for (let i = 0; i < 4; i += 1) {
      const { id } = (await admin.post('/purchases', { supplierId: supplier.id, purchaseDate: new Date().toISOString().slice(0, 10), items: [{ productId: product.id, quantity: 2, unitCost: 7500 }] })).body.data;
      const [receive, cancel] = await Promise.all([admin.post(`/purchases/${id}/receive`), admin.post(`/purchases/${id}/cancel`)]);
      expect([receive.status, cancel.status].sort()).toEqual([200, 400]);
      expect((await db.queryOne('SELECT status FROM purchases WHERE id = ?', [id])).status).toBe(receive.status === 200 ? 'received' : 'cancelled');
      received += receive.status === 200 ? 2 : 0;
    }
    expect(await stock(product.id)).toBe(start + received);
    if (received) await admin.post('/inventory/adjust', { productId: product.id, type: 'stock_out', quantity: received, reason: 'Test' });
    expect(await stock(product.id)).toBe(start);
  });

  test('sales deduct stock and adjustments cannot make it negative', async () => {
    const sale = await admin.post('/sales', { items: [{ type: 'product', productId: product.id, quantity: 4 }], payments: [{ method: 'cash', amount: 100000 }] });
    expect(sale.status).toBe(201);
    expect(await stock(product.id)).toBe(12);

    const damaged = await admin.post('/inventory/adjust', { productId: product.id, type: 'damage', quantity: 2, reason: 'Broken in storage' });
    expect(damaged.status).toBe(200);
    expect(await stock(product.id)).toBe(10);

    const tooMany = await admin.post('/inventory/adjust', { productId: product.id, type: 'stock_out', quantity: 50, reason: 'Test' });
    expect(tooMany.status).toBe(422);
    expect(await stock(product.id)).toBe(10);
  });

  test('stock counts record the difference, and the ledger always matches the stock', async () => {
    const count = await admin.post('/inventory/adjust', { productId: product.id, type: 'adjustment', quantity: 7, reason: 'Monthly count' });
    expect(count.status).toBe(200);
    expect(await stock(product.id)).toBe(7);
    const sum = await db.queryOne('SELECT SUM(quantity_change) AS total FROM inventory_transactions WHERE product_id = ?', [product.id]);
    expect(Number(sum.total)).toBe(7);
  });

  test('products at or below minimum stock raise a low-stock alert', async () => {
    await admin.post('/inventory/adjust', { productId: product.id, type: 'stock_out', quantity: 5, reason: 'Moved to other branch' });
    const sale = await admin.post('/sales', { items: [{ type: 'product', productId: product.id, quantity: 1 }], payments: [{ method: 'cash', amount: 50000 }] });
    expect(sale.status).toBe(201);
    const low = await admin.get('/products?stock=low');
    expect(low.body.data.some((p) => p.id === product.id)).toBe(true);
    const alert = await db.queryOne("SELECT id FROM notifications WHERE type = 'inventory.low_stock' AND link LIKE ?", [`%product=${product.id}%`]);
    expect(alert).toBeTruthy();
  });
});
