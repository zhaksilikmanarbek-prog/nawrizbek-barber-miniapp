import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';
import { addDaysToDateStr, getNowInTimezone } from './slots.js';

let dbInstance = null;

export const DEFAULT_WORK_SCHEDULE = {
  0: { enabled: true, start: '11:00', end: '19:00', lunchStart: '14:00', lunchEnd: '14:30' }, // Sun
  1: { enabled: true, start: '10:00', end: '21:00', lunchStart: '14:00', lunchEnd: '15:00' }, // Mon
  2: { enabled: true, start: '10:00', end: '21:00', lunchStart: '14:00', lunchEnd: '15:00' }, // Tue
  3: { enabled: true, start: '10:00', end: '21:00', lunchStart: '14:00', lunchEnd: '15:00' }, // Wed
  4: { enabled: true, start: '10:00', end: '21:00', lunchStart: '14:00', lunchEnd: '15:00' }, // Thu
  5: { enabled: true, start: '10:00', end: '21:00', lunchStart: '13:00', lunchEnd: '14:30' }, // Fri (Juma break friendly)
  6: { enabled: true, start: '10:00', end: '20:00', lunchStart: '14:00', lunchEnd: '15:00' }, // Sat
};

function ensureDirs() {
  fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
  fs.mkdirSync(config.receiptsDir, { recursive: true });
  fs.mkdirSync(config.qrDir, { recursive: true });
}

