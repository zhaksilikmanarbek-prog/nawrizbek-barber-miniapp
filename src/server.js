import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { MiniRouter, parseSingleUpload } from './http.js';
import { generateQrSvg } from './qr.js';
import {
  formatBookingRow,
  generateBookingCode,
  getDb,
  getSettings,
  logBookingEvent,
} from './db.js';
import { requireAdmin, requireAuth, resolveUserMiddleware } from './auth.js';
import {
  ACTIVE_BOOKING_STATUSES,
  addDaysToDateStr,
  computeSlotsForDate,
  getNowInTimezone,
  isIntervalBookable,
  isValidDateStr,
  isValidTimeStr,
  localDateTimeToEpochMs,
  timeToMinutes,
} from './slots.js';
import { BarberBot } from './bot.js';

function safePublicSettings(settings) {
  return {
    studio_name: settings.studio_name,
    tagline_kk: settings.tagline_kk,
    tagline_ru: settings.tagline_ru,
    master_name_kk: settings.master_name_kk,
    master_name_ru: settings.master_name_ru,
    master_role_kk: settings.master_role_kk,
    master_role_ru: settings.master_role_ru,
    master_bio_kk: settings.master_bio_kk,
    master_bio_ru: settings.master_bio_ru,
    master_experience_years: settings.master_experience_years,
    rating: settings.rating,
    review_count: settings.review_count,
    city_kk: settings.city_kk,
    city_ru: settings.city_ru,
    address_kk: settings.address_kk,
    address_ru: settings.address_ru,
    phone: settings.phone,
    instagram: settings.instagram,
    whatsapp: settings.whatsapp,
    map_url: settings.map_url,
    kaspi_phone: settings.kaspi_phone,
    kaspi_recipient: settings.kaspi_recipient,
    kaspi_pay_link: settings.kaspi_pay_link,
    has_custom_qr: Boolean(settings.kaspi_qr_filename),
    deposit_percent: settings.deposit_percent,
    hold_minutes: settings.hold_minutes,
    cancel_cutoff_hours: settings.cancel_cutoff_hours,
    min_lead_minutes: settings.min_lead_minutes,
    slot_step_minutes: settings.slot_step_minutes,
    buffer_minutes: settings.buffer_minutes,
    booking_window_days: settings.booking_window_days,
    reminder_hours_before: settings.reminder_hours_before,
    work_schedule: settings.work_schedule,
    policy_kk: settings.policy_kk,
    policy_ru: settings.policy_ru,
    timezone: config.timezone,
  };
}

export function expireStaleHolds(db) {
  const nowIso = new Date().toISOString();
  const stale = db
    .prepare(
      `SELECT id FROM bookings WHERE status = 'awaiting_payment' AND hold_expires_at IS NOT NULL AND hold_expires_at <= ?`
    )
    .all(nowIso);
  if (stale.length === 0) return 0;
  const upd = db.prepare(
    `UPDATE bookings SET status = 'expired', updated_at = datetime('now') WHERE id = ? AND status = 'awaiting_payment'`
  );
  for (const row of stale) {
    upd.run(row.id);
    logBookingEvent(db, row.id, 'system', 'expired', 'Төлем уақыты аяқталды / Истекло время ожидания');
  }
  return stale.length;
}

