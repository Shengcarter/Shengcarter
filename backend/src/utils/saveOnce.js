'use strict';

const db = require('../config/database');
const ApiError = require('./ApiError');

/**
 * db.withTransaction() for a form that may be sent again because its answer
 * was lost. The form sends an id of its own (Idempotency-Key header, see
 * middleware/auth.js); it is stored with what `work` saved, in the same
 * transaction. The same request again gets the first result back and saves
 * nothing; the same id with other content is refused. ctx.request.repeated
 * then tells the caller not to notify anyone again. Without an id it is a plain
 * transaction.
 */
async function saveOnce(ctx, work) {
  if (!ctx.request) return db.withTransaction(work);
  const { id, hash } = ctx.request;
  const earlier = async () => {
    const row = await db.queryOne('SELECT request_hash, result FROM saved_requests WHERE request_id = ?', [id]);
    if (row && row.request_hash !== hash) {
      throw ApiError.conflict('This was already saved, before your last change. Close this form and check what was saved before you enter it again.');
    }
    ctx.request.repeated = Boolean(row);
    return row;
  };
  const saved = await earlier();
  if (saved) return saved.result;
  try {
    return await db.withTransaction(async (conn) => {
      // The same request at the same moment waits here until the first one is done.
      await db.query('INSERT INTO saved_requests (request_id, request_hash) VALUES (?, ?)', [id, hash], conn);
      const result = await work(conn);
      await db.query('UPDATE saved_requests SET result = ? WHERE request_id = ?', [JSON.stringify(result ?? null), id], conn);
      return result;
    });
  } catch (error) {
    const savedMeanwhile = error.code === 'ER_DUP_ENTRY' && (await earlier());
    if (savedMeanwhile) return savedMeanwhile.result;
    throw error;
  }
}

/** Nobody sends a form again after a month. */
const prune = () => db.query('DELETE FROM saved_requests WHERE created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)');

module.exports = { saveOnce, prune };
