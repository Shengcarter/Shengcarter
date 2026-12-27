'use strict';

const crypto = require('crypto');
const zlib = require('zlib');
const { signIn, uniquePhone, db } = require('./helpers');

async function pick() {
  const service = await db.queryOne(
    `SELECT s.id, s.price, es.employee_id
     FROM services s JOIN employee_services es ON es.service_id = s.id JOIN employees e ON e.id = es.employee_id
     WHERE s.is_active = 1 AND e.status = 'active' ORDER BY s.id LIMIT 1`,
  );
  const product = await db.queryOne("SELECT id, name, selling_price, purchase_price, quantity FROM products WHERE is_retail = 1 AND status = 'active' AND quantity >= 5 ORDER BY id LIMIT 1");
  return { service, product };
}

/** The text of a PDF made by PDFKit: compressed page streams with hexadecimal strings. */
function pdfText(buffer) {
  const raw = buffer.toString('latin1');
  let text = '';
  for (const [, body] of raw.matchAll(/FlateDecode[^]*?stream\n([^]*?)\nendstream/g)) {
    const page = zlib.inflateSync(Buffer.from(body, 'latin1')).toString('latin1');
    for (const [, hex] of page.matchAll(/<([0-9a-f]+)>/g)) text += Buffer.from(hex, 'hex').toString('latin1');
  }
  return text;
}

