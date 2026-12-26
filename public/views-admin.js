import { esc, fmtDateNice, fmtTenge, I18N } from './i18n.js';

function loc(obj, field, lang) {
  return obj?.[`${field}_${lang}`] || obj?.[`${field}_kk`] || '';
}

function serviceNames(services, lang) {
  return (services || []).map((s) => (lang === 'ru' ? s.name_ru : s.name_kk)).join(' · ');
}

function statusPillHtml(status, t) {
  return `<span class="pill pill-${esc(status)}">${esc(t(`status_${status}`))}</span>`;
}

export function renderAdminView(ctx) {
  const { state, t, main } = ctx;
  const tab = state.admin.tab || 'overview';
  const pendingCount = state.admin.overview?.stats?.pending_count || 0;

  ctx.clearStickyBar();
  main.classList.remove('has-sticky-bar');

  const tabs = [
    ['overview', t('adm_overview'), pendingCount],
    ['bookings', t('adm_bookings'), 0],
    ['schedule', t('adm_schedule'), 0],
    ['services', t('adm_services'), 0],
    ['settings', t('adm_settings'), 0],
  ];

  const headerHtml = `
    <div class="view-enter">
      <h1 class="page-title">${esc(t('admin_title'))}</h1>
      <p class="page-sub">${esc(t('admin_sub'))}</p>
      <div class="admin-tabs">
        ${tabs
          .map(
            ([id, label, count]) => `
          <button type="button" class="admin-tab ${tab === id ? 'active' : ''}" data-adm-tab="${id}">
            <span>${esc(label)}</span>
            ${count > 0 ? `<span class="admin-tab-count">${count}</span>` : ''}
          </button>`
          )
          .join('')}
      </div>
      <div id="adminSubContent"></div>
    </div>
  `;

  main.innerHTML = headerHtml;
  main.querySelectorAll('[data-adm-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.admin.tab = btn.dataset.admTab;
      ctx.loadAdminTab();
    });
  });

  const body = main.querySelector('#adminSubContent');
  if (tab === 'overview') renderAdminOverview(ctx, body);
  else if (tab === 'bookings') renderAdminBookings(ctx, body);
  else if (tab === 'schedule') renderAdminSchedule(ctx, body);
  else if (tab === 'services') renderAdminServices(ctx, body);
  else if (tab === 'settings') renderAdminSettings(ctx, body);
}