const ALLOWED_RECEIPT_MIMES = new Map([
  ['image/jpeg', '.jpg'],
  ['image/jpg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['application/pdf', '.pdf'],
]);

const ALLOWED_QR_MIMES = new Map([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
]);

function safeUnlink(dir, filename) {
  if (!filename) return;
  const base = path.basename(filename);
  const full = path.join(dir, base);
  if (full.startsWith(dir) && fs.existsSync(full)) {
    try {
      fs.unlinkSync(full);
    } catch {
      // ignore
    }
  }
}

export function createApp({ db = getDb(), bot = new BarberBot(db) } = {}) {
  const app = new MiniRouter();

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(resolveUserMiddleware);

  // Telegram webhook (when BOT_USE_WEBHOOK=true)
  app.post('/api/telegram/webhook', async (req, res) => {
    if (config.botWebhookSecret) {
      const tokenHeader = req.headers['x-telegram-bot-api-secret-token'];
      if (tokenHeader !== config.botWebhookSecret) {
        return res.status(403).json({ error: 'forbidden' });
      }
    }
    try {
      await bot.handleUpdate(req.body || {});
    } catch (err) {
      console.error('[Webhook] error:', err.message);
    }
    res.json({ ok: true });
  });

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, time: new Date().toISOString(), demoMode: config.demoMode });
  });

  // Bootstrap endpoint for Mini App
  app.get('/api/bootstrap', (req, res) => {
    expireStaleHolds(db);
    const settings = getSettings(db);
    const services = db
      .prepare('SELECT * FROM services WHERE is_active = 1 ORDER BY sort_order ASC, id ASC')
      .all();
    const nowInfo = getNowInTimezone(config.timezone);
    res.json({
      demoMode: config.demoMode,
      botConfigured: bot.enabled,
      user: req.user,
      now: nowInfo,
      settings: safePublicSettings(settings),
      services,
    });
  });

  // Kaspi QR endpoint (real uploaded QR or pure-JS SVG QR code)
  app.get('/api/kaspi-qr', (_req, res) => {
    const settings = getSettings(db);
    if (settings.kaspi_qr_filename) {
      const fullPath = path.join(config.qrDir, path.basename(settings.kaspi_qr_filename));
      if (fs.existsSync(fullPath)) {
        res.setHeader('Cache-Control', 'no-store');
        return res.sendFile(fullPath);
      }
    }
    const payload =
      settings.kaspi_pay_link && settings.kaspi_pay_link.startsWith('http')
        ? settings.kaspi_pay_link
        : `tel:${String(settings.kaspi_phone || '').replace(/[^\d+]/g, '')}`;
    const svg = generateQrSvg(payload, { margin: 2, fg: '#1F1A16', bg: '#FFFFFF' });
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(svg);
  });

  // Calendar overview for booking window
  app.get('/api/availability/calendar', (req, res) => {
    expireStaleHolds(db);
    const settings = getSettings(db);
    const duration = Math.max(15, Math.min(360, Number(req.query.duration || 45)));
    const today = getNowInTimezone(config.timezone).dateStr;
    const windowDays = Math.max(1, Math.min(60, Number(settings.booking_window_days || 14)));
    const endDate = addDaysToDateStr(today, windowDays);

    const bookings = db
      .prepare(
        `SELECT booking_date, start_time, end_time, status FROM bookings
         WHERE booking_date >= ? AND booking_date <= ? AND status IN ('awaiting_payment', 'pending_review', 'confirmed')`
      )
      .all(today, endDate);
    const blockedSlots = db
      .prepare('SELECT * FROM blocked_slots WHERE block_date >= ? AND block_date <= ?')
      .all(today, endDate);

    const days = [];
    for (let i = 0; i <= windowDays; i++) {
      const dateStr = addDaysToDateStr(today, i);
      const info = computeSlotsForDate({
        dateStr,
        durationMinutes: duration,
        settings,
        bookings,
        blockedSlots,
      });
      days.push({
        date: dateStr,
        isOpen: info.isOpen,
        reason: info.reason || null,
        availableCount: info.availableCount || 0,
      });
    }
    res.json({ today, durationMinutes: duration, days });
  });

  // Slots for a specific date
  app.get('/api/availability', (req, res) => {
    expireStaleHolds(db);
    const settings = getSettings(db);
    const dateStr = String(req.query.date || getNowInTimezone(config.timezone).dateStr);
    const duration = Math.max(15, Math.min(360, Number(req.query.duration || 45)));
    const bookings = db
      .prepare(
        `SELECT booking_date, start_time, end_time, status FROM bookings
         WHERE booking_date = ? AND status IN ('awaiting_payment', 'pending_review', 'confirmed')`
      )
      .all(dateStr);
    const blockedSlots = db
      .prepare('SELECT * FROM blocked_slots WHERE block_date = ?')
      .all(dateStr);
    const result = computeSlotsForDate({
      dateStr,
      durationMinutes: duration,
      settings,
      bookings,
      blockedSlots,
    });
    res.json(result);
  });

  // Create booking (atomic transaction prevents double booking; 50% computed server-side)
  app.post('/api/bookings', requireAuth, (req, res) => {
    expireStaleHolds(db);
    const {
      serviceIds,
      date,
      startTime,
      clientName,
      clientPhone,
      clientComment = '',
      lang = 'kk',
    } = req.body || {};

    const cleanName = String(clientName || '').trim();
    const cleanPhone = String(clientPhone || '').trim();
    const cleanComment = String(clientComment || '').trim().slice(0, 400);
    const cleanLang = lang === 'ru' ? 'ru' : 'kk';

    if (!Array.isArray(serviceIds) || serviceIds.length === 0) {
      return res.status(400).json({ error: 'services_required' });
    }
    const uniqueIds = [...new Set(serviceIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (uniqueIds.length === 0) {
      return res.status(400).json({ error: 'services_required' });
    }
    if (cleanName.length < 2 || cleanName.length > 80) {
      return res.status(400).json({ error: 'name_invalid' });
    }
    if (cleanPhone.replace(/\D/g, '').length < 10) {
      return res.status(400).json({ error: 'phone_invalid' });
    }
    if (!isValidDateStr(date) || !isValidTimeStr(startTime)) {
      return res.status(400).json({ error: 'invalid_datetime' });
    }

    const placeholders = uniqueIds.map(() => '?').join(',');
    const services = db
      .prepare(`SELECT * FROM services WHERE id IN (${placeholders}) AND is_active = 1`)
      .all(...uniqueIds);
    if (services.length !== uniqueIds.length) {
      return res.status(400).json({ error: 'service_not_found' });
    }

    const settings = getSettings(db);
    const totalPrice = services.reduce((acc, s) => acc + Number(s.price), 0);
    const totalDuration = services.reduce((acc, s) => acc + Number(s.duration_minutes), 0);
    const depositPercent = Math.max(10, Math.min(100, Number(settings.deposit_percent || 50)));
    const depositAmount = Math.ceil((totalPrice * depositPercent) / 100);
    const remainingAmount = Math.max(0, totalPrice - depositAmount);
    const holdMinutes = Math.max(5, Number(settings.hold_minutes || 20));
    const holdExpiresAt = new Date(Date.now() + holdMinutes * 60 * 1000).toISOString();

    let createdRow = null;
    try {
      db.exec('BEGIN IMMEDIATE');
      const activeForDay = db
        .prepare(
          `SELECT booking_date, start_time, end_time, status FROM bookings
           WHERE booking_date = ? AND status IN ('awaiting_payment', 'pending_review', 'confirmed')`
        )
        .all(date);
      const blockedForDay = db
        .prepare('SELECT * FROM blocked_slots WHERE block_date = ?')
        .all(date);

      const check = isIntervalBookable({
        dateStr: date,
        startTime,
        durationMinutes: totalDuration,
        settings,
        bookings: activeForDay,
        blockedSlots: blockedForDay,
      });

      if (!check.ok) {
        db.exec('ROLLBACK');
        return res.status(409).json({
          error: 'slot_unavailable',
          reason: check.reason,
        });
      }

      const code = generateBookingCode(db);
      const snapshot = services.map((s) => ({
        id: s.id,
        name_kk: s.name_kk,
        name_ru: s.name_ru,
        price: s.price,
        duration_minutes: s.duration_minutes,
      }));

      const info = db
        .prepare(
          `INSERT INTO bookings (
            code, telegram_id, telegram_username, client_name, client_phone, client_comment,
            service_ids_json, services_snapshot_json,
            booking_date, start_time, end_time, duration_minutes,
            total_price, deposit_percent, deposit_amount, remaining_amount,
            status, hold_expires_at, lang
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_payment', ?, ?)`
        )
        .run(
          code,
          String(req.user.id),
          String(req.user.username || ''),
          cleanName,
          cleanPhone,
          cleanComment,
          JSON.stringify(uniqueIds),
          JSON.stringify(snapshot),
          date,
          startTime,
          check.endTime,
          totalDuration,
          totalPrice,
          depositPercent,
          depositAmount,
          remainingAmount,
          holdExpiresAt,
          cleanLang
        );

      const newId = Number(info.lastInsertRowid);
      logBookingEvent(db, newId, `client:${req.user.id}`, 'created', `Hold ${holdMinutes}m`);
      createdRow = db.prepare('SELECT * FROM bookings WHERE id = ?').get(newId);
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      console.error('[CreateBooking]', err);
      return res.status(500).json({ error: 'server_error' });
    }

    const booking = formatBookingRow(createdRow);
    bot.notifyAdminsBookingCreated(booking).catch(() => {});
    res.status(201).json({ booking });
  });

  // Current user's bookings
  app.get('/api/bookings/mine', requireAuth, (req, res) => {
    expireStaleHolds(db);
    const rows = db
      .prepare(
        `SELECT * FROM bookings WHERE telegram_id = ?
         ORDER BY booking_date DESC, start_time DESC, id DESC LIMIT 100`
      )
      .all(String(req.user.id));
    res.json({ bookings: rows.map(formatBookingRow) });
  });

  // Single booking (owner or admin)
  app.get('/api/bookings/:id', requireAuth, (req, res) => {
    expireStaleHolds(db);
    const id = Number(req.params.id);
    const row = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
    if (!row) return res.status(404).json({ error: 'not_found' });
    if (String(row.telegram_id) !== String(req.user.id) && !req.user.isAdmin) {
      return res.status(403).json({ error: 'forbidden' });
    }
    res.json({ booking: formatBookingRow(row) });
  });

  // Upload Kaspi payment receipt
  app.post('/api/bookings/:id/receipt', requireAuth, async (req, res) => {
    expireStaleHolds(db);
    const id = Number(req.params.id);
    const row = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
    if (!row) return res.status(404).json({ error: 'not_found' });
    if (String(row.telegram_id) !== String(req.user.id) && !req.user.isAdmin) {
      return res.status(403).json({ error: 'forbidden' });
    }

    let file = null;
    try {
      file = await parseSingleUpload(req, {
        fieldName: 'receipt',
        destDir: config.receiptsDir,
        mimeMap: ALLOWED_RECEIPT_MIMES,
        maxBytes: 8 * 1024 * 1024,
      });
    } catch (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: 'file_too_large' });
      }
      return res.status(400).json({ error: 'invalid_file_type' });
    }

    if (!file) {
      return res.status(400).json({ error: 'receipt_required' });
    }
    if (!['awaiting_payment', 'pending_review', 'rejected'].includes(row.status)) {
      safeUnlink(config.receiptsDir, file.filename);
      return res.status(409).json({ error: 'invalid_status_for_receipt', status: row.status });
    }

    if (row.status === 'rejected') {
      const settings = getSettings(db);
      const others = db
        .prepare(
          `SELECT booking_date, start_time, end_time, status FROM bookings
           WHERE booking_date = ? AND id != ? AND status IN ('awaiting_payment', 'pending_review', 'confirmed')`
        )
        .all(row.booking_date, id);
      const blocks = db
        .prepare('SELECT * FROM blocked_slots WHERE block_date = ?')
        .all(row.booking_date);
      const check = isIntervalBookable({
        dateStr: row.booking_date,
        startTime: row.start_time,
        durationMinutes: row.duration_minutes,
        settings,
        bookings: others,
        blockedSlots: blocks,
      });
      if (!check.ok) {
        safeUnlink(config.receiptsDir, file.filename);
        return res.status(409).json({ error: 'slot_taken_pick_new' });
      }
    }

    if (row.receipt_filename && !row.receipt_filename.startsWith('demo-receipt-')) {
      safeUnlink(config.receiptsDir, row.receipt_filename);
    }

    db.prepare(
      `UPDATE bookings SET
        status = 'pending_review',
        receipt_filename = ?,
        receipt_mime = ?,
        receipt_uploaded_at = ?,
        hold_expires_at = NULL,
        admin_note = '',
        updated_at = datetime('now')
       WHERE id = ?`
    ).run(file.filename, file.mimetype, new Date().toISOString(), id);

    logBookingEvent(db, id, `client:${req.user.id}`, 'receipt_uploaded', file.originalname || '');
    const updated = formatBookingRow(db.prepare('SELECT * FROM bookings WHERE id = ?').get(id));
    bot.notifyAdminsNewReceipt(updated).catch(() => {});
    res.json({ booking: updated });
  });

  // Client cancel booking
  app.post('/api/bookings/:id/cancel', requireAuth, (req, res) => {
    expireStaleHolds(db);
    const id = Number(req.params.id);
    const row = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
    if (!row) return res.status(404).json({ error: 'not_found' });
    if (String(row.telegram_id) !== String(req.user.id) && !req.user.isAdmin) {
      return res.status(403).json({ error: 'forbidden' });
    }
    if (!ACTIVE_BOOKING_STATUSES.includes(row.status)) {
      return res.status(409).json({ error: 'cannot_cancel' });
    }

    const settings = getSettings(db);
    if (row.status === 'confirmed' && !req.user.isAdmin) {
      const cutoffHours = Math.max(0, Number(settings.cancel_cutoff_hours || 3));
      const startMs = localDateTimeToEpochMs(row.booking_date, row.start_time, config.timezone);
      if (startMs - Date.now() < cutoffHours * 3600 * 1000) {
        return res.status(409).json({ error: 'cancel_cutoff_passed', cutoffHours });
      }
    }

    const note = String(req.body?.note || '').trim().slice(0, 240);
    db.prepare(
      `UPDATE bookings SET status = 'cancelled', admin_note = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(note || (req.user.isAdmin ? 'Әкімші жойды' : 'Клиент бас тартты'), id);
    logBookingEvent(db, id, `client:${req.user.id}`, 'cancelled', note);

    const updated = formatBookingRow(db.prepare('SELECT * FROM bookings WHERE id = ?').get(id));
    if (!req.user.isAdmin) {
      bot.notifyAdminsClientCancelled(updated).catch(() => {});
    }
    res.json({ booking: updated });
  });

  // Protected receipt image serving (owner or admin only)
  app.get('/api/uploads/receipts/:bookingId', requireAuth, (req, res) => {
    const id = Number(req.params.bookingId);
    const row = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
    if (!row || !row.receipt_filename) return res.status(404).json({ error: 'not_found' });
    if (String(row.telegram_id) !== String(req.user.id) && !req.user.isAdmin) {
      return res.status(403).json({ error: 'forbidden' });
    }
    const base = path.basename(row.receipt_filename);
    const full = path.join(config.receiptsDir, base);
    if (!full.startsWith(config.receiptsDir) || !fs.existsSync(full)) {
      return res.status(404).json({ error: 'file_missing' });
    }
    if (row.receipt_mime) res.setHeader('Content-Type', row.receipt_mime);
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.sendFile(full);
  });

  // =========================================================
  // ADMIN API
  // =========================================================

  app.get('/api/admin/overview', requireAdmin, (_req, res) => {
    expireStaleHolds(db);
    const today = getNowInTimezone(config.timezone).dateStr;
    const monthPrefix = today.slice(0, 7);

    const pendingReviews = db
      .prepare(
        `SELECT * FROM bookings WHERE status = 'pending_review'
         ORDER BY receipt_uploaded_at ASC, id ASC`
      )
      .all()
      .map(formatBookingRow);

    const todayBookings = db
      .prepare(
        `SELECT * FROM bookings WHERE booking_date = ? AND status != 'expired'
         ORDER BY start_time ASC, id ASC`
      )
      .all(today)
      .map(formatBookingRow);

    const stats = db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM bookings WHERE status = 'pending_review') AS pending_count,
          (SELECT COUNT(*) FROM bookings WHERE booking_date = ? AND status IN ('confirmed', 'completed')) AS today_count,
          (SELECT COALESCE(SUM(total_price), 0) FROM bookings WHERE booking_date = ? AND status IN ('confirmed', 'completed')) AS today_revenue,
          (SELECT COALESCE(SUM(deposit_amount), 0) FROM bookings WHERE booking_date LIKE ? AND status IN ('confirmed', 'completed')) AS month_deposits,
          (SELECT COALESCE(SUM(total_price), 0) FROM bookings WHERE booking_date LIKE ? AND status IN ('confirmed', 'completed')) AS month_revenue,
          (SELECT COUNT(DISTINCT telegram_id) FROM bookings WHERE status IN ('confirmed', 'completed', 'pending_review')) AS client_count`
      )
      .get(today, today, `${monthPrefix}%`, `${monthPrefix}%`);

    res.json({ today, stats, pendingReviews, todayBookings });
  });

  app.get('/api/admin/bookings', requireAdmin, (req, res) => {
    expireStaleHolds(db);
    const status = String(req.query.status || 'all').trim();
    const date = String(req.query.date || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();

    const clauses = [];
    const params = [];
    if (status && status !== 'all') {
      clauses.push('status = ?');
      params.push(status);
    }
    if (date && isValidDateStr(date)) {
      clauses.push('booking_date = ?');
      params.push(date);
    }
    if (q) {
      clauses.push(
        '(LOWER(code) LIKE ? OR LOWER(client_name) LIKE ? OR LOWER(client_phone) LIKE ?)'
      );
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(
        `SELECT * FROM bookings ${whereSql}
         ORDER BY booking_date DESC, start_time ASC, id DESC LIMIT 200`
      )
      .all(...params);
    res.json({ bookings: rows.map(formatBookingRow) });
  });

  app.post('/api/admin/bookings/:id/status', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const { status, note = '' } = req.body || {};
    const allowed = ['confirmed', 'rejected', 'completed', 'cancelled'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: 'invalid_status' });
    }
    const row = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
    if (!row) return res.status(404).json({ error: 'not_found' });

    const cleanNote = String(note || '').trim().slice(0, 300);

    if (status === 'confirmed' && !['confirmed', 'pending_review', 'awaiting_payment'].includes(row.status)) {
      const others = db
        .prepare(
          `SELECT booking_date, start_time, end_time FROM bookings
           WHERE booking_date = ? AND id != ? AND status IN ('awaiting_payment', 'pending_review', 'confirmed')`
        )
        .all(row.booking_date, id);
      const startMin = timeToMinutes(row.start_time);
      const endMin = timeToMinutes(row.end_time);
      const hasConflict = others.some(
        (b) => startMin < timeToMinutes(b.end_time) && timeToMinutes(b.start_time) < endMin
      );
      if (hasConflict) {
        return res.status(409).json({ error: 'slot_conflict' });
      }
    }

    db.prepare(
      `UPDATE bookings SET status = ?, admin_note = ?, hold_expires_at = NULL, updated_at = datetime('now') WHERE id = ?`
    ).run(status, cleanNote, id);
    logBookingEvent(db, id, `admin:${req.user.id}`, status, cleanNote);

    const updated = formatBookingRow(db.prepare('SELECT * FROM bookings WHERE id = ?').get(id));
    if (['confirmed', 'rejected', 'cancelled'].includes(status)) {
      bot.notifyClientStatusChange(updated, status, cleanNote).catch(() => {});
    }
    res.json({ booking: updated });
  });

  // Admin: blocked slots & days off
  app.get('/api/admin/blocks', requireAdmin, (_req, res) => {
    const today = getNowInTimezone(config.timezone).dateStr;
    const rows = db
      .prepare('SELECT * FROM blocked_slots WHERE block_date >= ? ORDER BY block_date ASC, start_time ASC')
      .all(addDaysToDateStr(today, -3));
    res.json({ blocks: rows });
  });

  app.post('/api/admin/blocks', requireAdmin, (req, res) => {
    const { blockDate, isFullDay = false, startTime = '00:00', endTime = '23:59', reason = '' } = req.body || {};
    if (!isValidDateStr(blockDate)) {
      return res.status(400).json({ error: 'invalid_date' });
    }
    const full = Boolean(isFullDay) ? 1 : 0;
    const sTime = full ? '00:00' : String(startTime);
    const eTime = full ? '23:59' : String(endTime);
    if (!full) {
      if (!isValidTimeStr(sTime) || !isValidTimeStr(eTime) || timeToMinutes(eTime) <= timeToMinutes(sTime)) {
        return res.status(400).json({ error: 'invalid_time_range' });
      }
    }
    const info = db
      .prepare(
        `INSERT INTO blocked_slots (block_date, is_full_day, start_time, end_time, reason)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(blockDate, full, sTime, eTime, String(reason || '').trim().slice(0, 160));
    const block = db.prepare('SELECT * FROM blocked_slots WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ block });
  });

  app.delete('/api/admin/blocks/:id', requireAdmin, (req, res) => {
    db.prepare('DELETE FROM blocked_slots WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  // Admin: services CRUD
  app.get('/api/admin/services', requireAdmin, (_req, res) => {
    const rows = db.prepare('SELECT * FROM services ORDER BY sort_order ASC, id ASC').all();
    res.json({ services: rows });
  });

  app.post('/api/admin/services', requireAdmin, (req, res) => {
    const {
      category = 'hair',
      name_kk,
      name_ru,
      description_kk = '',
      description_ru = '',
      price,
      duration_minutes,
      is_popular = false,
      is_active = true,
      sort_order = 10,
    } = req.body || {};

    const nKk = String(name_kk || '').trim();
    const nRu = String(name_ru || nKk).trim();
    const p = Number(price);
    const d = Number(duration_minutes);
    if (!nKk || !Number.isFinite(p) || p < 0 || !Number.isFinite(d) || d < 10 || d > 360) {
      return res.status(400).json({ error: 'invalid_service' });
    }
    const info = db
      .prepare(
        `INSERT INTO services (category, name_kk, name_ru, description_kk, description_ru, price, duration_minutes, is_popular, is_active, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        ['hair', 'beard', 'combo', 'care'].includes(category) ? category : 'hair',
        nKk,
        nRu,
        String(description_kk || '').trim(),
        String(description_ru || '').trim(),
        Math.round(p),
        Math.round(d),
        is_popular ? 1 : 0,
        is_active ? 1 : 0,
        Number(sort_order) || 10
      );
    const service = db.prepare('SELECT * FROM services WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ service });
  });

  app.put('/api/admin/services/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM services WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'not_found' });

    const body = req.body || {};
    const category = ['hair', 'beard', 'combo', 'care'].includes(body.category)
      ? body.category
      : existing.category;
    const name_kk = String(body.name_kk ?? existing.name_kk).trim();
    const name_ru = String(body.name_ru ?? existing.name_ru).trim();
    const description_kk = String(body.description_kk ?? existing.description_kk).trim();
    const description_ru = String(body.description_ru ?? existing.description_ru).trim();
    const price = Math.round(Number(body.price ?? existing.price));
    const duration_minutes = Math.round(Number(body.duration_minutes ?? existing.duration_minutes));
    const is_popular = body.is_popular !== undefined ? (body.is_popular ? 1 : 0) : existing.is_popular;
    const is_active = body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active;
    const sort_order = Number(body.sort_order ?? existing.sort_order);

    if (!name_kk || price < 0 || duration_minutes < 10 || duration_minutes > 360) {
      return res.status(400).json({ error: 'invalid_service' });
    }

    db.prepare(
      `UPDATE services SET
        category = ?, name_kk = ?, name_ru = ?, description_kk = ?, description_ru = ?,
        price = ?, duration_minutes = ?, is_popular = ?, is_active = ?, sort_order = ?
       WHERE id = ?`
    ).run(
      category,
      name_kk,
      name_ru,
      description_kk,
      description_ru,
      price,
      duration_minutes,
      is_popular,
      is_active,
      sort_order,
      id
    );
    const service = db.prepare('SELECT * FROM services WHERE id = ?').get(id);
    res.json({ service });
  });

  app.delete('/api/admin/services/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    db.prepare('DELETE FROM services WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // Admin: studio, Kaspi, and working hours settings
  app.put('/api/admin/settings', requireAdmin, (req, res) => {
    const current = getSettings(db);
    const b = req.body || {};

    let workSchedule = current.work_schedule;
    if (b.work_schedule && typeof b.work_schedule === 'object') {
      const cleaned = {};
      for (let d = 0; d <= 6; d++) {
        const src = b.work_schedule[String(d)] || current.work_schedule[String(d)] || {};
        cleaned[d] = {
          enabled: Boolean(src.enabled),
          start: isValidTimeStr(src.start) ? src.start : '10:00',
          end: isValidTimeStr(src.end) ? src.end : '21:00',
          lunchStart: src.lunchStart && isValidTimeStr(src.lunchStart) ? src.lunchStart : '',
          lunchEnd: src.lunchEnd && isValidTimeStr(src.lunchEnd) ? src.lunchEnd : '',
        };
      }
      workSchedule = cleaned;
    }

    const clamp = (val, min, max, fallback) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
    };

    db.prepare(
      `UPDATE settings SET
        studio_name = ?,
        tagline_kk = ?,
        tagline_ru = ?,
        master_name_kk = ?,
        master_name_ru = ?,
        master_role_kk = ?,
        master_role_ru = ?,
        master_bio_kk = ?,
        master_bio_ru = ?,
        master_experience_years = ?,
        city_kk = ?,
        city_ru = ?,
        address_kk = ?,
        address_ru = ?,
        phone = ?,
        instagram = ?,
        whatsapp = ?,
        map_url = ?,
        kaspi_phone = ?,
        kaspi_recipient = ?,
        kaspi_pay_link = ?,
        deposit_percent = ?,
        hold_minutes = ?,
        cancel_cutoff_hours = ?,
        min_lead_minutes = ?,
        slot_step_minutes = ?,
        buffer_minutes = ?,
        booking_window_days = ?,
        reminder_hours_before = ?,
        work_schedule_json = ?,
        policy_kk = ?,
        policy_ru = ?,
        updated_at = datetime('now')
       WHERE id = 1`
    ).run(
      String(b.studio_name ?? current.studio_name).trim().slice(0, 60),
      String(b.tagline_kk ?? current.tagline_kk).trim().slice(0, 120),
      String(b.tagline_ru ?? current.tagline_ru).trim().slice(0, 120),
      String(b.master_name_kk ?? current.master_name_kk).trim().slice(0, 80),
      String(b.master_name_ru ?? current.master_name_ru).trim().slice(0, 80),
      String(b.master_role_kk ?? current.master_role_kk).trim().slice(0, 80),
      String(b.master_role_ru ?? current.master_role_ru).trim().slice(0, 80),
      String(b.master_bio_kk ?? current.master_bio_kk).trim().slice(0, 400),
      String(b.master_bio_ru ?? current.master_bio_ru).trim().slice(0, 400),
      clamp(b.master_experience_years, 0, 50, current.master_experience_years),
      String(b.city_kk ?? current.city_kk).trim().slice(0, 60),
      String(b.city_ru ?? current.city_ru).trim().slice(0, 60),
      String(b.address_kk ?? current.address_kk).trim().slice(0, 160),
      String(b.address_ru ?? current.address_ru).trim().slice(0, 160),
      String(b.phone ?? current.phone).trim().slice(0, 40),
      String(b.instagram ?? current.instagram).trim().slice(0, 80),
      String(b.whatsapp ?? current.whatsapp).trim().slice(0, 40),
      String(b.map_url ?? current.map_url).trim().slice(0, 240),
      String(b.kaspi_phone ?? current.kaspi_phone).trim().slice(0, 40),
      String(b.kaspi_recipient ?? current.kaspi_recipient).trim().slice(0, 80),
      String(b.kaspi_pay_link ?? current.kaspi_pay_link).trim().slice(0, 240),
      clamp(b.deposit_percent, 10, 100, current.deposit_percent),
      clamp(b.hold_minutes, 5, 120, current.hold_minutes),
      clamp(b.cancel_cutoff_hours, 0, 48, current.cancel_cutoff_hours),
      clamp(b.min_lead_minutes, 0, 240, current.min_lead_minutes),
      clamp(b.slot_step_minutes, 15, 60, current.slot_step_minutes),
      clamp(b.buffer_minutes, 0, 60, current.buffer_minutes),
      clamp(b.booking_window_days, 3, 60, current.booking_window_days),
      clamp(b.reminder_hours_before, 1, 24, current.reminder_hours_before),
      JSON.stringify(workSchedule),
      String(b.policy_kk ?? current.policy_kk).trim().slice(0, 600),
      String(b.policy_ru ?? current.policy_ru).trim().slice(0, 600)
    );

    res.json({ settings: safePublicSettings(getSettings(db)) });
  });

  // Upload real Kaspi QR image
  app.post('/api/admin/settings/qr', requireAdmin, async (req, res) => {
    let file = null;
    try {
      file = await parseSingleUpload(req, {
        fieldName: 'qr',
        destDir: config.qrDir,
        mimeMap: ALLOWED_QR_MIMES,
        maxBytes: 4 * 1024 * 1024,
      });
    } catch (err) {
      return res
        .status(400)
        .json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'file_too_large' : 'invalid_file_type' });
    }
    if (!file) return res.status(400).json({ error: 'file_required' });
    const current = getSettings(db);
    if (current.kaspi_qr_filename) safeUnlink(config.qrDir, current.kaspi_qr_filename);
    db.prepare(
      `UPDATE settings SET kaspi_qr_filename = ?, updated_at = datetime('now') WHERE id = 1`
    ).run(file.filename);
    res.json({ settings: safePublicSettings(getSettings(db)) });
  });

  app.delete('/api/admin/settings/qr', requireAdmin, (_req, res) => {
    const current = getSettings(db);
    if (current.kaspi_qr_filename) safeUnlink(config.qrDir, current.kaspi_qr_filename);
    db.prepare(
      `UPDATE settings SET kaspi_qr_filename = '', updated_at = datetime('now') WHERE id = 1`
    ).run();
    res.json({ settings: safePublicSettings(getSettings(db)) });
  });

  // Static Mini App frontend + SPA fallback
  app.serveStatic(config.publicDir);

  return { app, db, bot };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const { app, db, bot } = createApp();
  const server = app.createServer();
  server.listen(config.port, '0.0.0.0', () => {
    console.log(
      `\n  SHEBER Barber Mini App running on http://localhost:${config.port}\n` +
        `  Mode: ${config.demoMode ? 'DEMO (browser client/admin switcher enabled)' : 'PRODUCTION (Telegram initData HMAC required)'}\n` +
        `  Timezone: ${config.timezone}\n` +
        `  Telegram Bot: ${bot.enabled ? (config.botUseWebhook ? 'Webhook mode' : 'Long polling') : 'Not configured (set BOT_TOKEN in .env)'}\n`
    );
  });

  bot.startPolling();

  const sweeper = setInterval(() => {
    try {
      expireStaleHolds(db);
      bot.sendDueReminders().catch(() => {});
    } catch (err) {
      console.error('[Sweeper]', err.message);
    }
  }, 30_000);
  sweeper.unref();

  const shutdown = () => {
    bot.stop();
    clearInterval(sweeper);
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
