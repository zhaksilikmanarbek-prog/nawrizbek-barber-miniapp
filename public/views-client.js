import { esc, fmtDateNice, fmtTenge, I18N } from './i18n.js';

function loc(obj, field, lang) {
  return obj?.[`${field}_${lang}`] || obj?.[`${field}_kk`] || '';
}

function calcDeposit(price, percent) {
  return Math.ceil((Number(price || 0) * Number(percent || 50)) / 100);
}

function serviceSummary(services, lang) {
  return (services || []).map((s) => (lang === 'ru' ? s.name_ru : s.name_kk)).join(' · ');
}

function statusPillHtml(status, t) {
  return `<span class="pill pill-${esc(status)}">${esc(t(`status_${status}`))}</span>`;
}

// =========================================================================
// HOME VIEW
// =========================================================================

export function renderHomeView(ctx) {
  const { state, t, main } = ctx;
  const { settings, services, lang } = state;
  const popular = services.filter((s) => s.is_popular).slice(0, 3);
  const previewServices = popular.length > 0 ? popular : services.slice(0, 3);
  const pct = settings.deposit_percent || 50;

  main.classList.remove('has-sticky-bar');
  main.innerHTML = `
    <div class="view-enter">
      <section class="hero-card">
        <img src="/images/hero-studio.jpg" alt="${esc(settings.studio_name)}" />
        <div class="hero-scrim">
          <div class="hero-location">${esc(loc(settings, 'city', lang))} · ${esc(loc(settings, 'address', lang))}</div>
          <h1 class="hero-title">${esc(t('hero_headline')).replace(/\n/g, '<br/>')}</h1>
          <div class="hero-actions">
            <button type="button" class="btn hero-cta" id="heroBookBtn">${esc(t('hero_cta'))}</button>
            <div class="hero-note">${esc(t('hero_prepay_note')).replace(/\n/g, '<br/>')}</div>
          </div>
        </div>
      </section>

      <section class="master-card">
        <img class="master-photo" src="/images/barber-portrait.jpg" alt="${esc(loc(settings, 'master_name', lang))}" />
        <div class="master-info">
          <div class="master-role">${esc(loc(settings, 'master_role', lang))}</div>
          <h2 class="master-name">${esc(loc(settings, 'master_name', lang))}</h2>
          <div class="master-stats">
            <span>★ ${esc(settings.rating)} (${esc(settings.review_count)} ${esc(t('reviews_word'))})</span>
            <span>· ${esc(settings.master_experience_years)} ${esc(t('exp_years'))}</span>
          </div>
          <p class="master-bio">${esc(loc(settings, 'master_bio', lang))}</p>
        </div>
      </section>

      <div class="section-header">
        <h2 class="section-title">${esc(t('popular_services'))}</h2>
        <button type="button" class="section-link" id="homeAllServicesBtn">${esc(t('all_services'))}</button>
      </div>
      <div class="service-preview-list">
        ${previewServices
          .map(
            (s) => `
          <button type="button" class="service-preview-row" data-pick-service="${s.id}">
            <div>
              <div class="srv-name">${esc(loc(s, 'name', lang))}${s.is_popular ? `<span class="badge-popular">${esc(t('popular_badge'))}</span>` : ''}</div>
              <div class="srv-meta">${esc(s.duration_minutes)} ${esc(t('min_short'))} · ${esc(loc(s, 'description', lang))}</div>
            </div>
            <div class="srv-price-col">
              <div class="srv-price">${fmtTenge(s.price)}</div>
              <div class="srv-deposit">${pct}%: ${fmtTenge(calcDeposit(s.price, pct))}</div>
            </div>
          </button>`
          )
          .join('')}
      </div>

      <div class="section-header">
        <h2 class="section-title">${esc(t('how_it_works'))}</h2>
      </div>
      <div class="steps-strip">
        <div class="step-box">
          <div class="step-num">01</div>
          <div class="step-label">${esc(t('step_1'))}</div>
        </div>
        <div class="step-box">
          <div class="step-num">02</div>
          <div class="step-label">${esc(t('step_2'))}</div>
        </div>
        <div class="step-box">
          <div class="step-num">03</div>
          <div class="step-label">${esc(t('step_3'))}</div>
        </div>
      </div>

      <div class="section-header">
        <h2 class="section-title">${esc(t('studio_gallery'))}</h2>
      </div>
      <div class="gallery-grid">
        <div class="gallery-item"><img src="/images/haircut-detail.jpg" alt="Haircut detail" loading="lazy" /></div>
        <div class="gallery-item"><img src="/images/beard-ritual.jpg" alt="Grooming tools" loading="lazy" /></div>
      </div>
    </div>
  `;

  main.querySelector('#heroBookBtn')?.addEventListener('click', () => {
    ctx.startBooking();
  });
  main.querySelector('#homeAllServicesBtn')?.addEventListener('click', () => {
    ctx.startBooking();
  });
  main.querySelectorAll('[data-pick-service]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.pickService);
      ctx.startBooking([id]);
    });
  });
}

