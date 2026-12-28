'use strict';

const { signIn, uniquePhone, nextWorkingDay, db, DEMO } = require('./helpers');

/** A price changed while booking belongs to that booking only, and is what the till charges. */
describe('price agreed when booking', () => {
  let admin;
  let desk;
  let employee;
  let customer;
  let day;
  let fixed; // one fixed price, general formula
  let kufumua; // 2,000–20,000 in bands
  let steaming; // only 10,000 / 15,000 / 20,000 / 25,000
  let performed; // what the stylist did before

  const at = (minutes) => {
    const [h, m] = day.start.split(':').map(Number);
    const total = h * 60 + m + minutes;
    return `${day.date}T${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  };
  const book = (who, services, minutes) => who.post('/appointments', {
    customerId: customer, employeeIds: [employee], startTime: at(minutes),
    serviceIds: services.map(([id]) => id),
    servicePrices: services.filter(([, price]) => price !== undefined).map(([serviceId, price]) => ({ serviceId, price })),
  });
  const cancel = (id) => admin.post(`/appointments/${id}/status`, { status: 'cancelled', reason: 'Test' });
  const log = async (id) => (await db.query("SELECT description FROM activity_logs WHERE entity_type = 'appointment' AND entity_id = ? ORDER BY id", [id])).map((r) => r.description);

  beforeAll(async () => {
    admin = await signIn();
    desk = await signIn(DEMO.receptionist);
    const byName = async (name) => (await db.queryOne('SELECT id FROM services WHERE name = ?', [name])).id;
    [kufumua, steaming] = [await byName('Kufumua'), await byName('Steaming')];
    const category = await db.queryOne('SELECT id FROM service_categories LIMIT 1');
    fixed = (await admin.post('/services', { categoryId: category.id, name: `Agreed Style ${Date.now()}`, price: 5000, durationMinutes: 30 })).body.data.id;
    employee = (await db.queryOne("SELECT id FROM employees WHERE is_bookable = 1 AND status = 'active' ORDER BY id LIMIT 1")).id;
    performed = (await db.query('SELECT service_id AS id FROM employee_services WHERE employee_id = ?', [employee])).map((r) => r.id);
    await admin.put(`/employees/${employee}/services`, { serviceIds: [...performed, fixed, kufumua, steaming] });
    customer = (await admin.post('/customers', { fullName: 'Agreed Price', phone: uniquePhone() })).body.data.id;
    day = await nextWorkingDay(employee, 70);
  });

  // Other tests pick a service someone performs.
  afterAll(() => admin.put(`/employees/${employee}/services`, { serviceIds: performed }));

  test('the front desk changes it for one booking, and it stays when the booking is moved', async () => {
    const res = await book(desk, [[fixed, 10000], [kufumua]], 0);
    expect(res.status).toBe(201);
    const { id } = res.body.data;
    expect(res.body.data.services.map((s) => [s.price, s.priceEdited])).toEqual([[10000, true], [2000, false]]);
    expect(res.body.data.totalPrice).toBe(12000);
    expect((await log(id))[0]).toMatch(/Price changed: Agreed Style \d+ 5,000 → 10,000$/);
    expect(Number((await db.queryOne('SELECT price FROM services WHERE id = ?', [fixed])).price)).toBe(5000);

    const moved = await desk.patch(`/appointments/${id}/reschedule`, { startTime: at(120) });
    expect(moved.status).toBe(200);
    expect(moved.body.data.totalPrice).toBe(12000);
    expect((await log(id)).at(-1)).not.toMatch(/Price/);

    const usual = await desk.patch(`/appointments/${id}`, { servicePrices: [] });
    expect(usual.body.data.services.map((s) => [s.price, s.priceEdited])).toEqual([[5000, false], [2000, false]]);
    expect(usual.body.data.totalPrice).toBe(7000);
    expect((await log(id)).at(-1)).toMatch(/10,000 → 5,000$/);
    await cancel(id);
  });

  test('the till charges it, and the money split and commission follow', async () => {
    const appointment = (await book(admin, [[fixed, 10000]], 0)).body.data;
    // The visit is today (it is booked far ahead to stay clear of other tests).
    await db.query('UPDATE appointments SET start_time = UTC_TIMESTAMP(), end_time = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 30 MINUTE) WHERE id = ?', [appointment.id]);
    const checkout = (await desk.get(`/sales/appointment/${appointment.id}`)).body.data;
    expect(checkout.agreedPrices).toEqual([{ serviceId: fixed, price: 10000 }]);

    const line = (price) => ({ type: 'service', serviceId: fixed, employeeIds: [employee], quantity: 1, consumption: [], price });
    const refused = [
      await desk.post('/sales/quote', { items: [line(10000)] }), // not for this booking
      await desk.post('/sales/quote', { appointmentId: appointment.id, items: [line(4000)] }), // not the agreed price
      await desk.post('/sales', { customerId: customer, appointmentId: appointment.id, items: [line(4000)], payments: [{ method: 'cash', amount: 4000 }] }),
    ];
    for (const res of refused) {
      expect(res.status).toBe(422);
      expect(res.body.errors[0].message).toMatch(/fixed price/);
    }
    const quote = await desk.post('/sales/quote', { appointmentId: appointment.id, items: [line(10000)] });
    expect(quote.body.data.total).toBe(10000);

    const sale = await desk.post('/sales', { customerId: customer, appointmentId: appointment.id, items: [line(10000)], payments: [{ method: 'cash', amount: 10000 }] });
    expect(sale.status).toBe(201);
    expect([sale.body.data.total, sale.body.data.balanceDue]).toEqual([10000, 0]);
    // General formula 30 / 50 / 50 of 10,000: operations 3,000, staff 3,500, salon 3,500.
    const split = await db.queryOne('SELECT price, operations_amount AS operations, staff_pool AS staff, salon_profit AS profit FROM sale_item_finance WHERE sale_id = ?', [sale.body.data.id]);
    expect(Object.values(split).map(Number)).toEqual([10000, 3000, 3500, 3500]);
  });

  test('only prices the till can charge are accepted', async () => {
    const refused = [
      [kufumua, 5500, /no financial rule for 5,500/],
      [kufumua, 25000, /between 2,000 and 20,000/],
      [steaming, 12000, /no financial rule for 12,000/],
      [fixed, 0, /greater than zero/],
      [fixed, -5, /greater than zero/],
    ];
    for (const [service, price, message] of refused) {
      const res = await book(desk, [[service, price]], 240);
      expect(res.status).toBe(422);
      expect(res.body.errors[0].field).toMatch(/^servicePrices/);
      expect(res.body.errors[0].message).toMatch(message);
    }
    const ok = await book(desk, [[kufumua, 8000], [steaming, 15000]], 240);
    expect(ok.body.data.totalPrice).toBe(23000);
    await cancel(ok.body.data.id);
  });
});