function renderAdminOverview(ctx, body) {
  const { state, t } = ctx;
  const ov = state.admin.overview;
  if (!ov) {
    body.innerHTML = `<div class="empty-state"><p>...</p></div>`;
    return;
  }
  const { stats, pendingReviews, todayBookings } = ov;
  const { lang } = state;

  body.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">${esc(t('kpi_pending'))}</div>
        <div class="kpi-val" style="${stats.pending_count > 0 ? 'color:var(--kaspi)' : ''}">${esc(stats.pending_count || 0)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${esc(t('kpi_today'))}</div>
        <div class="kpi-val">${esc(stats.today_count || 0)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${esc(t('kpi_today_rev'))}</div>
        <div class="kpi-val" style="font-size:18px">${fmtTenge(stats.today_revenue || 0)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${esc(t('kpi_month_rev'))}</div>
        <div class="kpi-val" style="font-size:18px">${fmtTenge(stats.month_revenue || 0)}</div>
        <div class="kpi-sub">50%: ${fmtTenge(stats.month_deposits || 0)}</div>
      </div>
    </div>

    <div class="section-header" style="margin-top:4px">
      <h2 class="section-title">${esc(t('queue_title'))}</h2>
    </div>
    ${
      pendingReviews.length === 0
        ? `<div class="empty-state" style="margin-bottom:16px"><strong>${esc(t('queue_empty'))}</strong><p>${esc(t('queue_empty_sub'))}</p></div>`
        : pendingReviews
            .map(
              (b) => `
          <article class="review-card">
            <div class="review-head">
              ${
                b.has_receipt
                  ? `<img class="receipt-thumb" src="${ctx.api.receiptUrl(b.id, b.updated_at)}" alt="Receipt" data-zoom-rcpt="${b.id}" />`
                  : ''
              }
              <div class="review-meta">
                <div class="bk-top" style="margin-bottom:4px">
                  <span class="mono-code">${esc(b.code)}</span>
                  <strong style="color:var(--kaspi);font-size:14px">${fmtTenge(b.deposit_amount)}</strong>
                </div>
                <div class="review-client">${esc(b.client_name)}</div>
                <a class="review-phone" href="tel:${esc(b.client_phone)}">${esc(b.client_phone)}</a>
                <div class="srv-meta" style="margin-top:5px">${esc(fmtDateNice(b.booking_date, lang))} · <strong>${esc(b.start_time)}–${esc(b.end_time)}</strong></div>
                <div class="srv-meta">${esc(serviceNames(b.services, lang))}</div>
              </div>
            </div>
            ${b.client_comment ? `<div class="bk-note" style="background:var(--bg-subtle);color:var(--ink-secondary)">${esc(b.client_comment)}</div>` : ''}
            <div class="bk-actions">
              <button type="button" class="btn btn-ok btn-sm" data-adm-approve="${b.id}">✓ ${esc(t('approve_btn'))}</button>
              <button type="button" class="btn btn-danger-soft btn-sm" data-adm-reject="${b.id}">✕ ${esc(t('reject_btn'))}</button>
            </div>
          </article>`
            )
            .join('')
    }

    <div class="section-header">
      <h2 class="section-title">${esc(t('today_schedule_title'))}</h2>
    </div>
    ${
      todayBookings.length === 0
        ? `<div class="empty-state"><strong>${esc(t('today_empty'))}</strong></div>`
        : todayBookings
            .map(
              (b) => `
          <article class="booking-card">
            <div class="bk-top">
              <strong>${esc(b.start_time)} – ${esc(b.end_time)}</strong>
              ${statusPillHtml(b.status, t)}
            </div>
            <div class="review-client" style="font-size:14.5px">${esc(b.client_name)} · <a class="review-phone" href="tel:${esc(b.client_phone)}">${esc(b.client_phone)}</a></div>
            <div class="bk-services" style="margin-bottom:8px">${esc(serviceNames(b.services, lang))} · ${fmtTenge(b.total_price)}</div>
            <div class="bk-actions">
              ${b.has_receipt ? `<button type="button" class="btn btn-ghost btn-sm" data-zoom-rcpt="${b.id}">${esc(t('view_receipt'))}</button>` : ''}
              ${b.status === 'confirmed' ? `<button type="button" class="btn btn-primary btn-sm" data-adm-complete="${b.id}">${esc(t('complete_btn'))}</button>` : ''}
              ${['confirmed', 'pending_review', 'awaiting_payment'].includes(b.status) ? `<button type="button" class="btn btn-danger-soft btn-sm" data-adm-cancel="${b.id}">${esc(t('cancel_btn'))}</button>` : ''}
            </div>
          </article>`
            )
            .join('')
    }
  `;

  bindAdminBookingActions(ctx, body);
}

function renderAdminBookings(ctx, body) {
  const { state, t } = ctx;
  const { lang } = state;
  const filter = state.admin.bookingFilter || 'all';
  const query = state.admin.bookingQuery || '';
  const list = state.admin.bookings || [];
  const statuses = [
    ['all', t('filter_all')],
    ['pending_review', t('status_pending_review')],
    ['confirmed', t('status_confirmed')],
    ['awaiting_payment', t('status_awaiting_payment')],
    ['completed', t('status_completed')],
    ['rejected', t('status_rejected')],
    ['cancelled', t('status_cancelled')],
  ];

  body.innerHTML = `
    <div class="field" style="margin-bottom:10px">
      <input class="input" id="admSearchInput" type="search" value="${esc(query)}" placeholder="${esc(t('search_ph'))}" />
    </div>
    <div class="chip-row">
      ${statuses
        .map(
          ([id, label]) =>
            `<button type="button" class="chip ${filter === id ? 'active' : ''}" data-adm-status="${id}">${esc(label)}</button>`
        )
        .join('')}
    </div>
    ${
      list.length === 0
        ? `<div class="empty-state"><strong>${esc(t('empty_bookings_title'))}</strong></div>`
        : list
            .map(
              (b) => `
          <article class="booking-card">
            <div class="bk-top">
              <span class="mono-code">${esc(b.code)}</span>
              ${statusPillHtml(b.status, t)}
            </div>
            <div class="bk-when">${esc(fmtDateNice(b.booking_date, lang))} · ${esc(b.start_time)}–${esc(b.end_time)}</div>
            <div class="review-client" style="font-size:14px">${esc(b.client_name)} · <a class="review-phone" href="tel:${esc(b.client_phone)}">${esc(b.client_phone)}</a></div>
            <div class="bk-services">${esc(serviceNames(b.services, lang))}</div>
            <div class="bk-money">
              <span>50%: <strong>${fmtTenge(b.deposit_amount)}</strong></span>
              <span>${esc(t('total'))}: <strong>${fmtTenge(b.total_price)}</strong></span>
            </div>
            <div class="bk-actions">
              ${b.has_receipt ? `<button type="button" class="btn btn-ghost btn-sm" data-zoom-rcpt="${b.id}">${esc(t('view_receipt'))}</button>` : ''}
              ${b.status === 'pending_review' || b.status === 'awaiting_payment' ? `<button type="button" class="btn btn-ok btn-sm" data-adm-approve="${b.id}">${esc(t('approve_btn'))}</button>` : ''}
              ${b.status === 'pending_review' ? `<button type="button" class="btn btn-danger-soft btn-sm" data-adm-reject="${b.id}">${esc(t('reject_btn'))}</button>` : ''}
              ${b.status === 'confirmed' ? `<button type="button" class="btn btn-primary btn-sm" data-adm-complete="${b.id}">${esc(t('complete_btn'))}</button>` : ''}
              ${['confirmed', 'awaiting_payment'].includes(b.status) ? `<button type="button" class="btn btn-danger-soft btn-sm" data-adm-cancel="${b.id}">${esc(t('cancel_btn'))}</button>` : ''}
            </div>
          </article>`
            )
            .join('')
    }
  `;

  let searchTimer = null;
  body.querySelector('#admSearchInput')?.addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.admin.bookingQuery = e.target.value.trim();
      ctx.loadAdminBookings();
    }, 280);
  });
  body.querySelectorAll('[data-adm-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.admin.bookingFilter = btn.dataset.admStatus;
      ctx.loadAdminBookings();
    });
  });

  bindAdminBookingActions(ctx, body);
}

function bindAdminBookingActions(ctx, container) {
  const { t } = ctx;
  container.querySelectorAll('[data-zoom-rcpt]').forEach((el) => {
    el.addEventListener('click', () => {
      ctx.openReceiptSheet(Number(el.dataset.zoomRcpt));
    });
  });
  container.querySelectorAll('[data-adm-approve]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.admApprove);
      btn.disabled = true;
      try {
        await ctx.api.adminSetBookingStatus(id, 'confirmed', '');
        ctx.haptic('success');
        ctx.toast(t('saved_toast'), 'ok');
        ctx.refreshAdminCurrent();
      } catch {
        btn.disabled = false;
        ctx.toast(t('err_generic'), 'err');
      }
    });
  });
  container.querySelectorAll('[data-adm-reject]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openRejectModal(ctx, Number(btn.dataset.admReject));
    });
  });
  container.querySelectorAll('[data-adm-complete]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.admComplete);
      try {
        await ctx.api.adminSetBookingStatus(id, 'completed', '');
        ctx.toast(t('saved_toast'), 'ok');
        ctx.refreshAdminCurrent();
      } catch {
        ctx.toast(t('err_generic'), 'err');
      }
    });
  });
  container.querySelectorAll('[data-adm-cancel]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm(t('confirm_cancel'))) return;
      const id = Number(btn.dataset.admCancel);
      try {
        await ctx.api.adminSetBookingStatus(id, 'cancelled', '');
        ctx.toast(t('cancel_success'), 'ok');
        ctx.refreshAdminCurrent();
      } catch {
        ctx.toast(t('err_generic'), 'err');
      }
    });
  });
}

function openRejectModal(ctx, bookingId) {
  const { t, state } = ctx;
  const reasons = (I18N[state.lang] || I18N.kk).reject_reasons;
  ctx.openSheet(
    t('reject_sheet_title'),
    `
      <div class="reason-chips">
        ${reasons.map((r) => `<button type="button" class="chip" data-quick-reason="${esc(r)}">${esc(r)}</button>`).join('')}
      </div>
      <div class="field">
        <textarea class="textarea" id="rejectReasonInput" placeholder="${esc(t('reject_custom_ph'))}"></textarea>
      </div>
      <button type="button" class="btn btn-kaspi btn-block" id="confirmRejectBtn">${esc(t('reject_btn'))}</button>
    `,
    (sheetBody) => {
      const input = sheetBody.querySelector('#rejectReasonInput');
      sheetBody.querySelectorAll('[data-quick-reason]').forEach((chip) => {
        chip.addEventListener('click', () => {
          input.value = chip.dataset.quickReason;
        });
      });
      sheetBody.querySelector('#confirmRejectBtn').addEventListener('click', async () => {
        const note = input.value.trim();
        try {
          await ctx.api.adminSetBookingStatus(bookingId, 'rejected', note);
          ctx.closeSheet();
          ctx.toast(t('saved_toast'), 'ok');
          ctx.refreshAdminCurrent();
        } catch {
          ctx.toast(t('err_generic'), 'err');
        }
      });
    }
  );
}

function renderAdminSchedule(ctx, body) {
  const { state, t } = ctx;
  const blocks = state.admin.blocks || [];
  const todayStr = state.now?.dateStr || new Date().toISOString().slice(0, 10);

  body.innerHTML = `
    <div class="card" style="margin-bottom:16px">
      <h2 class="section-title" style="margin-bottom:12px">${esc(t('block_title'))}</h2>
      <form id="addBlockForm">
        <div class="field">
          <label for="blkDate">${esc(t('block_date'))}</label>
          <input class="input" id="blkDate" type="date" value="${esc(todayStr)}" required />
        </div>
        <div class="switch-row">
          <span style="font-size:13.5px;font-weight:700">${esc(t('block_full_day'))}</span>
          <button type="button" class="toggle" id="blkFullToggle" aria-pressed="false"></button>
        </div>
        <div class="field-row" id="blkTimeFields">
          <div class="field">
            <label for="blkStart">${esc(t('block_start'))}</label>
            <input class="input" id="blkStart" type="time" value="14:00" />
          </div>
          <div class="field">
            <label for="blkEnd">${esc(t('block_end'))}</label>
            <input class="input" id="blkEnd" type="time" value="16:00" />
          </div>
        </div>
        <div class="field">
          <input class="input" id="blkReason" type="text" placeholder="${esc(t('block_reason'))}" />
        </div>
        <button type="submit" class="btn btn-primary btn-block btn-sm">${esc(t('block_add_btn'))}</button>
      </form>
    </div>

    <div class="section-header" style="margin-top:6px">
      <h2 class="section-title">${esc(t('blocks_list_title'))}</h2>
    </div>
    ${
      blocks.length === 0
        ? `<div class="empty-state"><strong>${esc(t('blocks_empty'))}</strong></div>`
        : blocks
            .map(
              (bl) => `
          <div class="block-item">
            <div>
              <div class="block-date">${esc(fmtDateNice(bl.block_date, state.lang))} · ${bl.is_full_day ? esc(t('day_off_word')) : `${esc(bl.start_time)}–${esc(bl.end_time)}`}</div>
              ${bl.reason ? `<div class="block-sub">${esc(bl.reason)}</div>` : ''}
            </div>
            <button type="button" class="btn btn-danger-soft btn-sm" data-del-blk="${bl.id}">${esc(t('delete_btn'))}</button>
          </div>`
            )
            .join('')
    }
  `;

  let isFullDay = false;
  const fullToggle = body.querySelector('#blkFullToggle');
  const timeFields = body.querySelector('#blkTimeFields');
  fullToggle?.addEventListener('click', () => {
    isFullDay = !isFullDay;
    fullToggle.classList.toggle('on', isFullDay);
    fullToggle.setAttribute('aria-pressed', String(isFullDay));
    timeFields.classList.toggle('hidden', isFullDay);
  });

  body.querySelector('#addBlockForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await ctx.api.adminAddBlock({
        blockDate: body.querySelector('#blkDate').value,
        isFullDay,
        startTime: body.querySelector('#blkStart').value,
        endTime: body.querySelector('#blkEnd').value,
        reason: body.querySelector('#blkReason').value.trim(),
      });
      ctx.toast(t('saved_toast'), 'ok');
      ctx.loadAdminTab();
    } catch {
      ctx.toast(t('err_generic'), 'err');
    }
  });

  body.querySelectorAll('[data-del-blk]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await ctx.api.adminDeleteBlock(Number(btn.dataset.delBlk));
        ctx.toast(t('saved_toast'), 'ok');
        ctx.loadAdminTab();
      } catch {
        ctx.toast(t('err_generic'), 'err');
      }
    });
  });
}

function renderAdminServices(ctx, body) {
  const { state, t } = ctx;
  const services = state.admin.services || [];

  body.innerHTML = `
    <button type="button" class="btn btn-primary btn-block btn-sm" id="addServiceBtn" style="margin-bottom:14px">${esc(t('add_service_btn'))}</button>
    ${services
      .map(
        (s) => `
      <div class="admin-service-row ${s.is_active ? '' : 'inactive'}">
        <div style="min-width:0;flex:1">
          <div class="srv-name">${esc(loc(s, 'name', state.lang))}${s.is_popular ? `<span class="badge-popular">${esc(t('popular_badge'))}</span>` : ''}</div>
          <div class="srv-meta">${fmtTenge(s.price)} · ${s.duration_minutes} ${esc(t('min_short'))} · 50%: ${fmtTenge(Math.ceil((s.price * (state.settings.deposit_percent || 50)) / 100))}</div>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0">
          <button type="button" class="btn btn-ghost btn-sm" data-edit-srv="${s.id}">${esc(t('edit_btn'))}</button>
          <button type="button" class="toggle ${s.is_active ? 'on' : ''}" data-toggle-srv-active="${s.id}" aria-label="Toggle active"></button>
        </div>
      </div>`
      )
      .join('')}
  `;

  body.querySelector('#addServiceBtn')?.addEventListener('click', () => openServiceSheet(ctx, null));
  body.querySelectorAll('[data-edit-srv]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const s = services.find((x) => x.id === Number(btn.dataset.editSrv));
      if (s) openServiceSheet(ctx, s);
    });
  });
  body.querySelectorAll('[data-toggle-srv-active]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const s = services.find((x) => x.id === Number(btn.dataset.toggleSrvActive));
      if (!s) return;
      try {
        await ctx.api.adminUpdateService(s.id, { is_active: !s.is_active });
        await ctx.refreshBootstrap();
        ctx.loadAdminTab();
      } catch {
        ctx.toast(t('err_generic'), 'err');
      }
    });
  });
}

function openServiceSheet(ctx, service) {
  const { t } = ctx;
  const isEdit = Boolean(service);
  const s = service || {
    category: 'hair',
    name_kk: '',
    name_ru: '',
    description_kk: '',
    description_ru: '',
    price: 5000,
    duration_minutes: 45,
    is_popular: 0,
    sort_order: 10,
  };

  ctx.openSheet(
    isEdit ? t('edit_btn') : t('add_service_btn'),
    `
      <form id="serviceEditForm">
        <div class="field">
          <label>Қызмет атауы (ҚАЗ)</label>
          <input class="input" name="name_kk" required value="${esc(s.name_kk)}" />
        </div>
        <div class="field">
          <label>Название (РУС)</label>
          <input class="input" name="name_ru" required value="${esc(s.name_ru)}" />
        </div>
        <div class="field-row">
          <div class="field">
            <label>Бағасы / Цена (₸)</label>
            <input class="input" name="price" type="number" min="0" step="100" required value="${esc(s.price)}" />
          </div>
          <div class="field">
            <label>Минут</label>
            <input class="input" name="duration_minutes" type="number" min="10" max="360" step="5" required value="${esc(s.duration_minutes)}" />
          </div>
        </div>
        <div class="field-row">
          <div class="field">
            <label>Санат / Категория</label>
            <select class="select" name="category">
              <option value="combo" ${s.category === 'combo' ? 'selected' : ''}>Кешен / Комплекс</option>
              <option value="hair" ${s.category === 'hair' ? 'selected' : ''}>Шаш / Стрижка</option>
              <option value="beard" ${s.category === 'beard' ? 'selected' : ''}>Сақал / Борода</option>
              <option value="care" ${s.category === 'care' ? 'selected' : ''}>Күтім / Уход</option>
            </select>
          </div>
          <div class="field">
            <label>Реті / Порядок</label>
            <input class="input" name="sort_order" type="number" value="${esc(s.sort_order)}" />
          </div>
        </div>
        <div class="field">
          <label>Сипаттамасы (ҚАЗ)</label>
          <textarea class="textarea" name="description_kk">${esc(s.description_kk)}</textarea>
        </div>
        <div class="field">
          <label>Описание (РУС)</label>
          <textarea class="textarea" name="description_ru">${esc(s.description_ru)}</textarea>
        </div>
        <div class="switch-row" style="margin-bottom:12px">
          <span style="font-size:13.5px;font-weight:700">Хит / Популярная</span>
          <button type="button" class="toggle ${s.is_popular ? 'on' : ''}" id="srvPopularToggle"></button>
        </div>
        <button type="submit" class="btn btn-primary btn-block">${esc(t('save_btn'))}</button>
        ${isEdit ? `<button type="button" class="btn btn-danger-soft btn-block btn-sm" id="srvDeleteBtn" style="margin-top:8px">${esc(t('delete_btn'))}</button>` : ''}
      </form>
    `,
    (sheetBody) => {
      let isPop = Boolean(s.is_popular);
      const popBtn = sheetBody.querySelector('#srvPopularToggle');
      popBtn.addEventListener('click', () => {
        isPop = !isPop;
        popBtn.classList.toggle('on', isPop);
      });
      sheetBody.querySelector('#serviceEditForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const payload = {
          name_kk: fd.get('name_kk'),
          name_ru: fd.get('name_ru'),
          price: Number(fd.get('price')),
          duration_minutes: Number(fd.get('duration_minutes')),
          category: fd.get('category'),
          sort_order: Number(fd.get('sort_order')),
          description_kk: fd.get('description_kk'),
          description_ru: fd.get('description_ru'),
          is_popular: isPop,
        };
        try {
          if (isEdit) await ctx.api.adminUpdateService(s.id, payload);
          else await ctx.api.adminCreateService(payload);
          ctx.closeSheet();
          ctx.toast(t('saved_toast'), 'ok');
          await ctx.refreshBootstrap();
          ctx.loadAdminTab();
        } catch {
          ctx.toast(t('err_generic'), 'err');
        }
      });
      sheetBody.querySelector('#srvDeleteBtn')?.addEventListener('click', async () => {
        if (!confirm(t('delete_btn') + '?')) return;
        await ctx.api.adminDeleteService(s.id);
        ctx.closeSheet();
        ctx.toast(t('saved_toast'), 'ok');
        await ctx.refreshBootstrap();
        ctx.loadAdminTab();
      });
    }
  );
}

function renderAdminSettings(ctx, body) {
  const { state, t } = ctx;
  const st = state.settings;
  const dict = I18N[state.lang] || I18N.kk;
  const orderedDays = [1, 2, 3, 4, 5, 6, 0];

  body.innerHTML = `
    <form id="settingsForm">
      <div class="card" style="margin-bottom:14px">
        <h2 class="section-title" style="margin-bottom:12px">${esc(t('settings_kaspi'))}</h2>
        <div class="kaspi-qr-wrap" style="margin-bottom:12px">
          <img class="kaspi-qr-img" id="admQrPreview" src="/api/kaspi-qr?v=${Date.now()}" alt="Kaspi QR" style="width:132px;height:132px" />
          <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;justify-content:center">
            <label class="btn btn-outline btn-sm" style="position:relative;overflow:hidden;cursor:pointer">
              ${esc(t('upload_qr_btn'))}
              <input type="file" id="admQrUploadInput" accept="image/jpeg,image/png,image/webp" style="position:absolute;inset:0;opacity:0;cursor:pointer" />
            </label>
            ${st.has_custom_qr ? `<button type="button" class="btn btn-danger-soft btn-sm" id="admQrRemoveBtn">${esc(t('remove_qr_btn'))}</button>` : ''}
          </div>
        </div>
        <div class="field-row">
          <div class="field">
            <label>Kaspi телефон</label>
            <input class="input" name="kaspi_phone" value="${esc(st.kaspi_phone)}" />
          </div>
          <div class="field">
            <label>Алушы / Получатель</label>
            <input class="input" name="kaspi_recipient" value="${esc(st.kaspi_recipient)}" />
          </div>
        </div>
        <div class="field">
          <label>Kaspi Pay сілтемесі / Ссылка</label>
          <input class="input" name="kaspi_pay_link" value="${esc(st.kaspi_pay_link)}" />
        </div>
        <div class="field-row">
          <div class="field">
            <label>Алдын ала төлем (%)</label>
            <input class="input" name="deposit_percent" type="number" min="10" max="100" value="${esc(st.deposit_percent)}" />
          </div>
          <div class="field">
            <label>Төлем күту (мин)</label>
            <input class="input" name="hold_minutes" type="number" min="5" max="120" value="${esc(st.hold_minutes)}" />
          </div>
        </div>
        <div class="field-row">
          <div class="field">
            <label>Бас тарту шегі (сағ)</label>
            <input class="input" name="cancel_cutoff_hours" type="number" min="0" max="48" value="${esc(st.cancel_cutoff_hours)}" />
          </div>
          <div class="field">
            <label>Слот қадамы (мин)</label>
            <input class="input" name="slot_step_minutes" type="number" min="15" max="60" step="5" value="${esc(st.slot_step_minutes)}" />
          </div>
        </div>
      </div>

      <div class="card" style="margin-bottom:14px">
        <h2 class="section-title" style="margin-bottom:12px">${esc(t('settings_studio'))}</h2>
        <div class="field-row">
          <div class="field">
            <label>Бренд</label>
            <input class="input" name="studio_name" value="${esc(st.studio_name)}" />
          </div>
          <div class="field">
            <label>Телефон</label>
            <input class="input" name="phone" value="${esc(st.phone)}" />
          </div>
        </div>
        <div class="field-row">
          <div class="field">
            <label>Шебер (ҚАЗ)</label>
            <input class="input" name="master_name_kk" value="${esc(st.master_name_kk)}" />
          </div>
          <div class="field">
            <label>Мастер (РУС)</label>
            <input class="input" name="master_name_ru" value="${esc(st.master_name_ru)}" />
          </div>
        </div>
        <div class="field">
          <label>Мекенжай (ҚАЗ)</label>
          <input class="input" name="address_kk" value="${esc(st.address_kk)}" />
        </div>
        <div class="field">
          <label>Адрес (РУС)</label>
          <input class="input" name="address_ru" value="${esc(st.address_ru)}" />
        </div>
        <div class="field-row">
          <div class="field">
            <label>Instagram</label>
            <input class="input" name="instagram" value="${esc(st.instagram)}" />
          </div>
          <div class="field">
            <label>WhatsApp</label>
            <input class="input" name="whatsapp" value="${esc(st.whatsapp)}" />
          </div>
        </div>
        <div class="field">
          <label>Ереже (ҚАЗ)</label>
          <textarea class="textarea" name="policy_kk">${esc(st.policy_kk)}</textarea>
        </div>
        <div class="field">
          <label>Правила (РУС)</label>
          <textarea class="textarea" name="policy_ru">${esc(st.policy_ru)}</textarea>
        </div>
      </div>

      <div class="card" style="margin-bottom:14px">
        <h2 class="section-title" style="margin-bottom:12px">${esc(t('settings_hours'))}</h2>
        ${orderedDays
          .map((d) => {
            const ds = st.work_schedule?.[String(d)] || { enabled: false, start: '10:00', end: '21:00', lunchStart: '', lunchEnd: '' };
            return `
              <div class="sched-edit-card" data-day="${d}">
                <div class="sched-edit-top">
                  <strong>${esc(dict.weekdays_full[d])}</strong>
                  <button type="button" class="toggle ${ds.enabled ? 'on' : ''}" data-day-toggle="${d}"></button>
                </div>
                <div class="sched-times ${ds.enabled ? '' : 'hidden'}" data-day-times="${d}">
                  <label>Басталуы <input class="input" type="time" data-d-start="${d}" value="${esc(ds.start)}" /></label>
                  <label>Аяқталуы <input class="input" type="time" data-d-end="${d}" value="${esc(ds.end)}" /></label>
                  <label>Үзіліс басы <input class="input" type="time" data-d-lstart="${d}" value="${esc(ds.lunchStart || '')}" /></label>
                  <label>Үзіліс соңы <input class="input" type="time" data-d-lend="${d}" value="${esc(ds.lunchEnd || '')}" /></label>
                </div>
              </div>`;
          })
          .join('')}
      </div>

      <button type="submit" class="btn btn-primary btn-block">${esc(t('save_btn'))}</button>
    </form>
  `;

  const dayEnabledMap = {};
  for (let d = 0; d <= 6; d++) {
    dayEnabledMap[d] = Boolean(st.work_schedule?.[String(d)]?.enabled);
  }

  body.querySelectorAll('[data-day-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const d = Number(btn.dataset.dayToggle);
      dayEnabledMap[d] = !dayEnabledMap[d];
      btn.classList.toggle('on', dayEnabledMap[d]);
      body.querySelector(`[data-day-times="${d}"]`)?.classList.toggle('hidden', !dayEnabledMap[d]);
    });
  });

  body.querySelector('#admQrUploadInput')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { settings } = await ctx.api.adminUploadQr(file);
      state.settings = settings;
      ctx.toast(t('saved_toast'), 'ok');
      renderAdminSettings(ctx, body);
    } catch {
      ctx.toast(t('err_generic'), 'err');
    }
  });

  body.querySelector('#admQrRemoveBtn')?.addEventListener('click', async () => {
    const { settings } = await ctx.api.adminDeleteQr();
    state.settings = settings;
    ctx.toast(t('saved_toast'), 'ok');
    renderAdminSettings(ctx, body);
  });

  body.querySelector('#settingsForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const work_schedule = {};
    for (let d = 0; d <= 6; d++) {
      work_schedule[d] = {
        enabled: dayEnabledMap[d],
        start: body.querySelector(`[data-d-start="${d}"]`)?.value || '10:00',
        end: body.querySelector(`[data-d-end="${d}"]`)?.value || '21:00',
        lunchStart: body.querySelector(`[data-d-lstart="${d}"]`)?.value || '',
        lunchEnd: body.querySelector(`[data-d-lend="${d}"]`)?.value || '',
      };
    }

    const payload = {
      kaspi_phone: fd.get('kaspi_phone'),
      kaspi_recipient: fd.get('kaspi_recipient'),
      kaspi_pay_link: fd.get('kaspi_pay_link'),
      deposit_percent: Number(fd.get('deposit_percent')),
      hold_minutes: Number(fd.get('hold_minutes')),
      cancel_cutoff_hours: Number(fd.get('cancel_cutoff_hours')),
      slot_step_minutes: Number(fd.get('slot_step_minutes')),
      studio_name: fd.get('studio_name'),
      phone: fd.get('phone'),
      master_name_kk: fd.get('master_name_kk'),
      master_name_ru: fd.get('master_name_ru'),
      address_kk: fd.get('address_kk'),
      address_ru: fd.get('address_ru'),
      instagram: fd.get('instagram'),
      whatsapp: fd.get('whatsapp'),
      policy_kk: fd.get('policy_kk'),
      policy_ru: fd.get('policy_ru'),
      work_schedule,
    };

    try {
      const { settings } = await ctx.api.adminUpdateSettings(payload);
      state.settings = settings;
      ctx.toast(t('saved_toast'), 'ok');
      ctx.syncChrome();
    } catch {
      ctx.toast(t('err_generic'), 'err');
    }
  });
}