// =========================================================================
// BOOKING WIZARD (4 Steps)
// =========================================================================

export function renderBookView(ctx) {
  const { bookingDraft } = ctx.state;
  const step = bookingDraft.step || 1;
  ctx.clearStickyBar();

  if (step === 1) return renderBookStepServices(ctx);
  if (step === 2) return renderBookStepDateTime(ctx);
  if (step === 3) return renderBookStepDetails(ctx);
  if (step === 4) return renderBookStepPayment(ctx);
}

function wizardHeaderHtml(step, t) {
  return `
    <div class="wizard-head">
      <button type="button" class="back-btn" id="wizBackBtn">
        <span>←</span> <span>${esc(t('back'))}</span>
      </button>
      <div class="wizard-step-label">${step} / 4</div>
    </div>
    <div class="progress-track"><div class="progress-fill" style="width:${step * 25}%"></div></div>
  `;
}

function getSelectedTotals(state) {
  const ids = new Set(state.bookingDraft.serviceIds);
  const picked = state.services.filter((s) => ids.has(s.id));
  const totalPrice = picked.reduce((a, s) => a + Number(s.price), 0);
  const totalDuration = picked.reduce((a, s) => a + Number(s.duration_minutes), 0);
  const pct = state.settings.deposit_percent || 50;
  const deposit = calcDeposit(totalPrice, pct);
  return { picked, totalPrice, totalDuration, pct, deposit, remaining: totalPrice - deposit };
}

function renderBookStepServices(ctx) {
  const { state, t, main } = ctx;
  const { lang, services, bookingDraft } = state;
  const activeCat = bookingDraft.category || 'all';
  const cats = [
    ['all', t('cat_all')],
    ['combo', t('cat_combo')],
    ['hair', t('cat_hair')],
    ['beard', t('cat_beard')],
    ['care', t('cat_care')],
  ];
  const filtered = activeCat === 'all' ? services : services.filter((s) => s.category === activeCat);
  const selSet = new Set(bookingDraft.serviceIds);
  const totals = getSelectedTotals(state);

  main.classList.toggle('has-sticky-bar', totals.picked.length > 0);
  main.innerHTML = `
    <div class="view-enter">
      ${wizardHeaderHtml(1, t)}
      <h1 class="page-title">${esc(t('book_step_1_title'))}</h1>
      <p class="page-sub">${esc(t('book_step_1_sub'))}</p>

      <div class="chip-row">
        ${cats
          .map(
            ([id, label]) =>
              `<button type="button" class="chip ${activeCat === id ? 'active' : ''}" data-cat="${id}">${esc(label)}</button>`
          )
          .join('')}
      </div>

      <div class="srv-select-list">
        ${filtered
          .map((s) => {
            const isSel = selSet.has(s.id);
            return `
              <button type="button" class="srv-select-card ${isSel ? 'selected' : ''}" data-toggle-srv="${s.id}">
                <span class="srv-check">${isSel ? '✓' : ''}</span>
                <div class="srv-body">
                  <div class="srv-title-row">
                    <span class="srv-name">${esc(loc(s, 'name', lang))}</span>
                    <span class="srv-price">${fmtTenge(s.price)}</span>
                  </div>
                  <p class="srv-desc">${esc(loc(s, 'description', lang))}</p>
                  <div class="srv-tags">
                    <span>${s.duration_minutes} ${esc(t('min_short'))}</span>
                    <span class="srv-tag-prepay">${totals.pct}% ${esc(t('prepay_short'))}: ${fmtTenge(calcDeposit(s.price, totals.pct))}</span>
                  </div>
                </div>
              </button>`;
          })
          .join('')}
      </div>
    </div>
  `;

  if (totals.picked.length > 0) {
    ctx.setStickyBar(`
      <div class="sticky-summary">
        <div class="sticky-total">${fmtTenge(totals.totalPrice)} · ${totals.totalDuration} ${esc(t('min_short'))}</div>
        <div class="sticky-sub">${totals.pct}% ${esc(t('prepay_short'))}: ${fmtTenge(totals.deposit)}</div>
      </div>
      <button type="button" class="btn btn-primary btn-sm" id="wizNextToDate">${esc(t('next'))} →</button>
    `);
    document.querySelector('#wizNextToDate')?.addEventListener('click', () => {
      bookingDraft.step = 2;
      bookingDraft.date = '';
      bookingDraft.startTime = '';
      ctx.render();
      ctx.loadBookingCalendar();
    });
  }

  main.querySelector('#wizBackBtn')?.addEventListener('click', () => ctx.goTab('home'));
  main.querySelectorAll('[data-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      bookingDraft.category = btn.dataset.cat;
      ctx.render();
    });
  });
  main.querySelectorAll('[data-toggle-srv]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.toggleSrv);
      const list = new Set(bookingDraft.serviceIds);
      if (list.has(id)) list.delete(id);
      else list.add(id);
      bookingDraft.serviceIds = [...list];
      ctx.haptic('light');
      ctx.render();
    });
  });
}

