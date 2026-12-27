'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { PassThrough, Transform, Writable } = require('stream');
const readline = require('readline');
const cron = require('node-cron');
const mysql = require('mysql2/promise');
const config = require('../config');
const db = require('../config/database');
const logger = require('../config/logger');
const ApiError = require('../utils/ApiError');
const { camelizeRows, camelizeRow } = require('../utils/case');
const settings = require('./settingsService');
const audit = require('./auditService');

/**
 * Database backups for ZOLA STYLISH MANAGEMENT SYSTEM.
 *
 * A backup is a gzip-compressed SQL file written with plain Node.js (no
 * mysqldump needed, so it works the same on Windows, Linux and Docker). Files
 * live in BACKUP_DIR, outside the public web root, and can only be downloaded
 * by users with the backups.manage permission. Scheduled backups follow the
 * cron expression and retention count in Settings → Backups.
 *
 * Restore with `npm run restore -- <file>` (see scripts/restore.js), or by
 * uploading the file in Settings → Backups (restoreUpload): it is checked in
 * full, a safety backup is made first, the database is replaced and brought up
 * to date with the migrations, and on any failure the safety backup is put
 * back.
 *
 * With BACKUP_ENCRYPTION_KEY set, files are encrypted (.sql.gz.enc) with
 * AES-256-GCM from Node's crypto library, the key derived from the passphrase
 * with scrypt and a random salt per file. A restore checks the whole file is
 * authentic before running any of it. With BACKUP_COPY_DIR set, every backup
 * is also copied there (a USB drive, NAS or cloud-synced folder), so a disk
 * failure or theft of the server does not take the backups with it.
 */

const FILE_PATTERN = /^zola-backup-\d{8}-\d{6}(-[a-z]+)?\.sql\.gz(\.enc)?$/;
// Encrypted file: MAGIC | salt (16) | iv (12) | ciphertext | auth tag (16).
const MAGIC = Buffer.from('ZOLAENC1');
const HEADER = MAGIC.length + 16 + 12;
const TAG = 16;

function encryptionKey() {
  return config.backup.encryptionKey || '';
}

function deriveKey(passphrase, salt) {
  return crypto.scryptSync(passphrase, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

/** A stream that encrypts and writes the header first and the tag last. */
function encryptStream(passphrase) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv);
  let headerSent = false;
  return new Transform({
    transform(chunk, _enc, done) {
      if (!headerSent) {
        this.push(Buffer.concat([MAGIC, salt, iv]));
        headerSent = true;
      }
      done(null, cipher.update(chunk));
    },
    flush(done) {
      if (!headerSent) this.push(Buffer.concat([MAGIC, salt, iv]));
      this.push(cipher.final());
      done(null, cipher.getAuthTag());
    },
  });
}

function startsWith(file, bytes) {
  const fd = fs.openSync(file, 'r');
  const head = Buffer.alloc(bytes.length);
  fs.readSync(fd, head, 0, bytes.length, 0);
  fs.closeSync(fd);
  return head.equals(bytes);
}

/** Is this file an encrypted backup? */
const isEncrypted = (file) => startsWith(file, MAGIC);
const isGzip = (file) => startsWith(file, Buffer.from([0x1f, 0x8b]));

/** The decrypted (still gzipped) content of an encrypted backup, as a stream. */
function decryptStream(file, passphrase) {
  const size = fs.statSync(file).size;
  if (size < HEADER + TAG) throw new Error('The backup file is damaged (too short).');
  const fd = fs.openSync(file, 'r');
  const header = Buffer.alloc(HEADER);
  const tag = Buffer.alloc(TAG);
  fs.readSync(fd, header, 0, HEADER, 0);
  fs.readSync(fd, tag, 0, TAG, size - TAG);
  fs.closeSync(fd);
  const salt = header.subarray(MAGIC.length, MAGIC.length + 16);
  const iv = header.subarray(MAGIC.length + 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv);
  decipher.setAuthTag(tag);
  const source = fs.createReadStream(file, { start: HEADER, end: size - TAG - 1 });
  // A reader that stops early must not leave the file open (the upload is deleted afterwards).
  decipher.on('close', () => source.destroy());
  return source.pipe(decipher);
}

/**
 * Check an encrypted backup can be decrypted and has not been altered, by
 * reading it to the end (the authentication tag is only checked at the end).
 */
async function verifyEncrypted(file, passphrase) {
  try {
    await pipeline(decryptStream(file, passphrase), new Writable({ write: (_c, _e, done) => done() }));
  } catch (error) {
    throw new Error(`The backup cannot be decrypted: the encryption key is wrong or the file was changed or damaged (${error.message}).`);
  }
}

