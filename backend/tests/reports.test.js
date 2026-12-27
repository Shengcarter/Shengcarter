'use strict';

const { DateTime } = require('luxon');
const { signIn, db } = require('./helpers');
const settings = require('../src/services/settingsService');
const { createAnthropicProvider } = require('../src/services/insights/anthropicProvider');

// The real one would call the Claude API.
jest.mock('../src/services/insights/anthropicProvider', () => ({
  createAnthropicProvider: jest.fn(({ model }) => ({ name: 'anthropic', model, narrate: async () => ({ summary: `Written by ${model}`, recommendations: [], model }) })),
}));

describe('reports', () => {
  let admin;
  let today;

  beforeAll(async () => {
    admin = await signIn();
    await settings.load();
    today = DateTime.now().setZone(settings.get('system.timezone')).toISODate();
    // Make sure there is at least one sale and one expense today.
    const service = await db.queryOne("SELECT s.id, es.employee_id FROM services s JOIN employee_services es ON es.service_id = s.id WHERE s.is_active = 1 LIMIT 1");
    await admin.post('/sales', { items: [{ type: 'service', serviceId: service.id, employeeId: service.employee_id, consumption: [] }], payments: [{ method: 'cash', amount: 1000000 }] });
    const category = await db.queryOne("SELECT id FROM expense_categories WHERE slug = 'supplies'");
    await admin.post('/expenses', { categoryId: category.id, expenseDate: today, amount: 25000, description: 'Report test supplies', paymentMethod: 'cash' });
  });

  test('sales report totals match the database', async () => {
    const res = await admin.get(`/reports/sales?from=${today}&to=${today}`);
    expect(res.status).toBe(200);
    const s = res.body.data.summary;
    // Reports cover the signed-in branch (other tests sell in branches of their own).
    const branch = await db.queryOne('SELECT id FROM branches WHERE is_default = 1');
    const db1 = await db.queryOne(
      "SELECT COUNT(*) AS n, SUM(total) AS gross, SUM(tax_amount) AS tax FROM sales WHERE branch_id = ? AND status = 'completed' AND sold_at >= ? AND sold_at < ?",
      [branch.id, new Date(res.body.data.period.start), new Date(res.body.data.period.end)],
    );
    expect(s.count).toBe(Number(db1.n));
    expect(s.gross).toBe(Number(db1.gross));
    expect(s.net).toBe(Number(db1.gross) - Number(db1.tax));
    const seriesTotal = res.body.data.series.reduce((sum, p) => sum + p.gross, 0);
    expect(seriesTotal).toBe(s.gross);
  });

  test('a voided sale is not counted as money received', async () => {
    const cash = async () => (await admin.get(`/reports/sales?from=${today}&to=${today}`)).body.data.paymentMethods.find((m) => m.method === 'cash');
    const before = await cash();
    const product = await db.queryOne("SELECT id FROM products WHERE is_retail = 1 AND status = 'active' AND quantity >= 1 ORDER BY id LIMIT 1");
    const sale = (await admin.post('/sales', { items: [{ type: 'product', productId: product.id, quantity: 1 }], payments: [{ method: 'cash', amount: 1000000 }] })).body.data;
    expect((await cash()).received).toBe(before.received + sale.total);
    expect((await admin.post(`/sales/${sale.id}/void`, { reason: 'Entered twice' })).status).toBe(200);
    expect(await cash()).toEqual(before);
  });

  test('profit = net sales − cost of goods − expenses', async () => {
    const res = await admin.get(`/reports/profit?from=${today}&to=${today}`);
    const s = res.body.data.summary;
    expect(s.netSales).toBe(s.grossSales - s.tax);
    expect(s.grossProfit).toBe(s.netSales - s.cogs);
    expect(s.netProfit).toBe(s.grossProfit - s.expenses);
    expect(s.expenses).toBeGreaterThanOrEqual(25000);
  });

  test('customer, service, staff, inventory, expense and branch reports respond', async () => {
    for (const type of ['customers', 'services', 'staff', 'inventory', 'expenses', 'branches']) {
      const res = await admin.get(`/reports/${type}?from=${today}&to=${today}`);
      expect(res.status).toBe(200);
      expect(res.body.data.summary).toBeTruthy();
    }
  });

  test('exports produce PDF, Excel and CSV files carrying the system name', async () => {
    const pdf = await admin.get(`/reports/sales/export?format=pdf&from=${today}&to=${today}`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/application\/pdf/);
    expect(pdf.body.slice(0, 4).toString()).toBe('%PDF');

    const xlsx = await admin.download(`/reports/profit/export?format=xlsx&from=${today}&to=${today}`);
    expect(xlsx.status).toBe(200);
    expect(xlsx.body.slice(0, 2).toString()).toBe('PK'); // zip container

    const csv = await admin.get(`/reports/expenses/export?format=csv&from=${today}&to=${today}`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('ZOLA STYLISH MANAGEMENT SYSTEM');
    expect(csv.text).toContain('Expense report');
  });

  test('invalid periods are rejected', async () => {
    const res = await admin.get('/reports/sales?from=2026-05-10&to=2026-05-01');
    expect(res.status).toBe(422);
  });

  test('insights work without an AI provider', async () => {
    const res = await admin.get('/insights');
    expect(res.status).toBe(200);
    expect(res.body.data.source).toBe('rules');
    expect(Array.isArray(res.body.data.findings)).toBe(true);
    expect(res.body.data.summary).toMatch(/salon/);
  });

  test('the AI provider, key and model saved in Settings are used', async () => {
    const save = (values) => admin.put('/settings/integrations', values);
    expect((await save({ ai_provider: 'openai' })).status).toBe(422); // was offered, never worked
    expect((await save({ ai_provider: 'anthropic', ai_api_key: 'sk-test-123', ai_model: 'claude-test-model' })).status).toBe(200);
    try {
      expect((await admin.get('/insights')).body.data).toMatchObject({ source: 'anthropic', summary: 'Written by claude-test-model' });
      expect(createAnthropicProvider).toHaveBeenCalledWith({ apiKey: 'sk-test-123', model: 'claude-test-model' });
    } finally {
      await save({ ai_provider: 'rule_based', ai_api_key: null, ai_model: '' });
    }
    expect((await admin.get('/insights')).body.data.ai.configured).toBe(false);
  });

  test('dashboard adapts to the role', async () => {
    const res = await admin.get('/dashboard');
    expect(res.status).toBe(200);
    expect(res.body.data.sales).toBeTruthy();
    expect(res.body.data.finance).toBeTruthy();
  });
});