function renderBookStepDateTime(ctx) {
  const { state, t, main } = ctx;
  const { lang, bookingDraft } = state;
  const totals = getSelectedTotals(state);
  const dict = I18N[lang] || I18N.kk;

  const calDays = bookingDraft.calendarDays || [];
  const dayData = bookingDraft.daySlots;

  const groups = { morning: [], afternoon: [], evening: [] };
  if (dayData?.isOpen && Array.isArray(dayData.slots)) {
    for (const sl of dayData.slots) {
      const h = Number(sl.time.split(':')[0]);
      if (h < 12) groups.morning.push(sl);
      else if (h < 17) groups.afternoon.push(sl);
      else groups.evening.push(sl);
    }
  }

  const renderGroup = (title, items) => {
    if (!items.length) return '';
    return `
      <div class="slot-group">
        <div class="slot-group-title">${esc(title)}</div>
        <div class="slot-grid">
          ${items
            .map(
              (sl) => `
            <button
              type="button"
              class="slot-btn ${bookingDraft.startTime === sl.time ? 'selected' : ''}"
              data-slot="${sl.time}"
              ${sl.available ? '' : 'disabled'}
              title="${esc(sl.reason || '')}"
            >${esc(sl.time)}</button>`
            )
            .join('')}
        </div>
      </div>
    `;
  };

  main.classList.toggle('has-sticky-bar', Boolean(bookingDraft.startTime));
  main.innerHTML = `
    <div class="view-enter">
      ${wizardHeaderHtml(2, t)}
      <h1 class="page-title">${esc(t('book_step_2_title'))}</h1>
      <p class="page-sub">${esc(t('book_step_2_sub'))} (${totals.totalDuration} ${esc(t('min_short'))})</p>

      <div class="date-strip" id="dateStrip">
        ${
          calDays.length === 0
            ? `<div class="muted-note">...</div>`
            : calDays
                .map((d) => {
                  const [y, m, dd] = d.date.split('-').map(Number);
                  const dt = new Date(Date.UTC(y, m - 1, dd));
                  const wd = dict.weekdays_short[dt.getUTCDay()];
                  const isActive = bookingDraft.date === d.date;
                  const disabled = !d.isOpen || d.availableCount === 0;
                  return `
                    <button type="button" class="date-pill ${isActive ? 'active' : ''} ${disabled ? 'disabled' : ''}" data-date="${d.date}">
                      <span class="date-wd">${esc(wd)}</span>
                      <span class="date-day">${dd}</span>
                      <span class="date-count">${d.isOpen ? `${d.availableCount}` : '—'}</span>
                    </button>`;
                })
                .join('')
        }
      </div>

      <div class="slot-legend">
        <span class="legend-item"><span class="legend-dot"></span>${esc(t('slot_free'))}</span>
        <span class="legend-item"><span class="legend-dot sel"></span>${esc(t('slot_selected'))}</span>
        <span class="legend-item"><span class="legend-dot busy"></span>${esc(t('slot_busy'))}</span>
      </div>

      ${
        !dayData
          ? `<div class="empty-state"><p>...</p></div>`
          : !dayData.isOpen
            ? `<div class="empty-state"><strong>${esc(t('closed_day_title'))}</strong><p>${esc(dayData.note || t('closed_day_sub'))}</p></div>`
            : dayData.availableCount === 0
              ? `<div class="empty-state"><strong>${esc(t('no_slots_title'))}</strong><p>${esc(t('no_slots_sub'))}</p></div>`
              : `
                <div class="hours-banner">
                  <span>${esc(t('work_hours_label'))}: <strong>${esc(dayData.openTime)} – ${esc(dayData.closeTime)}</strong></span>
                  ${dayData.lunchStart ? `<span>${esc(t('lunch_label'))}: ${esc(dayData.lunchStart)}–${esc(dayData.lunchEnd)}</span>` : ''}
                </div>
                ${renderGroup(t('slot_morning'), groups.morning)}
                ${renderGroup(t('slot_afternoon'), groups.afternoon)}
                ${renderGroup(t('slot_evening'), groups.evening)}
              `
      }
    </div>
  `;

  if (bookingDraft.startTime) {
    const selectedObj = dayData?.slots?.find((s) => s.time === bookingDraft.startTime);
    const endLabel = selectedObj?.endTime ? `–${selectedObj.endTime}` : '';
    ctx.setStickyBar(`
      <div class="sticky-summary">
        <div class="sticky-total">${esc(fmtDateNice(bookingDraft.date, lang))} · ${esc(bookingDraft.startTime)}${esc(endLabel)}</div>
        <div class="sticky-sub">${totals.pct}% ${esc(t('prepay_short'))}: ${fmtTenge(totals.deposit)}</div>
      </div>
      <button type="button" class="btn btn-primary btn-sm" id="wizNextToDetails">${esc(t('next'))} →</button>
    `);
    document.querySelector('#wizNextToDetails')?.addEventListener('click', () => {
      bookingDraft.step = 3;
      ctx.render();
    });
  }

  main.querySelector('#wizBackBtn')?.addEventListener('click', () => {
    bookingDraft.step = 1;
    ctx.render();
  });
  main.querySelectorAll('[data-date]').forEach((btn) => {
    btn.addEventListener('click', () => {
      bookingDraft.date = btn.dataset.date;
      bookingDraft.startTime = '';
      ctx.haptic('light');
      ctx.loadSlotsForSelectedDate();
    });
  });
  main.querySelectorAll('[data-slot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      bookingDraft.startTime = btn.dataset.slot;
      ctx.haptic('light');
      ctx.render();
    });
  });
}