/** Copy a finished backup to BACKUP_COPY_DIR and keep the same number of scheduled copies there. */
async function copyOffServer(full, filename) {
  const dir = config.backup.copyDir;
  if (!dir) return null;
  fs.mkdirSync(dir, { recursive: true });
  await fs.promises.copyFile(full, path.join(dir, filename));
  const keep = Number(settings.get('backup.retention_count')) || 14;
  const scheduled = fs.readdirSync(dir).filter((f) => FILE_PATTERN.test(f) && f.includes('-auto.')).sort().reverse();
  for (const old of scheduled.slice(keep)) fs.rmSync(path.join(dir, old), { force: true });
  return dir;
}
const BATCH = 500;
let scheduledTask = null;
// One backup or restore at a time; while a restore replaces the data, the API answers 503 (app.js).
let running = false;
let restoring = false;
// Set when a failed restore could not put the data from before back: the API stays closed until a restart recovers it.
let broken = false;
const isRestoring = () => restoring || broken;
let activeRequests = 0;

/**
 * For every /api request: while a restore runs everyone else gets 503 (the
 * health check answers that a restore is running); requests in progress are
 * counted, so a restore can wait for them to finish first.
 * shortcut: this lives in one process; with several API processes, stop the others before restoring.
 */
function restoreGate(req, res, next) {
  if (isRestoring()) {
    if (req.path === '/health') return res.json({ success: true, message: 'Restoring a backup', data: { status: 'restoring' } });
    throw new ApiError(503, 'The system is being restored from a backup. Try again in a minute.', { code: 'RESTORE_IN_PROGRESS' });
  }
  activeRequests += 1;
  let released = false;
  req.releaseRestoreGate = () => {
    if (!released) activeRequests -= 1;
    released = true;
  };
  res.on('close', req.releaseRestoreGate);
  return next();
}

function backupDir() {
  fs.mkdirSync(config.paths.backups, { recursive: true });
  return config.paths.backups;
}

/** Absolute path of a backup file, refusing anything outside the backup folder. */
function filePath(filename) {
  if (!FILE_PATTERN.test(filename)) throw ApiError.badRequest('Invalid backup file name');
  const dir = path.resolve(backupDir());
  const full = path.resolve(dir, filename);
  if (path.dirname(full) !== dir) throw ApiError.badRequest('Invalid backup file name');
  return full;
}

/** Dedicated connection: raw strings for dates/decimals/JSON so values round-trip exactly. */
async function dumpConnection() {
  const conn = await mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    allowPublicKeyRetrieval: config.db.allowPublicKeyRetrieval,
    database: config.db.database,
    timezone: 'Z',
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    charset: 'utf8mb4',
    // JSON arrives with the binary charset; decode it as UTF-8 so non-ASCII text survives.
    typeCast: (field, next) => (field.type === 'JSON' ? field.string('utf8') : next()),
  });
  await conn.query("SET time_zone = '+00:00'");
  return conn;
}

function timestamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}-${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}`;
}

async function writeDump(conn, out) {
  const write = (text) =>
    new Promise((resolve, reject) => {
      if (out.write(text)) resolve();
      else out.once('drain', resolve).once('error', reject);
    });
  // Every table as it is at this moment, also while the salon keeps working.
  await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT');
  const [[{ version }]] = await conn.query('SELECT VERSION() AS version');
  await write(`-- ${config.appName} database backup\n-- Database: ${config.db.database}\n-- Created: ${new Date().toISOString()} (UTC)\n-- Server: MySQL ${version}\n\n`);
  await write("SET NAMES utf8mb4;\nSET time_zone = '+00:00';\nSET FOREIGN_KEY_CHECKS = 0;\nSET UNIQUE_CHECKS = 0;\n\n");

  const [tables] = await conn.query(
    "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE' ORDER BY table_name",
    [config.db.database],
  );
  let rowsTotal = 0;
  for (const { name } of tables) {
    const [[create]] = await conn.query(`SHOW CREATE TABLE \`${name}\``);
    await write(`DROP TABLE IF EXISTS \`${name}\`;\n${create['Create Table']};\n`);
    // Generated columns are recalculated by MySQL, so they are not dumped.
    const [columns] = await conn.query(
      `SELECT column_name AS name FROM information_schema.columns
       WHERE table_schema = ? AND table_name = ? AND COALESCE(generation_expression, '') = '' ORDER BY ordinal_position`,
      [config.db.database, name],
    );
    const [keys] = await conn.query(
      "SELECT column_name AS name FROM information_schema.key_column_usage WHERE table_schema = ? AND table_name = ? AND constraint_name = 'PRIMARY' ORDER BY ordinal_position",
      [config.db.database, name],
    );
    const columnList = columns.map((c) => `\`${c.name}\``).join(', ');
    const orderBy = keys.length ? ` ORDER BY ${keys.map((k) => `\`${k.name}\``).join(', ')}` : '';
    for (let offset = 0; ; offset += BATCH) {
      const [rows] = await conn.query({ sql: `SELECT ${columnList} FROM \`${name}\`${orderBy} LIMIT ? OFFSET ?`, rowsAsArray: true }, [BATCH, offset]);
      if (!rows.length) break;
      const values = rows.map((row) => `(${row.map((v) => conn.escape(v)).join(',')})`).join(',');
      await write(`INSERT INTO \`${name}\` (${columnList}) VALUES ${values};\n`);
      rowsTotal += rows.length;
      if (rows.length < BATCH) break;
    }
    await write('\n');
  }
  await write('SET UNIQUE_CHECKS = 1;\nSET FOREIGN_KEY_CHECKS = 1;\n-- End of backup\n');
  return { tables: tables.length, rows: rowsTotal };
}

