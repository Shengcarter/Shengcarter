'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const config = require('../src/config');
const db = require('../src/config/database');
const backupService = require('../src/services/backupService');
const { signIn, ADMIN, DEMO, getApp, request, uniquePhone } = require('./helpers');

describe('backups', () => {
  test('an administrator can create, download and delete a backup', async () => {
    const admin = await signIn();
    const created = await admin.post('/backups', {});
    expect(created.status).toBe(201);
    const backup = created.body.data;
    expect(backup.status).toBe('completed');
    expect(backup.filename).toMatch(/^zola-backup-\d{8}-\d{6}\.sql\.gz$/);

    const file = await admin.download(`/backups/${backup.id}/download`);
    expect(file.status).toBe(200);
    const sql = zlib.gunzipSync(file.body).toString('utf8');
    expect(sql).toContain('ZOLA STYLISH MANAGEMENT SYSTEM database backup');
    expect(sql).toContain('CREATE TABLE `sales`');
    expect(sql).toMatch(/INSERT INTO `customers`/);

    expect((await admin.delete(`/backups/${backup.id}`)).status).toBe(200);
    expect((await admin.get(`/backups/${backup.id}/download`)).status).toBe(404);
  });

  test('a backup made while the salon is selling holds every sale with its payment', async () => {
    const admin = await signIn();
    const product = await db.queryOne("SELECT id, quantity FROM products WHERE is_retail = 1 AND status = 'active' ORDER BY id LIMIT 1");
    await db.query('UPDATE products SET quantity = 100000 WHERE id = ?', [product.id]);
    const made = [];
    let selling = true;
    const till = async () => {
      while (selling) {
        const res = await admin.post('/sales', { items: [{ type: 'product', productId: product.id, quantity: 1 }], payments: [{ method: 'cash', amount: 1000000 }] });
        made.push(res.body.data.id);
      }
    };
    const tills = [till(), till(), till()];
    const { id } = (await admin.post('/backups', {})).body.data;
    selling = false;
    await Promise.all(tills);
    await db.query('UPDATE products SET quantity = ? WHERE id = ?', [product.quantity, product.id]);

    const sql = zlib.gunzipSync((await admin.download(`/backups/${id}/download`)).body).toString('utf8');
    const lines = (table) => sql.split('\n').filter((l) => l.startsWith(`INSERT INTO \`${table}\` `)).join('\n');
    const ids = (text, pattern) => new Set([...text.matchAll(pattern)].map((m) => Number(m[1])).filter((n) => made.includes(n)));
    const sales = ids(lines('sales'), /\((\d+),'INV-/g); // (id, invoice number, …
    const paid = ids(lines('payments'), /\(\d+,(\d+),/g); // (id, sale id, …
    expect(made.length).toBeGreaterThan(sales.size); // sales went on after the backup's moment
    expect(sales).toEqual(paid);
    await admin.delete(`/backups/${id}`);
  });

  test('backups are never publicly reachable and require backups.manage', async () => {
    const admin = await signIn();
    const { filename, id } = (await admin.post('/backups', {})).body.data;
    const server = await getApp();
    expect((await request(server).get('/api/backups')).status).toBe(401);
    expect((await request(server).get(`/api/backups/${id}/download`)).status).toBe(401);
    // No public path serves backup files (unknown paths fall back to the web app page).
    for (const url of [`/storage/backups/${filename}`, `/backups/${filename}`, `/uploads/../backups/${filename}`, `/uploads/..%2fbackups/${filename}`]) {
      const res = await request(server).get(url).buffer(true);
      const body = Buffer.isBuffer(res.body) ? res.body : Buffer.from(res.text || '');
      expect(res.headers['content-type'] || '').not.toMatch(/gzip|octet-stream/);
      expect(body.slice(0, 2).equals(Buffer.from([0x1f, 0x8b]))).toBe(false);
    }
    const accountant = await signIn(DEMO.accountant);
    expect((await accountant.post('/backups', {})).status).toBe(403);
    expect((await accountant.get(`/backups/${id}/download`)).status).toBe(403);
    await admin.delete(`/backups/${id}`);
  });

  test('restoring a backup brings back the earlier data and is recorded in the activity log', async () => {
    const admin = await signIn();
    // Non-ASCII text inside a JSON column must survive the round trip unchanged.
    const unicode = 'Saluni ya Zola — Café ✂️';
    await db.query("INSERT INTO activity_logs (action, metadata) VALUES ('test.unicode', ?)", [JSON.stringify({ name: unicode })]);
    const { id, filename } = (await admin.post('/backups', {})).body.data;
    const [{ total: salesBefore }] = await db.query('SELECT COUNT(*) AS total FROM sales');

    const phone = uniquePhone();
    const added = await admin.post('/customers', { fullName: 'Added After Backup', phone });
    expect(added.status).toBe(201);

    await backupService.restoreFile(path.join(config.paths.backups, filename));

    expect(await db.queryOne('SELECT id FROM customers WHERE phone = ?', [added.body.data.phone])).toBeFalsy();
    const [{ total: salesAfter }] = await db.query('SELECT COUNT(*) AS total FROM sales');
    expect(salesAfter).toBe(salesBefore);
    const backup = await db.queryOne('SELECT status FROM backups WHERE id = ?', [id]);
    expect(backup.status).toBe('completed');
    const log = await db.queryOne("SELECT description FROM activity_logs WHERE action = 'backup.restored' ORDER BY id DESC LIMIT 1");
    expect(log.description).toContain(filename);
    const kept = await db.queryOne("SELECT JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.name')) AS name FROM activity_logs WHERE action = 'test.unicode'");
    expect(kept.name).toBe(unicode);

    // The restored database is fully usable.
    const again = await signIn();
    expect((await again.get('/customers?limit=1')).status).toBe(200);
    await again.delete(`/backups/${id}`);
  });

  test('with an encryption key, backups are encrypted, copied to a second place, and restored only if untouched', async () => {
    const admin = await signIn();
    const copyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zola-backup-copy-'));
    const original = { ...config.backup };
    Object.assign(config.backup, { encryptionKey: 'test-backup-key-0123456789-abcdefghij', copyDir });
    try {
      const { id, filename } = (await admin.post('/backups', {})).body.data;
      expect(filename).toMatch(/\.sql\.gz\.enc$/);
      const full = path.join(config.paths.backups, filename);
      const bytes = fs.readFileSync(full);
      expect(bytes.subarray(0, 8).toString()).toBe('ZOLAENC1');
      expect(() => zlib.gunzipSync(bytes)).toThrow();
      expect(bytes.includes(Buffer.from('CREATE TABLE'))).toBe(false);
      // The second copy is identical.
      expect(fs.readFileSync(path.join(copyDir, filename)).equals(bytes)).toBe(true);

      // A changed byte is detected before anything is run.
      const tampered = path.join(os.tmpdir(), `tampered-${filename}`);
      const altered = Buffer.from(bytes);
      altered[Math.floor(altered.length / 2)] ^= 0xff;
      fs.writeFileSync(tampered, altered);
      const marker = uniquePhone();
      const kept = await admin.post('/customers', { fullName: 'Kept After Tampered Restore', phone: marker });
      await expect(backupService.restoreFile(tampered)).rejects.toThrow(/cannot be decrypted/);
      expect(await db.queryOne('SELECT id FROM customers WHERE phone = ?', [kept.body.data.phone])).toBeTruthy();

      // The wrong key is refused too; the right one restores.
      config.backup.encryptionKey = 'a-different-key-that-is-long-enough-000';
      await expect(backupService.restoreFile(full)).rejects.toThrow(/cannot be decrypted/);
      config.backup.encryptionKey = 'test-backup-key-0123456789-abcdefghij';
      await backupService.restoreFile(full);
      expect(await db.queryOne('SELECT id FROM customers WHERE phone = ?', [kept.body.data.phone])).toBeFalsy();
      fs.rmSync(tampered, { force: true });
      await (await signIn()).delete(`/backups/${id}`);
    } finally {
      Object.assign(config.backup, original);
      fs.rmSync(copyDir, { recursive: true, force: true });
    }
  });

  describe('restoring an uploaded backup (Settings → Backups)', () => {
    jest.setTimeout(180_000);
    const incoming = path.join(config.paths.backups, 'incoming');
    const upload = async (token, file, fields = { password: ADMIN.password }) => {
      const req = request(await getApp()).post('/api/backups/restore').set('Authorization', `Bearer ${token}`);
      for (const [key, value] of Object.entries(fields)) req.field(key, value);
      return Buffer.isBuffer(file) ? req.attach('file', file, 'upload.sql.gz') : req.attach('file', file);
    };
    let made = 0;
    const backupFile = async () => {
      // Labelled, so two backups made in the same second have different names.
      const { filename } = await backupService.createBackup({ label: `test${'abcdefghij'[made++]}` });
      return path.join(config.paths.backups, filename);
    };
    const sqlOf = (file) => zlib.gunzipSync(fs.readFileSync(file)).toString('utf8');
    const customer = (phone) => db.queryOne('SELECT id FROM customers WHERE phone = ?', [phone]);
    const safetyCount = async () => (await db.queryOne("SELECT COUNT(*) AS n FROM backups WHERE filename LIKE '%-beforerestore.%'")).n;
    const incomingEmpty = async () => {
      for (let i = 0; i < 20 && fs.readdirSync(incoming).length; i += 1) await new Promise((r) => setTimeout(r, 50));
      return fs.readdirSync(incoming).length === 0;
    };

    test('anything but a complete backup of this system or an older version is refused, and nothing changes', async () => {
      const admin = await signIn();
      const kept = (await admin.post('/customers', { fullName: 'Kept Through Refusals', phone: uniquePhone() })).body.data;
      const safetyBefore = await safetyCount();
      const full = await backupFile();
      const sql = sqlOf(full);

      const notBackup = await upload(admin.token, Buffer.from('just some text\n'));
      expect(notBackup.status).toBe(422);
      expect(notBackup.body.errors[0]).toMatchObject({ field: 'file', message: expect.stringMatching(/not a backup made by ZOLA STYLISH/) });

      // Only plain rows and table structure: no query, function, file or other engine hidden in an allowed statement.
      const crafted = [
        'GRANT ALL ON *.* TO `someone`;',
        'INSERT INTO `users` (`id`) SELECT 1 FROM mysql.user;',
        'INSERT INTO `users` (`id`) VALUES (SLEEP(86400));',
        "INSERT INTO `users` (`id`) VALUES (LOAD_FILE('/etc/passwd'));",
        "CREATE TABLE `x` (`a` text) SELECT LOAD_FILE('/etc/passwd') AS a;",
        "CREATE TABLE `x` (`a` int) ENGINE=InnoDB DATA DIRECTORY='/tmp';",
        "CREATE TABLE `x` (`a` int) ENGINE=FEDERATED CONNECTION='mysql://u@h/db/t';",
        "CREATE TABLE `x` (`a` int) ENGINE FEDERATED COMMENT='mysql://u@h/db/t';",
        'CREATE TABLE `x` (LIKE `users`);',
        // A quote inside a comment or a `name` must not hide what follows from the check.
        "INSERT INTO `users` (`id`) VALUES (1)-- '\n,((SELECT authentication_string FROM mysql.user LIMIT 1))-- '\n;",
        "CREATE TABLE `x` (`a` text) -- '\nSELECT LOAD_FILE(0x2f) AS a -- '\n;",
        "CREATE TABLE `x` (`a'` text, `b` int) SELECT LOAD_FILE(0x2f) AS a, 1 AS `'`;",
        // A quote that never closes is refused at once, however long the line.
        `INSERT INTO \`users\` (\`id\`) VALUES ('${"\\'".repeat(200_000)};`,
      ];
      for (const statement of crafted) {
        const file = zlib.gzipSync(`-- ZOLA STYLISH MANAGEMENT SYSTEM database backup\n${statement}\n-- End of backup\n`);
        expect([statement, (await upload(admin.token, file)).body.errors?.[0]?.message]).toEqual([statement, expect.stringMatching(/a statement a backup never has/)]);
      }
      // A line longer than any backup has is refused, not read into memory.
      const huge = zlib.gzipSync(Buffer.concat([Buffer.from('-- ZOLA STYLISH MANAGEMENT SYSTEM database backup\nINSERT INTO `users` (`id`) VALUES ('), Buffer.alloc(65 * 1024 * 1024, 0x31)]));
      expect((await upload(admin.token, huge)).body.errors[0].message).toMatch(/longer than any backup has/);

      const truncated = zlib.gzipSync(sql.slice(0, Math.floor(sql.length * 0.6)));
      expect((await upload(admin.token, truncated)).body.errors[0].message).toMatch(/incomplete/);

      const newer = zlib.gzipSync(sql.replace('INSERT INTO `schema_migrations` (`version`, `applied_at`) VALUES (', "INSERT INTO `schema_migrations` (`version`, `applied_at`) VALUES ('999_from_the_future','2030-01-01 00:00:00'),("));
      expect(newer.length).not.toBe(fs.readFileSync(full).length);
      expect((await upload(admin.token, newer)).body.errors[0].message).toMatch(/newer version of the system \(999_from_the_future\)/);

      const wrongPassword = await upload(admin.token, full, { password: 'not-my-password' });
      expect(wrongPassword.status).toBe(422);
      expect(wrongPassword.body.errors[0].field).toBe('password');
      const accountant = await signIn(DEMO.accountant);
      expect((await upload(accountant.token, full, { password: DEMO.accountant.password })).status).toBe(403);

      // Nothing was replaced, no safety backup was needed, uploads were not kept, refusals were logged.
      expect(await customer(kept.phone)).toBeTruthy();
      expect((await admin.get('/customers?limit=1')).status).toBe(200);
      expect(await safetyCount()).toBe(safetyBefore);
      expect(await incomingEmpty()).toBe(true);
      expect((await db.queryOne("SELECT COUNT(*) AS n FROM activity_logs WHERE action = 'backup.restore_refused'")).n).toBeGreaterThanOrEqual(4);
    });

    test('a backup brings back the whole system: safety backup first, everyone signed out, recorded', async () => {
      const admin = await signIn();
      // Due when the backup was made: the system that made it has sent it since.
      await db.query("INSERT INTO message_logs (channel, recipient, body, status, scheduled_at) VALUES ('sms', '+255700000999', 'Restore test', 'queued', UTC_TIMESTAMP() - INTERVAL 1 MINUTE)");
      const full = await backupFile();
      await db.query("DELETE FROM message_logs WHERE body = 'Restore test'");
      const later = await backupFile();
      const added = (await admin.post('/customers', { fullName: 'Added After The Backup', phone: uniquePhone() })).body.data;

      const res = await upload(admin.token, full);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ safetyBackup: expect.stringMatching(/^zola-backup-\d{8}-\d{6}-beforerestore\.sql\.gz$/), unreadableTwoStep: 0 });
      expect(await customer(added.phone)).toBeFalsy();
      // The old session has ended; the backup's accounts sign in.
      expect((await admin.get('/customers?limit=1')).status).toBe(401);
      const again = await signIn();
      const listed = (await again.get('/backups')).body.data.backups.find((b) => b.filename === res.body.data.safetyBackup);
      expect(listed).toMatchObject({ status: 'completed', fileExists: true });
      // A backup made after the restored one is still listed, and the old queued message is not sent again.
      expect((await again.get('/backups')).body.data.backups.map((b) => b.filename)).toContain(path.basename(later));
      expect(await db.queryOne("SELECT status, last_error FROM message_logs WHERE body = 'Restore test'")).toEqual({ status: 'skipped', last_error: 'Not sent: restored from a backup' });
      const log = await db.queryOne("SELECT description FROM activity_logs WHERE action = 'backup.restored' ORDER BY id DESC LIMIT 1");
      expect(log.description).toMatch(/uploaded by Test Administrator/);
      expect(await incomingEmpty()).toBe(true);

      // The safety backup is itself a complete backup: restoring it brings the customer back.
      const undo = await upload(again.token, path.join(config.paths.backups, res.body.data.safetyBackup));
      expect(undo.status).toBe(200);
      expect(await customer(added.phone)).toBeTruthy();
    });

    test('a backup from an older version is brought up to date by the migrations', async () => {
      const admin = await signIn();
      // An installation from before migration 011.
      await db.query('ALTER TABLE sale_item_products DROP COLUMN purchase_cost, DROP COLUMN purchase_unit_cost');
      await db.query('ALTER TABLE sale_item_finance DROP COLUMN purchase_cost');
      await db.query("DELETE FROM schema_migrations WHERE version = '011_products_used_at_selling_price'");
      const old = await backupFile();
      await require('../scripts/migrate')({ silent: true });
      expect(sqlOf(old)).not.toContain('011_products_used_at_selling_price');

      const res = await upload(admin.token, old);
      expect(res.status).toBe(200);
      expect(await db.queryOne("SELECT version FROM schema_migrations WHERE version = '011_products_used_at_selling_price'")).toBeTruthy();
      const columns = await db.query(
        "SELECT table_name AS t FROM information_schema.columns WHERE table_schema = DATABASE() AND column_name = 'purchase_cost' ORDER BY table_name",
      );
      expect(columns.map((c) => c.t)).toEqual(['sale_item_finance', 'sale_item_products']);
      expect(await db.queryOne("SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND column_name = 'purchase_unit_cost'")).toBeTruthy();
      expect((await (await signIn()).get('/sales?limit=1')).status).toBe(200);
    });

    test('a restore that fails half-way puts the data from before back', async () => {
      const admin = await signIn();
      const kept = (await admin.post('/customers', { fullName: 'Kept Through A Failed Restore', phone: uniquePhone() })).body.data;
      // Passes every check, then fails when run: its last insert names a table it never creates.
      const broken = zlib.gzipSync([
        '-- ZOLA STYLISH MANAGEMENT SYSTEM database backup', '',
        'SET NAMES utf8mb4;', 'SET FOREIGN_KEY_CHECKS = 0;',
        'DROP TABLE IF EXISTS `schema_migrations`;', 'CREATE TABLE `schema_migrations` (', '  `version` varchar(100) NOT NULL,', '  PRIMARY KEY (`version`)', ') ENGINE=InnoDB;',
        'DROP TABLE IF EXISTS `users`;', 'CREATE TABLE `users` (', '  `id` int NOT NULL,', '  PRIMARY KEY (`id`)', ') ENGINE=InnoDB;',
        "INSERT INTO `schema_migrations` (`version`) VALUES ('000_baseline');",
        'INSERT INTO `missing_table` (`id`) VALUES (1);',
        'SET FOREIGN_KEY_CHECKS = 1;', '-- End of backup', '',
      ].join('\n'));
      const res = await upload(admin.token, broken);
      expect(res.status).toBe(422);
      expect(res.body.message).toMatch(/the data from before it was put back/);
      expect(await customer(kept.phone)).toBeTruthy();
      // Nothing else changed either: the same session still works.
      expect((await admin.get('/customers?limit=1')).status).toBe(200);
      expect(backupService.isRestoring()).toBe(false);
    });

    test('a backup without an active Super Admin is put back: nobody could manage the system', async () => {
      const admin = await signIn();
      const superAdmins = "UPDATE users u JOIN roles r ON r.id = u.role_id SET u.is_active = ? WHERE r.slug = 'super_admin'";
      await db.query(superAdmins, [0]);
      let file;
      try {
        file = await backupFile();
      } finally {
        await db.query(superAdmins, [1]);
      }
      const res = await upload(admin.token, file);
      expect(res.status).toBe(422);
      expect(res.body.message).toMatch(/no active Super Admin/);
      expect((await admin.get('/customers?limit=1')).status).toBe(200);
    });

    test('a restore cut off by a stopped server is undone when it starts again', async () => {
      const before = await backupFile();
      const phone = uniquePhone();
      await db.query("INSERT INTO customers (code, full_name, phone) VALUES (?, 'Half Restored', ?)", [`CUS-T${Date.now() % 1e8}`, phone]);
      const marker = path.join(config.paths.backups, 'restore-in-progress.json');
      fs.writeFileSync(marker, JSON.stringify({ safety: path.basename(before), file: 'cut-off.sql.gz' }));
      expect(await backupService.recoverInterruptedRestore()).toBe(true);
      expect(await customer(phone)).toBeFalsy();
      expect(fs.existsSync(marker)).toBe(false);
      expect(await backupService.recoverInterruptedRestore()).toBe(false);
    });
  });
});
