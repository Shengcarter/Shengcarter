'use strict';

const cron = require('node-cron');
const logger = require('../config/logger');
const messaging = require('../services/messaging');
const appointmentService = require('../services/appointmentService');
const notificationService = require('../services/notificationService');
const inventoryService = require('../services/inventoryService');
const saveOnce = require('../utils/saveOnce');

/**
 * Background jobs. Each job guards against overlapping runs and logs failures
 * without crashing the server. Scheduled backups are registered separately
 * because their schedule is configurable in Settings.
 */
const tasks = [];
let busy = 0;

function guarded(name, fn) {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    busy += 1;
    try {
      await fn();
    } catch (error) {
      logger.error({ err: error, job: name }, 'Background job failed');
    } finally {
      running = false;
      busy -= 1;
    }
  };
}

const JOBS = [
  { name: 'message-queue', schedule: '*/30 * * * * *', run: () => messaging.processQueue() },
  { name: 'appointment-reminders', schedule: '*/5 * * * *', run: () => appointmentService.sendDueReminders() },
  { name: 'notification-cleanup', schedule: '30 3 * * *', run: () => notificationService.prune() },
  { name: 'saved-request-cleanup', schedule: '40 3 * * *', run: () => saveOnce.prune() },
  { name: 'low-stock-check', schedule: '0 7 * * *', run: () => inventoryService.dailyStockCheck() },
];

function register(job) {
  tasks.push(cron.schedule(job.schedule, guarded(job.name, job.run), { name: job.name }));
}

function start() {
  for (const job of JOBS) register(job);
  logger.info(`Background jobs started: ${JOBS.map((j) => j.name).join(', ')}`);
}

/** Stop every job; returns whether they were running. */
function stop() {
  const wereRunning = tasks.length > 0;
  for (const task of tasks) task.stop();
  tasks.length = 0;
  return wereRunning;
}

/** How many jobs are running right now (a restore waits for them). */
const isBusy = () => busy;

module.exports = { start, stop, register, guarded, busy: isBusy, JOBS };