async function createBackup(options = {}) {
  if (running) throw ApiError.conflict('A backup or restore is already running. Please wait for it to finish.');
  running = true;
  try {
    return await writeBackup(options);
  } finally {
    running = false;
  }
}

/** Write a backup file and its record (the caller holds the `running` lock). */
async function writeBackup({ type = 'manual', ctx = null, label = type === 'scheduled' ? 'auto' : '' } = {}) {
  const passphrase = encryptionKey();
  const filename = `zola-backup-${timestamp()}${label ? `-${label}` : ''}.sql.gz${passphrase ? '.enc' : ''}`;
  const full = filePath(filename);
  const record = await db.query("INSERT INTO backups (filename, type, status, created_by) VALUES (?, ?, 'running', ?)", [filename, type, ctx?.userId || null]);
  const id = record.insertId;
  const started = Date.now();
  let conn;
  try {
    conn = await dumpConnection();
    const gzip = zlib.createGzip({ level: 6 });
    const file = fs.createWriteStream(full, { mode: 0o600 });
    const written = pipeline(gzip, ...(passphrase ? [encryptStream(passphrase)] : []), file);
    const stats = await writeDump(conn, gzip);
    gzip.end();
    await written;
    const size = fs.statSync(full).size;
    await db.query("UPDATE backups SET status = 'completed', size_bytes = ?, completed_at = UTC_TIMESTAMP() WHERE id = ?", [size, id]);
    logger.info({ filename, size, encrypted: Boolean(passphrase), ...stats, ms: Date.now() - started }, 'Backup completed');
    if (ctx) await audit.record(ctx, { action: 'backup.created', entityType: 'backup', entityId: id, description: `Created backup ${filename}`, metadata: { encrypted: Boolean(passphrase) } });
    await applyRetention();
    // The copy kept away from this server. A failed copy does not undo the backup, but is reported.
    try {
      const copiedTo = await copyOffServer(full, filename);
      if (copiedTo) logger.info({ filename, copiedTo }, 'Backup copied');
    } catch (error) {
      logger.error({ err: error, filename }, 'Copying the backup to BACKUP_COPY_DIR failed');
      await audit.record(ctx || {}, { action: 'backup.copy_failed', entityType: 'backup', entityId: id, description: `Copying ${filename} to the second location failed: ${error.message}` });
    }
    return getById(id);
  } catch (error) {
    fs.rmSync(full, { force: true });
    await db.query("UPDATE backups SET status = 'failed', error = ?, completed_at = UTC_TIMESTAMP() WHERE id = ?", [String(error.message).slice(0, 500), id]);
    logger.error({ err: error, filename }, 'Backup failed');
    throw new ApiError(500, 'The backup failed. Check the server log for details.');
  } finally {
    if (conn) await conn.end().catch(() => {});
  }
}

/** Keep only the newest N scheduled backups (manual backups are never removed automatically). */
async function applyRetention() {
  const keep = Number(settings.get('backup.retention_count')) || 14;
  const old = await db.query(
    "SELECT id, filename FROM backups WHERE type = 'scheduled' AND status = 'completed' ORDER BY created_at DESC, id DESC LIMIT 1000 OFFSET ?",
    [keep],
  );
  for (const b of old) {
    fs.rmSync(filePath(b.filename), { force: true });
    await db.query('DELETE FROM backups WHERE id = ?', [b.id]);
  }
}