function renderBookStepDetails(ctx) {
  const { state, t, main } = ctx;
  const { lang, settings, bookingDraft, user } = state;
  const totals = getSelectedTotals(state);
  const selectedSlot = bookingDraft.daySlots?.slots?.find((s) => s.time === bookingDraft.startTime);
  const defaultName =
    bookingDraft.clientName || [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim();

  main.classList.remove('has-sticky-bar');
  main.innerHTML = `
    <div class="view-enter">
      ${wizardHeaderHtml(3, t)}
      <h1 class="page-title">${esc(t('book_step_3_title'))}</h1>
      <p class="page-sub">${esc(t('book_step_3_sub'))}</p>

      <div class="card" style="margin-bottom:16px">
        <div class="breakdown-row">
          <span>${esc(fmtDateNice(bookingDraft.date, lang))}</span>
          <strong>${esc(bookingDraft.startTime)}${selectedSlot ? ` – ${esc(selectedSlot.endTime)}` : ''}</strong>
        </div>
        <div class="breakdown-row">
          <span>${esc(t('duration_label'))}</span>
          <strong>${totals.totalDuration} ${esc(t('min_short'))}</strong>
        </div>
        <div class="breakdown-row">
          <span style="max-width:65%">${esc(serviceSummary(totals.picked, lang))}</span>
          <strong>${fmtTenge(totals.totalPrice)}</strong>
        </div>
        <div class="breakdown-row highlight">
          <span>${esc(t('deposit_label'))} (${totals.pct}%)</span>
          <strong>${fmtTenge(totals.deposit)}</strong>
        </div>
        <div class="breakdown-row" style="border-top:none;padding-bottom:2px">
          <span>${esc(t('remaining_label'))}</span>
          <strong>${fmtTenge(totals.remaining)}</strong>
        </div>
      </div>

      <form id="bookingDetailsForm">
        <div class="field">
          <label for="bfName">${esc(t('field_name'))}</label>
          <input class="input" id="bfName" type="text" required value="${esc(defaultName)}" placeholder="${esc(t('field_name_ph'))}" />
        </div>
        <div class="field">
          <label for="bfPhone">${esc(t('field_phone'))}</label>
          <input class="input" id="bfPhone" type="tel" required value="${esc(bookingDraft.clientPhone || '')}" placeholder="${esc(t('field_phone_ph'))}" />
        </div>
        <div class="field">
          <label for="bfComment">${esc(t('field_comment'))}</label>
          <textarea class="textarea" id="bfComment" placeholder="${esc(t('field_comment_ph'))}">${esc(bookingDraft.clientComment || '')}</textarea>
        </div>

        <div class="policy-note">${esc(loc(settings, 'policy', lang))}</div>

        <button type="submit" class="btn btn-primary btn-block" id="createBookingSubmit">
          ${esc(t('create_booking_btn'))} · ${fmtTenge(totals.deposit)}
        </button>
      </form>
    </div>
  `;

  main.querySelector('#wizBackBtn')?.addEventListener('click', () => {
    bookingDraft.step = 2;
    ctx.render();
  });

  main.querySelector('#bookingDetailsForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = main.querySelector('#bfName').value.trim();
    const phone = main.querySelector('#bfPhone').value.trim();
    const comment = main.querySelector('#bfComment').value.trim();
    bookingDraft.clientName = name;
    bookingDraft.clientPhone = phone;
    bookingDraft.clientComment = comment;

    if (name.length < 2 || phone.replace(/\D/g, '').length < 10) {
      return ctx.toast(t('err_name_phone'), 'err');
    }

    const submitBtn = main.querySelector('#createBookingSubmit');
    submitBtn.disabled = true;
    try {
      const { booking } = await ctx.api.createBooking({
        serviceIds: bookingDraft.serviceIds,
        date: bookingDraft.date,
        startTime: bookingDraft.startTime,
        clientName: name,
        clientPhone: phone,
        clientComment: comment,
        lang,
      });
      bookingDraft.activeBooking = booking;
      bookingDraft.receiptSent = false;
      bookingDraft.receiptFile = null;
      bookingDraft.receiptPreviewUrl = '';
      bookingDraft.step = 4;
      ctx.haptic('success');
      ctx.render();
    } catch (err) {
      submitBtn.disabled = false;
      if (err.message === 'slot_unavailable') {
        ctx.toast(t('err_slot_taken'), 'err');
        bookingDraft.step = 2;
        bookingDraft.startTime = '';
        ctx.loadSlotsForSelectedDate();
      } else {
        ctx.toast(t('err_generic'), 'err');
      }
    }
  });
}