describe('POS transactions', () => {
  let admin;
  let customerId;
  let tax;

  beforeAll(async () => {
    admin = await signIn();
    customerId = (await admin.post('/customers', { fullName: 'POS Customer', phone: uniquePhone() })).body.data.id;
    const settings = await admin.get('/settings');
    tax = { mode: settings.body.data.financial.tax_mode, rate: Number(settings.body.data.financial.tax_rate) };
  });

  test('completes a sale with server-calculated totals, stock, commission and loyalty', async () => {
    const { service, product } = await pick();
    const items = [
      { type: 'service', serviceId: service.id, employeeId: service.employee_id, consumption: [] },
      { type: 'product', productId: product.id, quantity: 2 },
    ];
    const quote = await admin.post('/sales/quote', { customerId, items, discount: { type: 'percentage', value: 10 } });
    expect(quote.status).toBe(200);
    const q = quote.body.data;

    const subtotal = Number(service.price) + Number(product.selling_price) * 2;
    expect(q.subtotal).toBe(subtotal);
    expect(q.discountAmount).toBe(Math.round(subtotal * 0.1));
    if (tax.mode === 'exclusive') expect(q.total).toBe(Math.round((subtotal - q.discountAmount) * (1 + tax.rate / 100)));

    const tendered = Math.ceil(q.total / 10000) * 10000 + 10000;
    const res = await admin.post('/sales', { customerId, items, discount: { type: 'percentage', value: 10 }, payments: [{ method: 'cash', amount: tendered }] });
    expect(res.status).toBe(201);
    const sale = res.body.data;
    expect(sale.total).toBe(q.total);
    expect(sale.changeDue).toBe(tendered - q.total);
    expect(sale.paymentStatus).toBe('paid');
    expect(sale.invoiceNumber).toMatch(/^INV-\d{6}$/);

    const after = await db.queryOne('SELECT quantity FROM products WHERE id = ?', [product.id]);
    expect(after.quantity).toBe(product.quantity - 2);
    const ledger = await db.queryOne("SELECT quantity_change FROM inventory_transactions WHERE reference_type = 'sale' AND reference_id = ?", [sale.id]);
    expect(ledger.quantity_change).toBe(-2);

    // The stylist's commission is their share of the service split (no products used here):
    // price after discount → 30% operations → 50% staff pool.
    const line = sale.items.find((i) => i.itemType === 'service');
    const finance = await db.queryOne('SELECT * FROM sale_item_finance WHERE sale_item_id = ?', [line.id]);
    expect(Number(finance.price)).toBe(Number(line.netAmount));
    expect(Number(finance.operations_amount)).toBe(Math.round(Number(line.netAmount) * 0.3));
    expect(Number(finance.staff_pool)).toBe(Math.round((Number(line.netAmount) - Number(finance.operations_amount)) * 0.5));
    const commission = await db.queryOne('SELECT amount FROM commissions WHERE sale_id = ?', [sale.id]);
    expect(Number(commission.amount)).toBe(Number(finance.staff_pool));

    const customer = await db.queryOne('SELECT loyalty_points, visit_count, total_spent FROM customers WHERE id = ?', [customerId]);
    expect(customer.visit_count).toBe(1);
    expect(Number(customer.total_spent)).toBe(sale.total);
    expect(customer.loyalty_points).toBe(sale.loyaltyPointsEarned);
  });

  test('prices sent by the browser are ignored', async () => {
    const { service } = await pick();
    const res = await admin.post('/sales', {
      items: [{ type: 'service', serviceId: service.id, employeeId: service.employee_id, consumption: [], unitPrice: 1 }],
      payments: [{ method: 'cash', amount: 99999999 }],
      total: 1,
    });
    expect(res.status).toBe(201);
    expect(res.body.data.subtotal).toBe(Number(service.price));

    // A fixed-price service cannot be charged at another price.
    const cheaper = await admin.post('/sales', {
      items: [{ type: 'service', serviceId: service.id, employeeId: service.employee_id, consumption: [], price: 1 }],
      payments: [{ method: 'cash', amount: 99999999 }],
    });
    expect(cheaper.status).toBe(422);
    expect(cheaper.body.errors[0]).toMatchObject({ field: 'items.0.price', message: expect.stringMatching(/fixed price/) });
  });

  test('a failed sale changes nothing (transaction rollback)', async () => {
    const { product } = await pick();
    const before = await db.queryOne('SELECT quantity FROM products WHERE id = ?', [product.id]);
    const seq = await db.queryOne("SELECT current_value FROM sequences WHERE name = 'invoice'");
    const res = await admin.post('/sales', { items: [{ type: 'product', productId: product.id, quantity: before.quantity + 1 }], payments: [{ method: 'cash', amount: 99999999 }] });
    expect(res.status).toBe(422);
    expect((await db.queryOne('SELECT quantity FROM products WHERE id = ?', [product.id])).quantity).toBe(before.quantity);
    expect((await db.queryOne("SELECT current_value FROM sequences WHERE name = 'invoice'")).current_value).toBe(seq.current_value);
  });

  test('payment rules: no change from cards, walk-ins pay in full', async () => {
    const { service } = await pick();
    const items = [{ type: 'service', serviceId: service.id, employeeId: service.employee_id, consumption: [] }];
    const card = await admin.post('/sales', { items, payments: [{ method: 'card', amount: Number(service.price) * 3 }] });
    expect(card.status).toBe(422);
    const walkInPartial = await admin.post('/sales', { items, payments: [{ method: 'cash', amount: 1000 }] });
    expect(walkInPartial.status).toBe(422);
  });

  test('partial payment leaves a balance that can be settled later', async () => {
    const { service } = await pick();
    const items = [{ type: 'service', serviceId: service.id, employeeId: service.employee_id, consumption: [] }];
    const res = await admin.post('/sales', { customerId, items, payments: [{ method: 'mobile_money', amount: 1000, reference: 'MP-TEST' }] });
    expect(res.status).toBe(201);
    expect(res.body.data.paymentStatus).toBe('partial');
    const balance = res.body.data.balanceDue;
    const settle = await admin.post(`/sales/${res.body.data.id}/payments`, { method: 'cash', amount: balance });
    expect(settle.status).toBe(200);
    expect(settle.body.data.paymentStatus).toBe('paid');
    expect(settle.body.data.balanceDue).toBe(0);
  });

  test('refund restores stock, reverses commission and customer statistics', async () => {
    const { service, product } = await pick();
    const items = [{ type: 'service', serviceId: service.id, employeeId: service.employee_id, consumption: [] }, { type: 'product', productId: product.id, quantity: 1 }];
    const q = (await admin.post('/sales/quote', { customerId, items })).body.data;
    const sale = (await admin.post('/sales', { customerId, items, payments: [{ method: 'cash', amount: q.total }] })).body.data;
    const stockBefore = (await db.queryOne('SELECT quantity FROM products WHERE id = ?', [product.id])).quantity;
    const customerBefore = await db.queryOne('SELECT visit_count, total_spent FROM customers WHERE id = ?', [customerId]);

    const refund = await admin.post(`/sales/${sale.id}/refund`, { reason: 'Test refund' });
    expect(refund.status).toBe(200);
    expect(refund.body.data.status).toBe('refunded');
    expect((await db.queryOne('SELECT quantity FROM products WHERE id = ?', [product.id])).quantity).toBe(stockBefore + 1);
    const commission = await db.queryOne('SELECT status FROM commissions WHERE sale_id = ?', [sale.id]);
    expect(commission.status).toBe('reversed');
    const net = await db.queryOne('SELECT SUM(amount) AS net FROM payments WHERE sale_id = ?', [sale.id]);
    expect(Number(net.net)).toBe(0);
    const customerAfter = await db.queryOne('SELECT visit_count, total_spent FROM customers WHERE id = ?', [customerId]);
    expect(customerAfter.visit_count).toBe(customerBefore.visit_count - 1);
    expect(Number(customerAfter.total_spent)).toBe(Number(customerBefore.total_spent) - sale.total);

    const twice = await admin.post(`/sales/${sale.id}/refund`, { reason: 'Again' });
    expect(twice.status).toBe(409);
  });

  test('simultaneous checkouts get unique, consecutive invoice numbers and exact stock', async () => {
    const { product } = await pick();
    const before = (await db.queryOne('SELECT quantity FROM products WHERE id = ?', [product.id])).quantity;
    const results = await Promise.all(
      Array.from({ length: 5 }, () => admin.post('/sales', { items: [{ type: 'product', productId: product.id, quantity: 1 }], payments: [{ method: 'cash', amount: 1000000 }] })),
    );
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    const numbers = results.map((r) => Number(r.body.data.invoiceNumber.slice(4))).sort((a, b) => a - b);
    expect(new Set(numbers).size).toBe(5);
    expect(numbers[4] - numbers[0]).toBe(4);
    expect((await db.queryOne('SELECT quantity FROM products WHERE id = ?', [product.id])).quantity).toBe(before - 5);
  });

  test('a sale sent again after a lost answer is saved once', async () => {
    const { product } = await pick();
    const stock = async () => (await db.queryOne('SELECT quantity FROM products WHERE id = ?', [product.id])).quantity;
    const requestId = crypto.randomBytes(16).toString('hex');
    // The whole stock: a second sale could not even be made, but the cashier must still get the first one back.
    const cart = { requestId, items: [{ type: 'product', productId: product.id, quantity: product.quantity }], payments: [{ method: 'cash', amount: 100000000 }] };

    // A refused try saves nothing, so the corrected cart goes through with the same id.
    expect((await admin.post('/sales', { ...cart, payments: [] })).status).toBe(422);
    const [first, second] = await Promise.all([admin.post('/sales', cart), admin.post('/sales', cart)]);
    const third = await admin.post('/sales', cart);
    expect([first.status, second.status, third.status]).toEqual([201, 201, 201]);
    const { id, invoiceNumber, ...sale } = first.body.data;
    expect([second.body.data.id, third.body.data.id]).toEqual([id, id]);
    expect(sale).not.toHaveProperty('requestHash');
    expect(await stock()).toBe(0);

    // Changed after it was saved: neither saved again nor silently dropped.
    const changed = await admin.post('/sales', { ...cart, notes: 'Changed' });
    expect(changed.status).toBe(409);
    expect(changed.body.message).toContain(invoiceNumber);

    expect((await admin.post(`/sales/${id}/void`, { reason: 'Test' })).status).toBe(200);
    expect(await stock()).toBe(product.quantity);
  });

  test('receipts and invoices are generated as PDF', async () => {
    const list = await admin.get('/sales?limit=1');
    const id = list.body.data[0].id;
    for (const format of ['a4', 'thermal']) {
      const doc = await admin.get(`/sales/${id}/document?format=${format}`);
      expect(doc.status).toBe(200);
      expect(doc.headers['content-type']).toMatch(/application\/pdf/);
      expect(doc.body.slice(0, 4).toString()).toBe('%PDF');
    }
  });

  test('receipts and invoices of a cancelled sale say so', async () => {
    const { product } = await pick();
    for (const [action, word] of [['void', 'VOIDED'], ['refund', 'REFUNDED']]) {
      const { id } = (await admin.post('/sales', { items: [{ type: 'product', productId: product.id, quantity: 1 }], payments: [{ method: 'cash', amount: 1000000 }] })).body.data;
      const documents = () => Promise.all(['a4', 'thermal'].map(async (format) => pdfText((await admin.get(`/sales/${id}/document?format=${format}`)).body)));
      for (const text of await documents()) {
        expect(text).toContain(product.name);
        expect(text).not.toContain(word);
      }
      expect((await admin.post(`/sales/${id}/${action}`, { reason: 'Entered twice' })).status).toBe(200);
      const [invoice, receipt] = await documents();
      expect(invoice).toContain(word);
      expect(invoice).toContain('Entered twice');
      expect(receipt).toContain(`*** ${word} ***`);
    }
  });
});