async function getById(id) {
  const row = await db.queryOne(
    'SELECT b.*, u.full_name AS created_by_name FROM backups b LEFT JOIN users u ON u.id = b.created_by WHERE b.id = ?',
    [id],
  );
  if (!row) throw ApiError.notFound('Backup not found');
  const backup = camelizeRow(row);
  backup.fileExists = fs.existsSync(filePath(backup.filename));
  return backup;
}

async function list() {
  const rows = await db.query(
    'SELECT b.*, u.full_name AS created_by_name FROM backups b LEFT JOIN users u ON u.id = b.created_by ORDER BY b.created_at DESC, b.id DESC LIMIT 200',
  );
  return camelizeRows(rows).map((b) => ({ ...b, fileExists: FILE_PATTERN.test(b.filename) && fs.existsSync(path.join(backupDir(), b.filename)) }));
}

async function downloadInfo(id, ctx) {
  const backup = await getById(id);
  if (backup.status !== 'completed' || !backup.fileExists) throw ApiError.notFound('The backup file is not available');
  await audit.record(ctx, { action: 'backup.downloaded', entityType: 'backup', entityId: id, description: `Downloaded backup ${backup.filename}` });
  return { path: filePath(backup.filename), filename: backup.filename };
}

async function remove(id, ctx) {
  const backup = await getById(id);
  if (backup.status === 'running') throw ApiError.conflict('This backup is still running');
  fs.rmSync(filePath(backup.filename), { force: true });
  await db.query('DELETE FROM backups WHERE id = ?', [id]);
  await audit.record(ctx, { action: 'backup.deleted', entityType: 'backup', entityId: id, description: `Deleted backup ${backup.filename}` });
}

/** (Re)register the scheduled backup from Settings. Called at start-up and when settings change. */
function schedule() {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
  }
  if (!config.jobsEnabled || !settings.get('backup.auto_enabled')) return;
  const expression = settings.get('backup.cron');
  if (!cron.validate(expression)) {
    logger.warn({ expression }, 'Invalid backup schedule — scheduled backups are off');
    return;
  }
  scheduledTask = cron.schedule(
    expression,
    () => createBackup({ type: 'scheduled' }).catch((error) => logger.error({ err: error }, 'Scheduled backup failed')),
    { name: 'scheduled-backup', timezone: settings.get('system.timezone') || 'Africa/Dar_es_Salaam' },
  );
  logger.info({ expression }, 'Scheduled backups enabled');
}

/** A connection for restoring: one statement per query, never several. */
function restoreConnection() {
  return mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    allowPublicKeyRetrieval: config.db.allowPublicKeyRetrieval,
    database: config.db.database,
    charset: 'utf8mb4',
    timezone: 'Z',
  });
}

const MAX_LINE = 64 * 1024 * 1024;
const MAX_STATEMENT = 64 * 1024 * 1024;

/** Passes the SQL text on, failing on a line or a total size no backup has (a crafted file must not exhaust memory). */
function sizeGuard(maxBytes) {
  let total = 0;
  let line = 0;
  return new Transform({
    transform(chunk, _encoding, done) {
      total += chunk.length;
      if (total > maxBytes) return done(new Error('it holds far more data than a backup of this system'));
      const first = chunk.indexOf(10);
      if (first === -1) line += chunk.length;
      else {
        if (line + first > MAX_LINE) return done(new Error('it has a line longer than any backup has'));
        line = chunk.length - chunk.lastIndexOf(10) - 1;
      }
      if (line > MAX_LINE) return done(new Error('it has a line longer than any backup has'));
      return done(null, chunk);
    },
  });
}

/** The SQL text of a backup (encrypted, gzipped or plain) as a stream; a read error reaches the reader. */
function openSql(file, passphrase, maxBytes = Infinity) {
  const out = new PassThrough();
  const stages = isEncrypted(file)
    ? [decryptStream(file, passphrase), zlib.createGunzip()]
    : [fs.createReadStream(file), ...(isGzip(file) ? [zlib.createGunzip()] : [])];
  pipeline(...stages, sizeGuard(maxBytes), out).catch((error) => out.destroy(error));
  return out;
}

/**
 * Read a backup: yields { comment } for each comment line between statements
 * and { sql } for each statement (one ends at a line that ends with ';').
 */