function renderBookStepPayment(ctx) {
  const { state, t, main } = ctx;
  const { lang, settings, bookingDraft } = state;
  const b = bookingDraft.activeBooking;

  if (!b) {
    bookingDraft.step = 1;
    return renderBookStepServices(ctx);
  }

  main.classList.remove('has-sticky-bar');

  if (bookingDraft.receiptSent) {
    main.innerHTML = `
      <div class="view-enter">
        <div class="success-box">
          <div class="success-icon">✓</div>
          <h1 class="page-title">${esc(t('receipt_sent_title'))}</h1>
          <p class="page-sub" style="margin-bottom:16px">${esc(t('receipt_sent_sub'))}</p>
          <div class="card-subtle" style="text-align:left;margin-bottom:18px">
            <div class="breakdown-row"><span>ID</span><strong class="mono-code">${esc(b.code)}</strong></div>
            <div class="breakdown-row"><span>${esc(fmtDateNice(b.booking_date, lang))}</span><strong>${esc(b.start_time)}–${esc(b.end_time)}</strong></div>
            <div class="breakdown-row"><span>${esc(t('deposit_label'))} (${b.deposit_percent}%)</span><strong>${fmtTenge(b.deposit_amount)}</strong></div>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px">
            <button type="button" class="btn btn-primary btn-block" id="goMyBookingsBtn">${esc(t('go_bookings'))}</button>
            <button type="button" class="btn btn-ghost btn-block" id="startNewBookingBtn">${esc(t('new_booking'))}</button>
          </div>
        </div>
      </div>
    `;
    main.querySelector('#goMyBookingsBtn')?.addEventListener('click', () => ctx.goTab('bookings'));
    main.querySelector('#startNewBookingBtn')?.addEventListener('click', () => ctx.startBooking());
    return;
  }

  const showTimer = b.status === 'awaiting_payment' && b.hold_expires_at;
  const qrNote = settings.has_custom_qr ? t('qr_real_note') : t('qr_demo_note');

  main.innerHTML = `
    <div class="view-enter">
      ${wizardHeaderHtml(4, t)}
      <h1 class="page-title">${esc(t('book_step_4_title'))}</h1>
      <p class="page-sub">${esc(t('book_step_4_sub'))}</p>

      ${
        showTimer
          ? `<div class="timer-bar" id="holdTimerBar" data-expires="${esc(b.hold_expires_at)}">
               <span>${esc(t('hold_timer_label'))}</span>
               <span class="timer-clock" id="holdTimerClock">--:--</span>
             </div>`
          : ''
      }

      <div class="kaspi-card">
        <div class="kaspi-head">
          <span class="kaspi-badge">● ${esc(t('kaspi_transfer'))}</span>
          <span class="mono-code">${esc(b.code)}</span>
        </div>

        <div class="kaspi-qr-wrap">
          <img class="kaspi-qr-img" src="/api/kaspi-qr?v=${Date.now()}" alt="Kaspi QR" />
          <div class="kaspi-qr-caption">${esc(qrNote)}</div>
        </div>

        <div class="copy-row">
          <div class="copy-meta">
            <div class="copy-label">${esc(t('copy_amount'))} (${b.deposit_percent}%)</div>
            <div class="copy-value" style="color:var(--kaspi)">${fmtTenge(b.deposit_amount)}</div>
          </div>
          <button type="button" class="copy-btn" data-copy="${b.deposit_amount}">${esc(t('copy_btn'))}</button>
        </div>

        <div class="copy-row">
          <div class="copy-meta">
            <div class="copy-label">${esc(t('copy_phone'))} · ${esc(settings.kaspi_recipient)}</div>
            <div class="copy-value">${esc(settings.kaspi_phone)}</div>
          </div>
          <button type="button" class="copy-btn" data-copy="${esc(settings.kaspi_phone)}">${esc(t('copy_btn'))}</button>
        </div>

        <div class="copy-row">
          <div class="copy-meta">
            <div class="copy-label">${esc(t('copy_comment'))}</div>
            <div class="copy-value">${esc(b.code)}</div>
          </div>
          <button type="button" class="copy-btn" data-copy="${esc(b.code)}">${esc(t('copy_btn'))}</button>
        </div>

        ${
          settings.kaspi_pay_link
            ? `<a class="btn btn-kaspi btn-block btn-sm" style="margin-top:8px;text-decoration:none" href="${esc(settings.kaspi_pay_link)}" target="_blank" rel="noopener">${esc(t('open_kaspi'))} ↗</a>`
            : ''
        }
      </div>

      <label class="upload-zone" id="receiptDropzone">
        <input type="file" id="receiptFileInput" accept="image/jpeg,image/png,image/webp,application/pdf" />
        ${
          bookingDraft.receiptPreviewUrl
            ? `<img class="upload-preview" src="${bookingDraft.receiptPreviewUrl}" alt="Receipt preview" />
               <div class="upload-title">${esc(bookingDraft.receiptFile?.name || '')}</div>
               <div class="upload-sub">${esc(t('upload_replace'))}</div>`
            : bookingDraft.receiptFile
              ? `<div class="upload-title">📄 ${esc(bookingDraft.receiptFile.name)}</div>
                 <div class="upload-sub">${esc(t('upload_replace'))}</div>`
              : `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="color:var(--accent)"><path d="M12 16V4m0 0-4 4m4-4 4 4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>
                 <div class="upload-title">${esc(t('upload_title'))}</div>
                 <div class="upload-sub">${esc(t('upload_sub'))}</div>`
        }
      </label>

      <button type="button" class="btn btn-primary btn-block" id="uploadReceiptBtn" ${bookingDraft.receiptFile ? '' : 'disabled'}>
        ${esc(t('send_receipt_btn'))}
      </button>
      <div class="muted-note" style="text-align:center;margin-top:10px">
        ${esc(fmtDateNice(b.booking_date, lang))} · ${esc(b.start_time)}–${esc(b.end_time)} · ${esc(t('remaining_label'))}: ${fmtTenge(b.remaining_amount)}
      </div>
    </div>
  `;

  main.querySelector('#wizBackBtn')?.addEventListener('click', () => ctx.goTab('bookings'));

  main.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copy);
        ctx.toast(t('copied'), 'ok');
      } catch {
        ctx.toast(btn.dataset.copy);
      }
    });
  });

  main.querySelector('#receiptFileInput')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    bookingDraft.receiptFile = file;
    if (file.type.startsWith('image/')) {
      bookingDraft.receiptPreviewUrl = URL.createObjectURL(file);
    } else {
      bookingDraft.receiptPreviewUrl = '';
    }
    ctx.render();
  });

  main.querySelector('#uploadReceiptBtn')?.addEventListener('click', async () => {
    if (!bookingDraft.receiptFile) return ctx.toast(t('err_receipt_req'), 'err');
    const btn = main.querySelector('#uploadReceiptBtn');
    btn.disabled = true;
    try {
      const { booking } = await ctx.api.uploadReceipt(b.id, bookingDraft.receiptFile);
      bookingDraft.activeBooking = booking;
      bookingDraft.receiptSent = true;
      ctx.haptic('success');
      ctx.render();
    } catch (err) {
      btn.disabled = false;
      ctx.toast(err.message === 'slot_taken_pick_new' ? t('err_slot_taken') : t('err_generic'), 'err');
    }
  });

  ctx.startHoldTimer();
}