export function getDb(customPath = config.dbPath) {
  if (dbInstance && customPath === config.dbPath) return dbInstance;
  ensureDirs();
  const db = new DatabaseSync(customPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  seedIfEmpty(db);
  if (customPath === config.dbPath) {
    dbInstance = db;
  }
  return db;
}

export function resetDbForTests(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  seedIfEmpty(db, { skipDemoBookings: true });
  return db;
}

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      studio_name TEXT NOT NULL,
      tagline_kk TEXT NOT NULL,
      tagline_ru TEXT NOT NULL,
      master_name_kk TEXT NOT NULL,
      master_name_ru TEXT NOT NULL,
      master_role_kk TEXT NOT NULL,
      master_role_ru TEXT NOT NULL,
      master_bio_kk TEXT NOT NULL,
      master_bio_ru TEXT NOT NULL,
      master_experience_years INTEGER NOT NULL DEFAULT 7,
      rating REAL NOT NULL DEFAULT 4.9,
      review_count INTEGER NOT NULL DEFAULT 148,
      city_kk TEXT NOT NULL,
      city_ru TEXT NOT NULL,
      address_kk TEXT NOT NULL,
      address_ru TEXT NOT NULL,
      phone TEXT NOT NULL,
      instagram TEXT NOT NULL DEFAULT '',
      whatsapp TEXT NOT NULL DEFAULT '',
      map_url TEXT NOT NULL DEFAULT '',
      kaspi_phone TEXT NOT NULL,
      kaspi_recipient TEXT NOT NULL,
      kaspi_pay_link TEXT NOT NULL DEFAULT '',
      kaspi_qr_filename TEXT NOT NULL DEFAULT '',
      deposit_percent INTEGER NOT NULL DEFAULT 50,
      hold_minutes INTEGER NOT NULL DEFAULT 20,
      cancel_cutoff_hours INTEGER NOT NULL DEFAULT 3,
      min_lead_minutes INTEGER NOT NULL DEFAULT 30,
      slot_step_minutes INTEGER NOT NULL DEFAULT 30,
      buffer_minutes INTEGER NOT NULL DEFAULT 0,
      booking_window_days INTEGER NOT NULL DEFAULT 14,
      reminder_hours_before INTEGER NOT NULL DEFAULT 2,
      work_schedule_json TEXT NOT NULL,
      policy_kk TEXT NOT NULL,
      policy_ru TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS services (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL DEFAULT 'hair',
      name_kk TEXT NOT NULL,
      name_ru TEXT NOT NULL,
      description_kk TEXT NOT NULL DEFAULT '',
      description_ru TEXT NOT NULL DEFAULT '',
      price INTEGER NOT NULL,
      duration_minutes INTEGER NOT NULL,
      is_popular INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      telegram_id TEXT NOT NULL,
      telegram_username TEXT NOT NULL DEFAULT '',
      client_name TEXT NOT NULL,
      client_phone TEXT NOT NULL,
      client_comment TEXT NOT NULL DEFAULT '',
      service_ids_json TEXT NOT NULL,
      services_snapshot_json TEXT NOT NULL,
      booking_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL,
      total_price INTEGER NOT NULL,
      deposit_percent INTEGER NOT NULL,
      deposit_amount INTEGER NOT NULL,
      remaining_amount INTEGER NOT NULL,
      status TEXT NOT NULL,
      receipt_filename TEXT NOT NULL DEFAULT '',
      receipt_mime TEXT NOT NULL DEFAULT '',
      receipt_uploaded_at TEXT,
      hold_expires_at TEXT,
      admin_note TEXT NOT NULL DEFAULT '',
      reminder_sent INTEGER NOT NULL DEFAULT 0,
      lang TEXT NOT NULL DEFAULT 'kk',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_bookings_date_status ON bookings (booking_date, status);
    CREATE INDEX IF NOT EXISTS idx_bookings_tg ON bookings (telegram_id, created_at);

    CREATE TABLE IF NOT EXISTS blocked_slots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      block_date TEXT NOT NULL,
      is_full_day INTEGER NOT NULL DEFAULT 0,
      start_time TEXT NOT NULL DEFAULT '00:00',
      end_time TEXT NOT NULL DEFAULT '23:59',
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_blocked_date ON blocked_slots (block_date);

    CREATE TABLE IF NOT EXISTS booking_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id INTEGER NOT NULL,
      actor TEXT NOT NULL,
      event_type TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE CASCADE
    );
  `);
}

function seedDemoReceiptSvg(filename, code, amount, dateLabel) {
  const fullPath = path.join(config.receiptsDir, filename);
  if (fs.existsSync(fullPath)) return;
  const formatted = Number(amount).toLocaleString('ru-RU').replace(/\u00a0/g, ' ');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="760" viewBox="0 0 540 760">
  <rect width="540" height="760" fill="#F4F2EE"/>
  <rect x="28" y="28" width="484" height="704" rx="22" fill="#FFFFFF" stroke="#E5DFD6" stroke-width="2"/>
  <rect x="28" y="28" width="484" height="96" rx="22" fill="#B83B32"/>
  <rect x="28" y="96" width="484" height="28" fill="#B83B32"/>
  <text x="270" y="84" text-anchor="middle" font-family="Arial, sans-serif" font-size="28" font-weight="700" fill="#FFFFFF">Kaspi.kz — DEMO ЧЕК</text>
  <circle cx="270" cy="184" r="36" fill="#EBF4EE"/>
  <path d="M254 184 L265 196 L288 171" fill="none" stroke="#2E6A4E" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="270" y="252" text-anchor="middle" font-family="Arial, sans-serif" font-size="18" fill="#6B6056">Аударым сәтті орындалды</text>
  <text x="270" y="302" text-anchor="middle" font-family="Arial, sans-serif" font-size="44" font-weight="700" fill="#1F1A16">${formatted} ₸</text>
  <line x1="60" y1="340" x2="480" y2="340" stroke="#EAE4DB" stroke-width="1.5"/>
  <g font-family="Arial, sans-serif" font-size="16">
    <text x="64" y="390" fill="#7D7267">Алушы</text>
    <text x="476" y="390" text-anchor="end" font-weight="600" fill="#1F1A16">Арман Н.</text>
    <text x="64" y="438" fill="#7D7267">Телефон</text>
    <text x="476" y="438" text-anchor="end" font-weight="600" fill="#1F1A16">+7 707 000 00 00</text>
    <text x="64" y="486" fill="#7D7267">Жіберуші</text>
    <text x="476" y="486" text-anchor="end" font-weight="600" fill="#1F1A16">Ерлан Сейітов</text>
    <text x="64" y="534" fill="#7D7267">Түсініктеме</text>
    <text x="476" y="534" text-anchor="end" font-weight="600" fill="#9A6B42">${code}</text>
    <text x="64" y="582" fill="#7D7267">Күні</text>
    <text x="476" y="582" text-anchor="end" font-weight="600" fill="#1F1A16">${dateLabel}</text>
    <text x="64" y="630" fill="#7D7267">Комиссия</text>
    <text x="476" y="630" text-anchor="end" font-weight="600" fill="#2E6A4E">0 ₸</text>
  </g>
  <rect x="64" y="666" width="412" height="40" rx="10" fill="#FDF3E3"/>
  <text x="270" y="691" text-anchor="middle" font-family="Arial, sans-serif" font-size="13" font-weight="600" fill="#9C6214">Бұл тек демо-режимге арналған үлгі чек</text>
</svg>`;
  fs.writeFileSync(fullPath, svg, 'utf8');
}