async function* readBackup(file, passphrase, { maxBytes } = {}) {
  const lines = readline.createInterface({ input: openSql(file, passphrase, maxBytes), crlfDelay: Infinity });
  let statement = '';
  for await (const line of lines) {
    if (!statement && (line.startsWith('--') || !line.trim())) {
      if (line.trim()) yield { comment: line };
      continue;
    }
    statement += `${line}\n`;
    if (statement.length > MAX_STATEMENT) throw new Error('it has a statement longer than any backup has');
    if (line.endsWith(';')) {
      yield { sql: statement };
      statement = '';
    }
  }
  // A file that stops in the middle of a statement.
  if (statement.trim()) yield { sql: statement, partial: true };
}

/**
 * Restore a backup file into the configured database. Statements are executed
 * one by one. Used by scripts/restore.js and restoreUpload.
 */
async function restoreFile(file, { onProgress, passphrase = encryptionKey(), log = null } = {}) {
  // An encrypted backup is checked in full before any of it is run.
  if (isEncrypted(file)) {
    if (!passphrase) throw new Error('This backup is encrypted. Set BACKUP_ENCRYPTION_KEY in .env to the key it was made with.');
    await verifyEncrypted(file, passphrase);
  }
  const conn = await restoreConnection();
  let count = 0;
  try {
    for await (const item of readBackup(file, passphrase)) {
      if (!item.sql) continue;
      await conn.query(item.sql);
      count += 1;
      if (onProgress && count % 50 === 0) onProgress(count);
    }
    // The backup that produced this file was still "running" when it was written.
    await conn.query("UPDATE backups SET status = 'completed', completed_at = COALESCE(completed_at, created_at) WHERE status = 'running'");
    // Recorded in the restored database, so the activity log shows when it happened.
    await conn.query(
      `INSERT INTO activity_logs (user_id, action, entity_type, description, metadata)
       VALUES (NULL, 'backup.restored', 'backup', ?, ?)`,
      [(log?.description || `Restored backup ${path.basename(file)} from the server command line`).slice(0, 500), JSON.stringify({ statements: count, ...log?.metadata })],
    );
    return { statements: count };
  } finally {
    await conn.query('SET FOREIGN_KEY_CHECKS = 1').catch(() => {});
    await conn.end();
  }
}

// ---- Restoring an uploaded backup (Settings → Backups) ------------------------------------------

// The statements a backup written by writeDump contains, and nothing else:
// each acts on a table of this database only (no other database, user or file).
const TABLE = '`[A-Za-z0-9_]+`';
const ALLOWED_STATEMENTS = [
  /^SET NAMES utf8mb4;$/,
  /^SET time_zone = '\+00:00';$/,
  /^SET (FOREIGN_KEY_CHECKS|UNIQUE_CHECKS) = [01];$/,
  new RegExp(`^DROP TABLE IF EXISTS ${TABLE};$`),
];
const INSERT_HEAD = new RegExp(`^INSERT INTO ${TABLE} \\(${TABLE}(?:, ${TABLE})*\\) VALUES `);
const CREATE_HEAD = new RegExp(`^CREATE TABLE ${TABLE} \\(`);
// writeDump never writes a comment or a double quote outside quoted text.
const COMMENT_OR_QUOTE = /--|#|\/\*|"/;
// Table structure only: no query, copy of another table, file, other engine or anything that waits.
const CREATE_REFUSED = /\b(SELECT|TABLE|VALUES|LIKE|UNION|DIRECTORY|CONNECTION|LOAD_FILE|OUTFILE|DUMPFILE|SLEEP|BENCHMARK|GET_LOCK)\b|ENGINE\s*(?:=\s*)?(?![=\s]|InnoDB\b)/i;

/**
 * The text of a statement outside its quoted values ('…') and `names`, read
 * left to right as MySQL reads it, in one pass: values become '' and names a
 * space. null when a quote never closes.
 */
function outsideQuotes(sql) {
  let out = '';
  let from = 0;
  for (let i = 0; i < sql.length; i += 1) {
    const quote = sql[i];
    if (quote !== "'" && quote !== '`') continue;
    out += sql.slice(from, i) + (quote === "'" ? "''" : ' ');
    let j = i + 1;
    while (j < sql.length && sql[j] !== quote) j += quote === "'" && sql[j] === '\\' ? 2 : 1;
    if (j >= sql.length) return null;
    i = j;
    from = j + 1;
  }
  return out + sql.slice(from);
}