// =========================================================================
// MY BOOKINGS VIEW
// =========================================================================

export function renderBookingsView(ctx) {
  const { state, t, main } = ctx;
  const { lang, settings, myBookings, bookingsFilter } = state;
  const activeStatuses = new Set(['awaiting_payment', 'pending_review', 'confirmed']);
  const filtered = (myBookings || []).filter((b) =>
    bookingsFilter === 'active' ? activeStatuses.has(b.status) : !activeStatuses.has(b.status)
  );

  main.classList.remove('has-sticky-bar');
  main.innerHTML = `
    <div class="view-enter">
      <h1 class="page-title">${esc(t('my_bookings_title'))}</h1>
      <div class="segmented" style="margin:12px 0 16px">
        <button type="button" class="seg-btn ${bookingsFilter === 'active' ? 'active' : ''}" data-bk-filter="active">${esc(t('filter_active'))}</button>
        <button type="button" class="seg-btn ${bookingsFilter === 'history' ? 'active' : ''}" data-bk-filter="history">${esc(t('filter_history'))}</button>
      </div>

      ${
        filtered.length === 0
          ? `<div class="empty-state">
               <strong>${esc(t('empty_bookings_title'))}</strong>
               <p>${esc(t('empty_bookings_sub'))}</p>
               <button type="button" class="btn btn-primary btn-sm" style="margin-top:14px" id="emptyBookNowBtn">${esc(t('hero_cta'))}</button>
             </div>`
          : filtered
              .map(
                (b) => `
            <article class="booking-card">
              <div class="bk-top">
                <span class="mono-code">${esc(b.code)}</span>
                ${statusPillHtml(b.status, t)}
              </div>
              <div class="bk-when">${esc(fmtDateNice(b.booking_date, lang))} · ${esc(b.start_time)}–${esc(b.end_time)}</div>
              <div class="bk-services">${esc(serviceSummary(b.services, lang))}</div>
              <div class="bk-money">
                <span>${esc(t('paid_deposit'))} (${b.deposit_percent}%): <strong>${fmtTenge(b.deposit_amount)}</strong></span>
                <span>${esc(t('remaining_at_studio'))}: <strong>${fmtTenge(b.remaining_amount)}</strong></span>
              </div>
              ${
                b.admin_note && b.status === 'rejected'
                  ? `<div class="bk-note rejected">${esc(b.admin_note)}</div>`
                  : b.admin_note && b.status === 'confirmed'
                    ? `<div class="bk-note" style="background:var(--ok-bg);color:var(--ok)">${esc(b.admin_note)}</div>`
                    : ''
              }
              <div class="bk-actions">
                ${
                  b.status === 'awaiting_payment'
                    ? `<button type="button" class="btn btn-kaspi btn-sm" data-pay-bk="${b.id}">${esc(t('complete_payment'))}</button>`
                    : ''
                }
                ${
                  b.status === 'rejected'
                    ? `<button type="button" class="btn btn-primary btn-sm" data-pay-bk="${b.id}">${esc(t('reupload_receipt'))}</button>
                       <button type="button" class="btn btn-outline btn-sm" data-rebook="1">${esc(t('book_another'))}</button>`
                    : ''
                }
                ${
                  b.has_receipt && b.status !== 'awaiting_payment'
                    ? `<button type="button" class="btn btn-ghost btn-sm" data-view-rcpt="${b.id}">${esc(t('view_receipt'))}</button>`
                    : ''
                }
                ${
                  b.status === 'confirmed' && settings.map_url
                    ? `<a class="btn btn-outline btn-sm" style="text-decoration:none" href="${esc(settings.map_url)}" target="_blank" rel="noopener">${esc(t('open_map'))}</a>`
                    : ''
                }
                ${
                  activeStatuses.has(b.status)
                    ? `<button type="button" class="btn btn-danger-soft btn-sm" data-cancel-bk="${b.id}">${esc(t('cancel_btn'))}</button>`
                    : ''
                }
              </div>
            </article>`
              )
              .join('')
      }
    </div>
  `;

  main.querySelector('#emptyBookNowBtn')?.addEventListener('click', () => ctx.startBooking());
  main.querySelectorAll('[data-bk-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.bookingsFilter = btn.dataset.bkFilter;
      ctx.render();
    });
  });
  main.querySelectorAll('[data-pay-bk]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const bk = myBookings.find((x) => x.id === Number(btn.dataset.payBk));
      if (!bk) return;
      state.bookingDraft.activeBooking = bk;
      state.bookingDraft.receiptSent = false;
      state.bookingDraft.receiptFile = null;
      state.bookingDraft.receiptPreviewUrl = '';
      state.bookingDraft.step = 4;
      state.activeTab = 'book';
      ctx.render();
    });
  });
  main.querySelectorAll('[data-rebook]').forEach((btn) => {
    btn.addEventListener('click', () => ctx.startBooking());
  });
  main.querySelectorAll('[data-view-rcpt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.viewRcpt);
      ctx.openReceiptSheet(id);
    });
  });
  main.querySelectorAll('[data-cancel-bk]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm(t('confirm_cancel'))) return;
      const id = Number(btn.dataset.cancelBk);
      try {
        await ctx.api.cancelBooking(id);
        ctx.toast(t('cancel_success'), 'ok');
        await ctx.loadMyBookings();
      } catch (err) {
        ctx.toast(err.message === 'cancel_cutoff_passed' ? t('err_cutoff') : t('err_generic'), 'err');
      }
    });
  });
}