function seedIfEmpty(db, options = {}) {
  const settingsRow = db.prepare('SELECT id FROM settings WHERE id = 1').get();
  if (!settingsRow) {
    db.prepare(`
      INSERT INTO settings (
        id, studio_name, tagline_kk, tagline_ru,
        master_name_kk, master_name_ru, master_role_kk, master_role_ru,
        master_bio_kk, master_bio_ru, master_experience_years, rating, review_count,
        city_kk, city_ru, address_kk, address_ru, phone, instagram, whatsapp, map_url,
        kaspi_phone, kaspi_recipient, kaspi_pay_link, kaspi_qr_filename,
        deposit_percent, hold_minutes, cancel_cutoff_hours, min_lead_minutes,
        slot_step_minutes, buffer_minutes, booking_window_days, reminder_hours_before,
        work_schedule_json, policy_kk, policy_ru
      ) VALUES (
        1, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, '',
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?
      )
    `).run(
      'SHEBER',
      'Классикалық ерлер шаштаразы',
      'Минималистичная мужская студия',
      'Арман Нұрланұлы',
      'Арман Нурланулы',
      'Жеке шебер · Барбер',
      'Личный мастер · Барбер',
      '7 жылдық тәжірибе. Бас пішіні мен шаш құрылымына қарай таза, ұзақ сақталатын қиылыс пен сақал күтімін жасаймын.',
      '7 лет опыта. Подбираю чистую, долго сохраняющую форму стрижку и уход за бородой с учётом типа волос и формы головы.',
      7,
      4.9,
      148,
      'Алматы',
      'Алматы',
      'Достық даңғылы, 42 (2-қабат)',
      'пр. Достык, 42 (2 этаж)',
      '+7 707 000 00 00',
      '@sheber.barber',
      '77070000000',
      'https://2gis.kz/almaty',
      '+7 707 000 00 00',
      'Арман Н.',
      'https://kaspi.kz/pay',
      50,
      20,
      3,
      30,
      30,
      0,
      14,
      2,
      JSON.stringify(DEFAULT_WORK_SCHEDULE),
      'Орынды бекіту үшін 50% алдын ала төлем қажет. Жазылуға 3 сағаттан кеш қалмай бас тартсаңыз, төлем қайтарылады немесе басқа уақытқа ауыстырылады. Қалған 50% соманы қызметтен кейін төлейсіз.',
      'Для фиксации времени требуется предоплата 50%. При отмене не позднее чем за 3 часа сумма возвращается или переносится на другое время. Оставшиеся 50% оплачиваются после услуги.'
    );
  }

  const serviceCount = db.prepare('SELECT COUNT(*) AS cnt FROM services').get().cnt;
  if (serviceCount === 0) {
    const insertService = db.prepare(`
      INSERT INTO services (category, name_kk, name_ru, description_kk, description_ru, price, duration_minutes, is_popular, is_active, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);
    const seedServices = [
      ['combo', 'Кешен: Шаш + Сақал', 'Комплекс: Стрижка + Борода', 'Шаш жуу, fade/классика, сақал сәндеу және ыстық сүлгімен күтім', 'Мытьё, fade или классика, моделирование бороды и горячее полотенце', 9000, 75, 1, 1],
      ['hair', 'Ерлер шаш қию', 'Мужская стрижка', 'Кеңес, шаш жуу, заманауи қиылыс және сәндеу (укладка)', 'Консультация, мытьё головы, точная стрижка и укладка', 6000, 45, 1, 2],
      ['beard', 'Сақал сәндеу', 'Моделирование бороды', 'Контур, қауіпсіз ұстарамен тегістеу, май мен бальзам', 'Чёткий контур, подбривание опасной бритвой, масло и бальзам', 4000, 30, 1, 3],
      ['hair', 'Балалар шаш қию', 'Детская стрижка', '12 жасқа дейінгі балаларға ұқыпты, жайлы шаш қию', 'Аккуратная и комфортная стрижка для мальчиков до 12 лет', 4500, 30, 0, 4],
      ['beard', 'Корольдік қырыну', 'Королевское бритьё', 'Бу мен ыстық сүлгі, көбікпен таза қырыну, салқын компресс', 'Распаривание горячим полотенцем, чистое бритьё и холодный компресс', 5500, 45, 0, 5],
      ['care', 'Бет күтімі', 'Уход за лицом', 'Скраб, бу, қара маска және ылғалдандырушы крем', 'Скрабирование, распаривание, чёрная маска и увлажняющий крем', 3500, 30, 0, 6],
      ['care', 'Қас түзету', 'Коррекция бровей', 'Қосымша түктерді балауызбен немесе пинцетпен тазалау', 'Деликатная коррекция воском или пинцетом', 2000, 15, 0, 7],
    ];
    for (const s of seedServices) insertService.run(...s);
  }

  const bookingCount = db.prepare('SELECT COUNT(*) AS cnt FROM bookings').get().cnt;
  if (bookingCount === 0 && !options.skipDemoBookings) {
    const today = getNowInTimezone(config.timezone).dateStr;
    const tomorrow = addDaysToDateStr(today, 1);
    const yesterday = addDaysToDateStr(today, -1);

    const services = db.prepare('SELECT * FROM services ORDER BY sort_order ASC').all();
    const sCombo = services[0];
    const sHair = services[1];
    const sBeard = services[2];

    const demoReceiptFile = 'demo-receipt-shb-1002.svg';
    seedDemoReceiptSvg(demoReceiptFile, 'SHB-1002', 4500, `${tomorrow} 12:30`);

    const insertBooking = db.prepare(`
      INSERT INTO bookings (
        code, telegram_id, telegram_username, client_name, client_phone, client_comment,
        service_ids_json, services_snapshot_json,
        booking_date, start_time, end_time, duration_minutes,
        total_price, deposit_percent, deposit_amount, remaining_amount,
        status, receipt_filename, receipt_mime, receipt_uploaded_at, hold_expires_at,
        admin_note, lang
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 50, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const snap = (arr) =>
      JSON.stringify(
        arr.map((s) => ({
          id: s.id,
          name_kk: s.name_kk,
          name_ru: s.name_ru,
          price: s.price,
          duration_minutes: s.duration_minutes,
        }))
      );

    // Past completed booking for Demo Client
    insertBooking.run(
      'SHB-1001',
      '900001001',
      'erlan_demo',
      'Ерлан Сейітов',
      '+7 701 555 12 34',
      'Жақтары қысқарақ болсын',
      JSON.stringify([sHair.id]),
      snap([sHair]),
      yesterday,
      '16:00',
      '16:45',
      45,
      6000,
      3000,
      3000,
      'completed',
      '',
      '',
      `${yesterday} 11:20:00`,
      null,
      'Рахмет, келгеніңізге!',
      'kk'
    );

    // Pending review booking with demo Kaspi receipt (Admin can verify immediately!)
    insertBooking.run(
      'SHB-1002',
      '900001001',
      'erlan_demo',
      'Ерлан Сейітов',
      '+7 701 555 12 34',
      'Кешенді қиылыс, төлем жасадым',
      JSON.stringify([sCombo.id]),
      snap([sCombo]),
      tomorrow,
      '12:30',
      '13:45',
      75,
      9000,
      4500,
      4500,
      'pending_review',
      demoReceiptFile,
      'image/svg+xml',
      new Date().toISOString(),
      null,
      '',
      'kk'
    );

    // Confirmed booking for another client tomorrow afternoon
    insertBooking.run(
      'SHB-1003',
      '900002002',
      'daniyar_k',
      'Данияр Қасымов',
      '+7 747 889 44 21',
      '',
      JSON.stringify([sBeard.id]),
      snap([sBeard]),
      tomorrow,
      '15:30',
      '16:00',
      30,
      4000,
      2000,
      2000,
      'confirmed',
      demoReceiptFile,
      'image/svg+xml',
      new Date().toISOString(),
      null,
      'Төлем расталды',
      'kk'
    );

    // Another confirmed booking today evening (if still open, shown in admin today schedule)
    insertBooking.run(
      'SHB-1004',
      '900003003',
      'temir_a',
      'Тимур Ахметов',
      '+7 775 312 09 88',
      'Классическая стрижка',
      JSON.stringify([sHair.id]),
      snap([sHair]),
      today,
      '18:30',
      '19:15',
      45,
      6000,
      3000,
      3000,
      'confirmed',
      '',
      '',
      new Date().toISOString(),
      null,
      'Төлем расталды',
      'ru'
    );
  }
}

export function getSettings(db) {
  const row = db.prepare('SELECT * FROM settings WHERE id = 1').get();
  if (!row) return null;
  let workSchedule = DEFAULT_WORK_SCHEDULE;
  try {
    workSchedule = JSON.parse(row.work_schedule_json);
  } catch {
    workSchedule = DEFAULT_WORK_SCHEDULE;
  }
  return {
    ...row,
    work_schedule: workSchedule,
  };
}

export function formatBookingRow(row) {
  if (!row) return null;
  let services = [];
  let serviceIds = [];
  try {
    services = JSON.parse(row.services_snapshot_json || '[]');
  } catch {
    services = [];
  }
  try {
    serviceIds = JSON.parse(row.service_ids_json || '[]');
  } catch {
    serviceIds = [];
  }
  return {
    id: row.id,
    code: row.code,
    telegram_id: row.telegram_id,
    telegram_username: row.telegram_username,
    client_name: row.client_name,
    client_phone: row.client_phone,
    client_comment: row.client_comment,
    service_ids: serviceIds,
    services,
    booking_date: row.booking_date,
    start_time: row.start_time,
    end_time: row.end_time,
    duration_minutes: row.duration_minutes,
    total_price: row.total_price,
    deposit_percent: row.deposit_percent,
    deposit_amount: row.deposit_amount,
    remaining_amount: row.remaining_amount,
    status: row.status,
    has_receipt: Boolean(row.receipt_filename),
    receipt_url: row.receipt_filename ? `/api/uploads/receipts/${row.id}` : null,
    receipt_mime: row.receipt_mime || '',
    receipt_uploaded_at: row.receipt_uploaded_at,
    hold_expires_at: row.hold_expires_at,
    admin_note: row.admin_note,
    lang: row.lang || 'kk',
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function generateBookingCode(db) {
  const row = db.prepare('SELECT COALESCE(MAX(id), 1000) AS max_id FROM bookings').get();
  const nextNum = 1001 + Number(row?.max_id || 0);
  const rand = Math.floor(Math.random() * 9);
  const code = `SHB-${nextNum}${rand}`;
  const exists = db.prepare('SELECT 1 FROM bookings WHERE code = ?').get(code);
  return exists ? `SHB-${Date.now().toString().slice(-6)}` : code;
}

export function logBookingEvent(db, bookingId, actor, eventType, note = '') {
  db.prepare(
    'INSERT INTO booking_events (booking_id, actor, event_type, note) VALUES (?, ?, ?, ?)'
  ).run(bookingId, actor, eventType, note);
}
