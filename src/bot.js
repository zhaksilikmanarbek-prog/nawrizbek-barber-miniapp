import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { formatBookingRow, getSettings, logBookingEvent } from './db.js';
import { getNowInTimezone, localDateTimeToEpochMs } from './slots.js';

const API_BASE = 'https://api.telegram.org';

function fmtTenge(n) {
  return `${Number(n || 0).toLocaleString('ru-RU').replace(/\u00a0/g, ' ')} ₸`;
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export class BarberBot {
  constructor(db) {
    this.db = db;
    this.token = config.botToken;
    this.enabled = Boolean(this.token);
    this.polling = false;
    this.offset = 0;
    this.abortController = null;
  }

  async call(method, payload = {}) {
    if (!this.enabled) return null;
    try {
      const res = await fetch(`${API_BASE}/bot${this.token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: this.abortController?.signal,
      });
      const data = await res.json();
      if (!data.ok) {
        console.error(`[Bot] ${method} error:`, data.description);
        return null;
      }
      return data.result;
    } catch (err) {
      if (err?.name !== 'AbortError') {
        console.error(`[Bot] ${method} fetch error:`, err.message);
      }
      return null;
    }
  }

  async sendPhoto(chatId, filePath, caption, replyMarkup) {
    if (!this.enabled || !fs.existsSync(filePath)) return null;
    try {
      const buf = fs.readFileSync(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const mime =
        ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      const form = new FormData();
      form.append('chat_id', String(chatId));
      form.append('caption', caption);
      form.append('parse_mode', 'HTML');
      if (replyMarkup) {
        form.append('reply_markup', JSON.stringify(replyMarkup));
      }
      if (ext === '.pdf' || ext === '.svg') {
        form.append('document', new Blob([buf]), path.basename(filePath));
        const res = await fetch(`${API_BASE}/bot${this.token}/sendDocument`, {
          method: 'POST',
          body: form,
        });
        return await res.json();
      }
      form.append('photo', new Blob([buf], { type: mime }), path.basename(filePath));
      const res = await fetch(`${API_BASE}/bot${this.token}/sendPhoto`, {
        method: 'POST',
        body: form,
      });
      return await res.json();
    } catch (err) {
      console.error('[Bot] sendPhoto error:', err.message);
      return null;
    }
  }

  async sendMessage(chatId, text, replyMarkup) {
    return this.call('sendMessage', {
      chat_id: String(chatId),
      text,
      parse_mode: 'HTML',
      reply_markup: replyMarkup,
    });
  }

  buildMiniAppKeyboard(isAdmin = false) {
    const webAppUrl = config.webappUrl;
    const rows = [
      [{ text: '✂️ Жазылу / Записаться', web_app: { url: webAppUrl } }],
    ];
    if (isAdmin) {
      rows.push([
        {
          text: '🛠 Админ панель',
          web_app: { url: `${webAppUrl}${webAppUrl.includes('?') ? '&' : '?'}tab=admin` },
        },
      ]);
    }
    return { inline_keyboard: rows };
  }

  async notifyAdminsNewReceipt(booking) {
    if (!this.enabled || config.adminTelegramIds.length === 0) return;
    const serviceNames = booking.services.map((s) => s.name_kk).join(', ');
    const caption = [
      `<b>🔔 Жаңа төлем чегі — ${escapeHtml(booking.code)}</b>`,
      '',
      `👤 <b>Клиент:</b> ${escapeHtml(booking.client_name)}`,
      `📞 <b>Тел:</b> ${escapeHtml(booking.client_phone)}`,
      booking.telegram_username ? `✈️ @${escapeHtml(booking.telegram_username)}` : '',
      `✂️ <b>Қызмет:</b> ${escapeHtml(serviceNames)}`,
      `📅 <b>Уақыт:</b> ${escapeHtml(booking.booking_date)} · ${escapeHtml(booking.start_time)}–${escapeHtml(booking.end_time)}`,
      `💳 <b>50% алдын ала:</b> ${fmtTenge(booking.deposit_amount)} (барлығы ${fmtTenge(booking.total_price)})`,
      booking.client_comment ? `💬 <i>${escapeHtml(booking.client_comment)}</i>` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const replyMarkup = {
      inline_keyboard: [
        [
          { text: '✅ Растау', callback_data: `approve:${booking.id}` },
          { text: '❌ Бас тарту', callback_data: `reject:${booking.id}` },
        ],
        [
          {
            text: '📋 Админ панельді ашу',
            web_app: { url: `${config.webappUrl}?tab=admin` },
          },
        ],
      ],
    };

    const row = this.db.prepare('SELECT receipt_filename FROM bookings WHERE id = ?').get(booking.id);
    const receiptPath = row?.receipt_filename
      ? path.join(config.receiptsDir, path.basename(row.receipt_filename))
      : '';

    for (const adminId of config.adminTelegramIds) {
      if (receiptPath && fs.existsSync(receiptPath)) {
        await this.sendPhoto(adminId, receiptPath, caption, replyMarkup);
      } else {
        await this.sendMessage(adminId, caption, replyMarkup);
      }
    }
  }

  async notifyAdminsBookingCreated(booking) {
    if (!this.enabled || config.adminTelegramIds.length === 0) return;
    const serviceNames = booking.services.map((s) => s.name_kk).join(', ');
    const text = [
      `<b>🕒 Жаңа бронь (чек күтілуде) — ${escapeHtml(booking.code)}</b>`,
      `👤 ${escapeHtml(booking.client_name)} · ${escapeHtml(booking.client_phone)}`,
      `✂️ ${escapeHtml(serviceNames)}`,
      `📅 ${escapeHtml(booking.booking_date)} · ${escapeHtml(booking.start_time)}`,
      `💳 50% алдын ала: ${fmtTenge(booking.deposit_amount)}`,
    ].join('\n');
    for (const adminId of config.adminTelegramIds) {
      await this.sendMessage(adminId, text);
    }
  }

  async notifyClientStatusChange(booking, newStatus, note = '') {
    if (!this.enabled || !booking.telegram_id || String(booking.telegram_id).startsWith('90000')) {
      return;
    }
    const settings = getSettings(this.db);
    const isRu = booking.lang === 'ru';
    const serviceNames = booking.services
      .map((s) => (isRu ? s.name_ru : s.name_kk))
      .join(', ');
    const address = isRu ? settings.address_ru : settings.address_kk;

    let text = '';
    if (newStatus === 'confirmed') {
      text = isRu
        ? [
            `<b>✅ Ваша запись подтверждена — ${escapeHtml(booking.code)}</b>`,
            '',
            `📅 ${escapeHtml(booking.booking_date)} в ${escapeHtml(booking.start_time)}`,
            `✂️ ${escapeHtml(serviceNames)}`,
            `📍 ${escapeHtml(address)}`,
            `💳 Предоплата получена: ${fmtTenge(booking.deposit_amount)}`,
            `💵 Остаток после услуги: ${fmtTenge(booking.remaining_amount)}`,
            note ? `💬 ${escapeHtml(note)}` : '',
            '',
            'Ждём вас!',
          ]
            .filter(Boolean)
            .join('\n')
        : [
            `<b>✅ Жазылуыңыз расталды — ${escapeHtml(booking.code)}</b>`,
            '',
            `📅 ${escapeHtml(booking.booking_date)} сағат ${escapeHtml(booking.start_time)}`,
            `✂️ ${escapeHtml(serviceNames)}`,
            `📍 ${escapeHtml(address)}`,
            `💳 50% алдын ала төлем қабылданды: ${fmtTenge(booking.deposit_amount)}`,
            `💵 Қызметтен кейін төлейтін сома: ${fmtTenge(booking.remaining_amount)}`,
            note ? `💬 ${escapeHtml(note)}` : '',
            '',
            'Сізді күтеміз!',
          ]
            .filter(Boolean)
            .join('\n');
    } else if (newStatus === 'rejected') {
      text = isRu
        ? [
            `<b>❌ Чек не подтверждён — ${escapeHtml(booking.code)}</b>`,
            `Дата: ${escapeHtml(booking.booking_date)} · ${escapeHtml(booking.start_time)}`,
            note ? `Причина: ${escapeHtml(note)}` : '',
            'Пожалуйста, загрузите корректный чек или выберите другое время в Mini App.',
          ]
            .filter(Boolean)
            .join('\n')
        : [
            `<b>❌ Төлем чегі расталмады — ${escapeHtml(booking.code)}</b>`,
            `Күні: ${escapeHtml(booking.booking_date)} · ${escapeHtml(booking.start_time)}`,
            note ? `Себебі: ${escapeHtml(note)}` : '',
            'Mini App ішінде дұрыс чек жүктеңіз немесе басқа уақыт таңдаңыз.',
          ]
            .filter(Boolean)
            .join('\n');
    } else if (newStatus === 'cancelled') {
      text = isRu
        ? `<b>Запись ${escapeHtml(booking.code)} отменена.</b>\n${note ? `Комментарий: ${escapeHtml(note)}` : ''}`
        : `<b>${escapeHtml(booking.code)} жазылуы жойылды.</b>\n${note ? `Түсініктеме: ${escapeHtml(note)}` : ''}`;
    }

    if (text) {
      await this.sendMessage(booking.telegram_id, text, this.buildMiniAppKeyboard(false));
    }
  }

  async notifyAdminsClientCancelled(booking) {
    if (!this.enabled || config.adminTelegramIds.length === 0) return;
    const text = `ℹ️ <b>Клиент жазылудан бас тартты — ${escapeHtml(booking.code)}</b>\n👤 ${escapeHtml(booking.client_name)}\n📅 ${escapeHtml(booking.booking_date)} · ${escapeHtml(booking.start_time)}`;
    for (const adminId of config.adminTelegramIds) {
      await this.sendMessage(adminId, text);
    }
  }

  async handleUpdate(update) {
    if (update.message) {
      const msg = update.message;
      const chatId = msg.chat?.id;
      const userId = String(msg.from?.id || '');
      const text = String(msg.text || '').trim();
      const isAdmin = config.adminTelegramIds.includes(userId);
      const settings = getSettings(this.db);

      if (text.startsWith('/start') || text.startsWith('/menu')) {
        const welcome = [
          `<b>${escapeHtml(settings.studio_name)}</b> — ${escapeHtml(settings.tagline_kk)}`,
          '',
          'Қазақша: Ыңғайлы уақытты таңдап, 50% Kaspi алдын ала төлеммен онлайн жазылыңыз.',
          'Русский: Выберите удобное время и запишитесь онлайн с предоплатой 50% через Kaspi.',
          '',
          `📍 ${escapeHtml(settings.address_kk)}`,
          `📞 ${escapeHtml(settings.phone)}`,
        ].join('\n');
        await this.sendMessage(chatId, welcome, this.buildMiniAppKeyboard(isAdmin));
      } else if (text.startsWith('/admin') && isAdmin) {
        const counts = this.db
          .prepare(
            `SELECT
              SUM(CASE WHEN status = 'pending_review' THEN 1 ELSE 0 END) AS pending,
              SUM(CASE WHEN status = 'confirmed' AND booking_date = ? THEN 1 ELSE 0 END) AS today_confirmed
             FROM bookings`
          )
          .get(getNowInTimezone().dateStr);
        await this.sendMessage(
          chatId,
          `<b>🛠 Админ ақпарат</b>\nТексерудегі чектер: <b>${counts.pending || 0}</b>\nБүгінгі расталған броньдар: <b>${counts.today_confirmed || 0}</b>`,
          this.buildMiniAppKeyboard(true)
        );
      }
      return;
    }

    if (update.callback_query) {
      const cq = update.callback_query;
      const fromId = String(cq.from?.id || '');
      const data = String(cq.data || '');
      if (!config.adminTelegramIds.includes(fromId)) {
        await this.call('answerCallbackQuery', {
          callback_query_id: cq.id,
          text: 'Тек әкімшіге рұқсат / Только для администратора',
          show_alert: true,
        });
        return;
      }

      const [action, rawId] = data.split(':');
      const bookingId = Number(rawId);
      if (!bookingId || !['approve', 'reject'].includes(action)) return;

      const row = this.db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
      if (!row) {
        await this.call('answerCallbackQuery', {
          callback_query_id: cq.id,
          text: 'Бронь табылмады',
          show_alert: true,
        });
        return;
      }

      const newStatus = action === 'approve' ? 'confirmed' : 'rejected';
      const defaultNote =
        action === 'approve'
          ? 'Telegram бот арқылы расталды'
          : 'Чек анық емес немесе төлем түскен жоқ';

      this.db
        .prepare(
          `UPDATE bookings SET status = ?, admin_note = ?, updated_at = datetime('now') WHERE id = ?`
        )
        .run(newStatus, defaultNote, bookingId);
      logBookingEvent(this.db, bookingId, `tg_admin:${fromId}`, newStatus, defaultNote);

      const updated = formatBookingRow(
        this.db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId)
      );
      await this.notifyClientStatusChange(updated, newStatus, defaultNote);

      await this.call('answerCallbackQuery', {
        callback_query_id: cq.id,
        text: action === 'approve' ? '✅ Расталды!' : '❌ Бас тартылды',
      });

      if (cq.message?.chat?.id && cq.message?.message_id) {
        const suffix =
          action === 'approve'
            ? '\n\n<b>✅ Күйі: РАСТАЛДЫ</b>'
            : '\n\n<b>❌ Күйі: БАС ТАРТЫЛДЫ</b>';
        if (cq.message.caption !== undefined) {
          await this.call('editMessageCaption', {
            chat_id: cq.message.chat.id,
            message_id: cq.message.message_id,
            caption: `${cq.message.caption}${suffix}`,
            parse_mode: 'HTML',
          });
        } else {
          await this.call('editMessageText', {
            chat_id: cq.message.chat.id,
            message_id: cq.message.message_id,
            text: `${cq.message.text}${suffix}`,
            parse_mode: 'HTML',
          });
        }
      }
    }
  }

  async sendDueReminders() {
    if (!this.enabled) return;
    const settings = getSettings(this.db);
    const hoursBefore = Math.max(1, Number(settings.reminder_hours_before || 2));
    const nowMs = Date.now();
    const rows = this.db
      .prepare(
        `SELECT * FROM bookings WHERE status = 'confirmed' AND reminder_sent = 0`
      )
      .all();

    for (const row of rows) {
      const startMs = localDateTimeToEpochMs(row.booking_date, row.start_time, config.timezone);
      const diffMs = startMs - nowMs;
      if (diffMs > 0 && diffMs <= hoursBefore * 3600 * 1000) {
        const booking = formatBookingRow(row);
        if (!String(booking.telegram_id).startsWith('90000')) {
          const isRu = booking.lang === 'ru';
          const text = isRu
            ? `⏰ <b>Напоминание о записи ${escapeHtml(booking.code)}</b>\nЖдём вас ${escapeHtml(booking.booking_date)} в <b>${escapeHtml(booking.start_time)}</b>.\n📍 ${escapeHtml(settings.address_ru)}`
            : `⏰ <b>Жазылу туралы еске салу — ${escapeHtml(booking.code)}</b>\nСізді ${escapeHtml(booking.booking_date)} сағат <b>${escapeHtml(booking.start_time)}</b> күтеміз.\n📍 ${escapeHtml(settings.address_kk)}`;
          await this.sendMessage(booking.telegram_id, text, this.buildMiniAppKeyboard(false));
        }
        this.db.prepare('UPDATE bookings SET reminder_sent = 1 WHERE id = ?').run(row.id);
      }
    }
  }

  async configureMenuButton() {
    if (!this.enabled || !config.webappUrl.startsWith('https://')) return;
    await this.call('setChatMenuButton', {
      menu_button: {
        type: 'web_app',
        text: 'Жазылу',
        web_app: { url: config.webappUrl },
      },
    });
    await this.call('setMyCommands', {
      commands: [
        { command: 'start', description: 'Барбершопқа жазылу / Записаться' },
        { command: 'admin', description: 'Админ статистика' },
      ],
    });
  }

  startPolling() {
    if (!this.enabled || config.botUseWebhook) return;
    this.polling = true;
    this.abortController = new AbortController();
    this.configureMenuButton().catch(() => {});
    console.log('[Bot] Telegram long polling started');
    this._pollLoop();
  }

  async _pollLoop() {
    while (this.polling) {
      const updates = await this.call('getUpdates', {
        offset: this.offset,
        timeout: 25,
        allowed_updates: ['message', 'callback_query'],
      });
      if (Array.isArray(updates)) {
        for (const update of updates) {
          this.offset = update.update_id + 1;
          try {
            await this.handleUpdate(update);
          } catch (err) {
            console.error('[Bot] handleUpdate error:', err.message);
          }
        }
      } else {
        await new Promise((r) => setTimeout(r, 2500));
      }
    }
  }

  stop() {
    this.polling = false;
    this.abortController?.abort();
  }
}