// =========================================================================
// STUDIO INFO VIEW
// =========================================================================

export function renderStudioView(ctx) {
  const { state, t, main } = ctx;
  const { settings, lang } = state;
  const dict = I18N[lang] || I18N.kk;
  const orderedDays = [1, 2, 3, 4, 5, 6, 0];

  main.classList.remove('has-sticky-bar');
  main.innerHTML = `
    <div class="view-enter">
      <h1 class="page-title">${esc(t('studio_title'))}</h1>
      <p class="page-sub">${esc(settings.studio_name)} — ${esc(loc(settings, 'tagline', lang))}</p>

      <div class="info-list">
        <a class="info-row" href="${esc(settings.map_url || '#')}" target="_blank" rel="noopener">
          <div>
            <div class="info-row-label">${esc(t('studio_address'))}</div>
            <div class="info-row-val">${esc(loc(settings, 'city', lang))}, ${esc(loc(settings, 'address', lang))}</div>
          </div>
          <span>↗</span>
        </a>
        <a class="info-row" href="tel:${esc(settings.phone)}">
          <div>
            <div class="info-row-label">${esc(t('studio_phone'))}</div>
            <div class="info-row-val">${esc(settings.phone)}</div>
          </div>
          <span>📞</span>
        </a>
        ${
          settings.whatsapp
            ? `<a class="info-row" href="https://wa.me/${esc(settings.whatsapp.replace(/\D/g, ''))}" target="_blank" rel="noopener">
                 <div>
                   <div class="info-row-label">${esc(t('studio_whatsapp'))}</div>
                   <div class="info-row-val">${esc(settings.phone)}</div>
                 </div>
                 <span>↗</span>
               </a>`
            : ''
        }
        ${
          settings.instagram
            ? `<a class="info-row" href="https://instagram.com/${esc(settings.instagram.replace('@', ''))}" target="_blank" rel="noopener">
                 <div>
                   <div class="info-row-label">${esc(t('studio_instagram'))}</div>
                   <div class="info-row-val">${esc(settings.instagram)}</div>
                 </div>
                 <span>↗</span>
               </a>`
            : ''
        }
      </div>

      <div class="section-header"><h2 class="section-title">${esc(t('studio_hours'))}</h2></div>
      <div class="card">
        ${orderedDays
          .map((d) => {
            const s = settings.work_schedule?.[String(d)] || {};
            return `
              <div class="schedule-row">
                <span>${esc(dict.weekdays_full[d])}</span>
                <strong>${s.enabled ? `${esc(s.start)} – ${esc(s.end)}` : esc(t('day_off_word'))}</strong>
              </div>`;
          })
          .join('')}
      </div>

      <div class="section-header"><h2 class="section-title">${esc(t('studio_policy'))}</h2></div>
      <div class="card-subtle" style="font-size:13px;line-height:1.55;color:var(--ink-secondary)">
        ${esc(loc(settings, 'policy', lang))}
      </div>
    </div>
  `;
}