/** Whether a statement is one writeDump writes: rows hold only quoted values, numbers and NULL; CREATE TABLE only structure. */
function isBackupStatement(sql) {
  const text = sql.trim();
  if (ALLOWED_STATEMENTS.some((rule) => rule.test(text))) return true;
  const head = INSERT_HEAD.exec(text) || CREATE_HEAD.exec(text);
  if (!head) return false;
  const rest = outsideQuotes(text.slice(head[0].length));
  if (rest === null || !rest.endsWith(';') || COMMENT_OR_QUOTE.test(rest)) return false;
  if (text.startsWith('INSERT')) return /^[\s(),.+\-0-9eE]*;$/.test(rest.replace(/NULL|X''|''/g, ''));
  return !CREATE_REFUSED.test(rest);
}
// shortcut: a backup of more than 4 GB of SQL is refused through the web; restore it with npm run restore.
const RESTORE_MAX_SQL_BYTES = 4 * 1024 ** 3;
const INCOMPLETE = 'This backup is incomplete: it stops before the end, perhaps because the download or copy was cut off. Choose a complete backup file.';
const NOT_A_BACKUP = 'This file is not a backup made by ZOLA STYLISH MANAGEMENT SYSTEM. Choose a file downloaded from Settings → Backups.';

/** Database versions this code knows: the baseline and every migration file. */
function knownVersions() {
  const dir = path.join(config.paths.database, 'migrations');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^\d+_.+\.sql$/.test(f)) : [];
  return new Set(['000_baseline', ...files.map((f) => f.replace(/\.sql$/, ''))]);
}

/**
 * Read a whole uploaded backup without changing anything and refuse it unless
 * it is a complete backup of this system, from this version or an older one.
 * @returns {{ statements: number, tables: number, versions: string[] }}
 */
async function inspectBackup(file, passphrase) {
  const refuse = (message) => ApiError.validation([{ field: 'file', message }]);
  // Refuse any other file from its first bytes, before reading it all.
  let head = '';
  try {
    const stream = openSql(file, passphrase);
    for await (const chunk of stream) {
      head = chunk.subarray(0, 200).toString('utf8');
      stream.destroy();
      break;
    }
  } catch {
    /* damaged or not a backup: refused below */
  }
  if (!/^-- .+ database backup\r?\n/.test(head)) throw refuse(NOT_A_BACKUP);
  let first = null;
  let last = null;
  let statements = 0;
  const tables = new Set();
  const versions = new Set();
  try {
    for await (const item of readBackup(file, passphrase, { maxBytes: RESTORE_MAX_SQL_BYTES })) {
      if (item.comment !== undefined) {
        first ??= item.comment;
        last = item.comment;
        continue;
      }
      if (first === null) throw refuse(NOT_A_BACKUP);
      if (item.partial) throw refuse(INCOMPLETE);
      last = null;
      const sql = item.sql.trimEnd();
      if (!isBackupStatement(sql)) {
        throw refuse(`${NOT_A_BACKUP} (It contains a statement a backup never has: “${sql.slice(0, 60)}…”.)`);
      }
      const created = /^CREATE TABLE `([A-Za-z0-9_]+)`/.exec(sql);
      if (created) tables.add(created[1]);
      if (sql.startsWith('INSERT INTO `schema_migrations`')) for (const m of sql.matchAll(/'(\d{3}_[A-Za-z0-9_]+)'/g)) versions.add(m[1]);
      statements += 1;
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw refuse(`This file could not be read as a backup: it is damaged or not a backup (${error.message}).`);
  }
  if (!first || !/^-- .+ database backup$/.test(first)) throw refuse(NOT_A_BACKUP);
  if (last !== '-- End of backup') throw refuse(INCOMPLETE);
  if (!tables.has('schema_migrations') || !tables.has('users')) throw refuse(NOT_A_BACKUP);
  const known = knownVersions();
  const newer = [...versions].filter((v) => !known.has(v));
  if (newer.length) throw refuse(`This backup comes from a newer version of the system (${newer.join(', ')}). Update this system first, then restore it.`);
  return { statements, tables: tables.size, versions: [...versions].sort() };
}

/** Remove every table, so tables an older backup does not have are created fresh by the migrations. */
async function dropAllTables() {
  const conn = await restoreConnection();
  try {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    const [rows] = await conn.query('SELECT table_name AS name, table_type AS type FROM information_schema.tables WHERE table_schema = ?', [config.db.database]);
    for (const { name, type } of rows) await conn.query(`DROP ${type === 'VIEW' ? 'VIEW' : 'TABLE'} IF EXISTS \`${name.replace(/`/g, '``')}\``);
  } finally {
    await conn.end();
  }
}

/**
 * Replace the whole database with a backup, then bring it up to this version
 * exactly as an update does (npm run setup:db): migrations, then the reference
 * data (new permissions, settings, service rules). Demo data is never added.
 */
async function replaceDatabase(file, passphrase, log) {
  await dropAllTables();
  const result = await restoreFile(file, { passphrase, log });
  await require('../../scripts/migrate')({ silent: true });
  const { connect, runSqlFile } = require('../../scripts/lib/db');
  const { ensureServiceRules } = require('../../scripts/lib/serviceRules');
  const conn = await connect();
  try {
    await runSqlFile(conn, path.join(config.paths.database, 'seed.sql'));
    await ensureServiceRules(conn);
  } finally {
    await conn.end();
  }
  return result;
}

// While a restore runs, this file names the safety backup: a server that stopped half-way puts it back when it starts.
const markerPath = () => path.join(config.paths.backups, 'restore-in-progress.json');
const clearRestoreMarker = () => fs.rmSync(markerPath(), { force: true });

/** End every session: after a restore the accounts are the backup's (and its sessions may have been ended since). */
const endAllSessions = () => db.query("UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP(), revoked_reason = 'admin' WHERE revoked_at IS NULL");

/** List every backup file in the folder, also those the restored data does not know (made after it, or the safety backup). */
async function adoptBackupFiles() {
  for (const filename of fs.readdirSync(config.paths.backups).filter((f) => FILE_PATTERN.test(f))) {
    const stat = fs.statSync(path.join(config.paths.backups, filename));
    await db.query(
      "INSERT IGNORE INTO backups (filename, size_bytes, type, status, created_at, completed_at) VALUES (?, ?, ?, 'completed', ?, ?)",
      [filename, stat.size, filename.includes('-auto.') ? 'scheduled' : 'manual', stat.mtime, stat.mtime],
    );
  }
}

/** Wait (up to a limit) until nothing else is using the database: requests in progress and background jobs. */
async function waitUntilIdle(limitMs = 60_000) {
  const jobs = require('../jobs');
  const started = Date.now();
  while (activeRequests > 0 || jobs.busy() > 0) {
    if (Date.now() - started > limitMs) return false;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return true;
}

/**
 * At start-up: a restore that was cut off (the server stopped half-way) left
 * its marker, so the database may be half replaced. Put the safety backup
 * back, as a failed restore does. Also removes uploads left behind.
 */
async function recoverInterruptedRestore() {
  fs.rmSync(path.join(config.paths.backups, 'incoming'), { recursive: true, force: true });
  if (!fs.existsSync(markerPath())) return false;
  const marker = JSON.parse(fs.readFileSync(markerPath(), 'utf8'));
  const safety = filePath(path.basename(String(marker.safety)));
  if (!fs.existsSync(safety)) throw new Error(`A restore was interrupted and its safety backup ${marker.safety} is missing. Restore a recent backup with: npm run restore -- <file>`);
  logger.warn({ safety: marker.safety, file: marker.file }, 'A restore was interrupted: putting the data from before it back');
  await replaceDatabase(safety, encryptionKey(), { description: `Put back ${marker.safety}: the restore of ${marker.file} was interrupted`, metadata: { uploadedBy: marker.by || null } });
  clearRestoreMarker();
  return true;
}

/**
 * Restore a backup uploaded by a Super Admin. Nothing changes until the file
 * has been read in full and found to be a complete backup of this system.
 * Then the API answers 503 to everyone else, work in progress is finished, a
 * safety backup of the current data is made, the database is replaced and
 * migrated, and every session is ended (the accounts are now the backup's).
 * If anything fails after the safety backup, the safety backup is put back.
 */
async function restoreUpload(file, { passphrase = '', ctx = null, originalName = 'backup', releaseRequest = () => {} } = {}) {
  if (running || broken) throw ApiError.conflict('A backup or restore is already running. Please wait for it to finish.');
  running = true;
  const key = passphrase || encryptionKey();
  const name = path.basename(String(originalName)).slice(0, 150);
  const by = ctx?.user ? { id: ctx.user.id, name: ctx.user.fullName, email: ctx.user.email } : null;
  const jobs = require('../jobs');
  let jobsWereRunning = false;
  try {
    let contents;
    try {
      if (isEncrypted(file)) {
        if (!key) throw ApiError.validation([{ field: 'passphrase', message: 'This backup is encrypted. Enter the backup encryption key it was made with.' }]);
        try {
          await verifyEncrypted(file, key);
        } catch {
          throw ApiError.validation([{ field: 'passphrase', message: 'This backup cannot be decrypted: the encryption key is wrong, or the file was changed or damaged.' }]);
        }
      }
      contents = await inspectBackup(file, key);
    } catch (error) {
      if (error instanceof ApiError) {
        await audit.record(ctx || {}, { action: 'backup.restore_refused', entityType: 'backup', description: `Refused to restore ${name}: ${error.errors?.[0]?.message || error.message}`.slice(0, 500) });
      }
      throw error;
    }

    // From here on nobody else may use the database until it is back; work already started finishes first.
    restoring = true;
    releaseRequest(); // the restore itself does not count as other work
    jobsWereRunning = jobs.stop();
    if (scheduledTask) scheduledTask.stop();
    if (!(await waitUntilIdle())) throw ApiError.conflict('The system is still busy saving other work, so nothing was restored. Try again in a minute.');
    let safety;
    try {
      safety = await writeBackup({ type: 'manual', ctx, label: 'beforerestore' });
    } catch {
      throw new ApiError(500, 'The safety backup of the current data could not be made, so nothing was restored. Check the server log for details.');
    }
    fs.writeFileSync(`${markerPath()}.tmp`, JSON.stringify({ safety: safety.filename, file: name, by, startedAt: new Date().toISOString() }), { mode: 0o600 });
    fs.renameSync(`${markerPath()}.tmp`, markerPath());
    logger.warn({ file: name, safety: safety.filename, by }, 'Restoring an uploaded backup');

    try {
      await replaceDatabase(file, key, {
        description: `Restored backup ${name}, uploaded by ${by ? `${by.name} (${by.email})` : 'an administrator'}`,
        metadata: { uploadedBy: by, safetyBackup: safety.filename },
      });
      // Without an active Super Admin nobody could manage the system afterwards.
      const admins = await db.queryOne("SELECT COUNT(*) AS n FROM users u JOIN roles r ON r.id = u.role_id WHERE r.slug = 'super_admin' AND u.is_active = 1");
      if (!Number(admins.n)) throw Object.assign(new Error('the backup has no active Super Admin account'), { userMessage: 'The backup has no active Super Admin account.' });
      clearRestoreMarker();
    } catch (error) {
      logger.error({ err: error, file: name }, 'Restore failed — putting the safety backup back');
      try {
        await replaceDatabase(filePath(safety.filename), encryptionKey(), {
          description: `Put back ${safety.filename} after the restore of ${name} failed: ${String(error.message).slice(0, 200)}`,
          metadata: { uploadedBy: by },
        });
        clearRestoreMarker();
      } catch (rollbackError) {
        broken = true;
        logger.fatal({ err: rollbackError, safety: safety.filename }, 'Putting the safety backup back failed');
        throw new ApiError(500, `The restore failed and the data from before could not be put back. Restart the system: it puts the data from before back when it starts. If that fails, on the server run: npm run restore -- ${safety.filename}`);
      }
      throw new ApiError(422, `The restore failed, so the data from before it was put back and nothing was changed. ${error.userMessage || 'The server log has the details.'}`);
    }

    await endAllSessions();
    await adoptBackupFiles();
    // Messages and reminders due before the restore were already sent (or not) by the system that made the backup: never twice.
    await db.query("UPDATE message_logs SET status = 'skipped', last_error = 'Not sent: restored from a backup' WHERE status = 'queued' AND scheduled_at <= UTC_TIMESTAMP()");
    await settings.load();
    await db.query(
      `UPDATE appointments SET reminder_sent_at = UTC_TIMESTAMP() WHERE status IN ('pending','confirmed') AND reminder_sent_at IS NULL
         AND start_time > UTC_TIMESTAMP() AND start_time <= DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? HOUR)`,
      [Number(settings.get('notifications.reminder_hours_before') || 24)],
    );
    // Two-step sign-in secrets are encrypted with this installation's key; another installation's cannot be read.
    const { decrypt } = require('../utils/crypto');
    const twoStep = await db.query('SELECT totp_secret FROM users WHERE totp_enabled_at IS NOT NULL');
    const unreadableTwoStep = twoStep.filter((u) => decrypt(u.totp_secret) === null).length;
    logger.warn({ file: name, ...contents }, 'Backup restored');
    return { file: name, safetyBackup: safety.filename, statements: contents.statements, tables: contents.tables, unreadableTwoStep };
  } finally {
    running = false;
    if (restoring && !broken) {
      restoring = false;
      require('./permissionService').clearCache();
      require('./branchService').clearCache();
      await settings.load().catch((error) => logger.error({ err: error }, 'Reloading settings after the restore failed'));
      schedule();
      if (jobsWereRunning) jobs.start();
    }
  }
}

module.exports = {
  createBackup, list, getById, downloadInfo, remove, schedule, restoreFile, restoreUpload, isRestoring, restoreGate, recoverInterruptedRestore,
  clearRestoreMarker, endAllSessions, applyRetention, isEncrypted, verifyEncrypted,
};
