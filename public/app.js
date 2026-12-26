import { ApiClient } from './api.js';
import { createT, esc } from './i18n.js';
import { renderHomeView, renderBookView, renderBookingsView, renderStudioView } from './views-client.js';
import { renderAdminView } from './views-admin.js';

const tg = window.Telegram?.WebApp || null;
const api = new ApiClient();

const savedLang = (() => {
  try {
    return localStorage.getItem('sheber_lang');
  } catch {
    return null;
  }
})();

const savedRole = (() => {
  try {
    return localStorage.getItem('sheber_demo_role') || 'client';
  } catch {
    return 'client';
  }
})();

const state = {
  lang: savedLang === 'ru' ? 'ru' : 'kk',
  demoMode: true,
  user: null,
  now: null,
  settings: null,
  services: [],
  activeTab: 'home',
  myBookings: [],
  bookingsFilter: 'active',
  bookingDraft: {
    step: 1,
    category: 'all',
    serviceIds: [],
    calendarDays: [],
    date: '',
    daySlots: null,
    startTime: '',
    clientName: '',
    clientPhone: '',
    clientComment: '',
    activeBooking: null,
    receiptFile: null,
    receiptPreviewUrl: '',
    receiptSent: false,
  },
  admin: {
    tab: 'overview',
    overview: null,
    bookings: [],
    bookingFilter: 'all',
    bookingQuery: '',
    blocks: [],
    services: [],
  },
};

const els = {
  main: document.getElementById('appMain'),
  shell: document.getElementById('appShell'),
  nav: document.getElementById('bottomNav'),
  navAdmin: document.getElementById('navAdmin'),
  adminNavBadge: document.getElementById('adminNavBadge'),
  demoBar: document.getElementById('demoBar'),
  railDemoGroup: document.getElementById('railDemoGroup'),
  headerStudioName: document.getElementById('headerStudioName'),
  headerLangBtn: document.getElementById('headerLangBtn'),
  sheetBackdrop: document.getElementById('sheetBackdrop'),
  sheetTitle: document.getElementById('sheetTitle'),
  sheetBody: document.getElementById('sheetBody'),
  sheetCloseBtn: document.getElementById('sheetCloseBtn'),
  toastContainer: document.getElementById('toastContainer'),
};

let holdTimerInterval = null;
let stickyBarEl = null;

function haptic(kind = 'light') {
  try {
    if (!tg?.HapticFeedback) return;
    if (kind === 'success') tg.HapticFeedback.notificationOccurred('success');
    else tg.HapticFeedback.impactOccurred('light');
  } catch {
    // ignore outside Telegram
  }
}

function toast(message, variant = '') {
  const el = document.createElement('div');
  el.className = `toast ${variant}`;
  el.textContent = message;
  els.toastContainer.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(-8px)';
    el.style.transition = 'all 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, 2400);
}

function clearStickyBar() {
  if (stickyBarEl) {
    stickyBarEl.remove();
    stickyBarEl = null;
  }
}

function setStickyBar(html) {
  clearStickyBar();
  const bar = document.createElement('div');
  bar.className = 'sticky-cta';
  bar.innerHTML = html;
  els.shell.appendChild(bar);
  stickyBarEl = bar;
}

function stopHoldTimer() {
  if (holdTimerInterval) {
    clearInterval(holdTimerInterval);
    holdTimerInterval = null;
  }
}

function startHoldTimer() {
  stopHoldTimer();
  const bar = document.getElementById('holdTimerBar');
  const clock = document.getElementById('holdTimerClock');
  if (!bar || !clock) return;
  const expiresMs = new Date(bar.dataset.expires).getTime();

  const tick = () => {
    const diff = expiresMs - Date.now();
    if (diff <= 0) {
      clock.textContent = '00:00';
      stopHoldTimer();
      toast(t('hold_expired'), 'err');
      return;
    }
    const min = Math.floor(diff / 60000);
    const sec = Math.floor((diff % 60000) / 1000);
    clock.textContent = `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  };
  tick();
  holdTimerInterval = setInterval(tick, 1000);
}

function openSheet(title, html, onReady) {
  els.sheetTitle.textContent = title;
  els.sheetBody.innerHTML = html;
  els.sheetBackdrop.classList.remove('hidden');
  if (typeof onReady === 'function') onReady(els.sheetBody);
}

function closeSheet() {
  els.sheetBackdrop.classList.add('hidden');
  els.sheetBody.innerHTML = '';
}

function openReceiptSheet(bookingId) {
  const url = api.receiptUrl(bookingId, Date.now());
  openSheet(
    t('view_receipt'),
    `<img class="receipt-full-img" src="${url}" alt="Kaspi receipt" />
     <a class="btn btn-outline btn-block btn-sm" style="margin-top:12px;text-decoration:none" href="${url}" target="_blank" rel="noopener">↗ PDF / Original</a>`
  );
}

function t(key) {
  return createT(state.lang)(key);
}

function syncChrome() {
  document.documentElement.lang = state.lang;
  if (state.settings) {
    document.title = `${state.settings.studio_name} — ${t('app_title')}`;
    els.headerStudioName.textContent = state.settings.studio_name;
    const prepayEl = document.getElementById('railPrepayVal');
    if (prepayEl) prepayEl.textContent = `${state.settings.deposit_percent}% Kaspi`;
  }

  // Header & rail lang pills
  els.headerLangBtn.querySelectorAll('[data-lang-opt]').forEach((sp) => {
    sp.classList.toggle('active', sp.dataset.langOpt === state.lang);
  });
  document.querySelectorAll('#railLangSwitch .seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lang === state.lang);
  });

  // Rail copy
  const setText = (id, key) => {
    const el = document.getElementById(id);
    if (el) el.textContent = t(key);
  };
  setText('railSub', 'rail_sub');
  setText('railLangLabel', 'rail_lang');
  setText('railRoleLabel', 'rail_demo');
  setText('railHint', 'rail_hint');
  setText('railTzLabel', 'rail_tz');
  setText('railPrepayLabel', 'rail_prepay');
  setText('railRoleClient', 'role_client');
  setText('railRoleAdmin', 'role_admin');
  setText('mobileRoleClient', 'role_client');
  setText('mobileRoleAdmin', 'role_admin');

  // Demo role toggle visibility
  if (state.demoMode) {
    els.demoBar.classList.remove('hidden');
    els.railDemoGroup.classList.remove('hidden');
    document.querySelectorAll('[data-role]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.role === api.demoRole);
    });
  } else {
    els.demoBar.classList.add('hidden');
    els.railDemoGroup.classList.add('hidden');
  }

  // Bottom nav translations & active state
  els.nav.classList.remove('hidden');
  els.nav.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  els.navAdmin.classList.toggle('hidden', !state.user?.isAdmin);
  els.nav.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
  });

  // Pending receipt badge on Admin tab
  const pendingCount = state.admin.overview?.stats?.pending_count || 0;
  els.adminNavBadge.textContent = String(pendingCount);
  els.adminNavBadge.classList.toggle('hidden', !(state.user?.isAdmin && pendingCount > 0));
}

const ctx = {
  api,
  state,
  main: els.main,
  t,
  toast,
  haptic,
  render,
  syncChrome,
  setStickyBar,
  clearStickyBar,
  startHoldTimer,
  openSheet,
  closeSheet,
  openReceiptSheet,
  goTab,
  startBooking,
  loadBookingCalendar,
  loadSlotsForSelectedDate,
  loadMyBookings,
  loadAdminTab,
  loadAdminBookings,
  refreshAdminCurrent,
  refreshBootstrap,
};

function render() {
  stopHoldTimer();
  syncChrome();
  els.main.scrollTop = 0;
  if (state.activeTab === 'home') renderHomeView(ctx);
  else if (state.activeTab === 'book') renderBookView(ctx);
  else if (state.activeTab === 'bookings') renderBookingsView(ctx);
  else if (state.activeTab === 'studio') renderStudioView(ctx);
  else if (state.activeTab === 'admin' && state.user?.isAdmin) renderAdminView(ctx);
  else renderHomeView(ctx);
}

async function goTab(tab) {
  state.activeTab = tab;
  if (tab === 'bookings') {
    render();
    await loadMyBookings();
    return;
  }
  if (tab === 'admin' && state.user?.isAdmin) {
    render();
    await loadAdminTab();
    return;
  }
  render();
}

function startBooking(preselectIds = []) {
  state.bookingDraft = {
    ...state.bookingDraft,
    step: preselectIds.length > 0 ? 1 : 1,
    serviceIds: preselectIds.length > 0 ? [...preselectIds] : state.bookingDraft.serviceIds,
    category: 'all',
    date: '',
    startTime: '',
    activeBooking: null,
    receiptFile: null,
    receiptPreviewUrl: '',
    receiptSent: false,
  };
  state.activeTab = 'book';
  render();
}

function getSelectedDuration() {
  const ids = new Set(state.bookingDraft.serviceIds);
  const picked = state.services.filter((s) => ids.has(s.id));
  return Math.max(15, picked.reduce((a, s) => a + Number(s.duration_minutes), 0));
}

async function loadBookingCalendar() {
  const dur = getSelectedDuration();
  try {
    const { days } = await api.calendar(dur);
    state.bookingDraft.calendarDays = days;
    const firstOpen = days.find((d) => d.isOpen && d.availableCount > 0) || days[0];
    if (firstOpen) {
      state.bookingDraft.date = firstOpen.date;
      await loadSlotsForSelectedDate();
    } else {
      render();
    }
  } catch {
    toast(t('err_generic'), 'err');
  }
}

async function loadSlotsForSelectedDate() {
  const dur = getSelectedDuration();
  const date = state.bookingDraft.date;
  if (!date) return;
  try {
    const data = await api.availability(date, dur);
    state.bookingDraft.daySlots = data;
    render();
  } catch {
    toast(t('err_generic'), 'err');
  }
}

async function loadMyBookings() {
  try {
    const { bookings } = await api.myBookings();
    state.myBookings = bookings;
    if (state.activeTab === 'bookings') render();
  } catch {
    toast(t('err_generic'), 'err');
  }
}

async function loadAdminTab() {
  if (!state.user?.isAdmin) return;
  try {
    if (state.admin.tab === 'overview') {
      state.admin.overview = await api.adminOverview();
    } else if (state.admin.tab === 'bookings') {
      await loadAdminBookings();
      return;
    } else if (state.admin.tab === 'schedule') {
      const { blocks } = await api.adminBlocks();
      state.admin.blocks = blocks;
    } else if (state.admin.tab === 'services') {
      const { services } = await api.adminServices();
      state.admin.services = services;
    }
    if (state.activeTab === 'admin') render();
  } catch {
    toast(t('err_generic'), 'err');
  }
}

async function loadAdminBookings() {
  try {
    const { bookings } = await api.adminBookings({
      status: state.admin.bookingFilter,
      q: state.admin.bookingQuery,
    });
    state.admin.bookings = bookings;
    if (state.activeTab === 'admin') render();
  } catch {
    toast(t('err_generic'), 'err');
  }
}

async function refreshAdminCurrent() {
  state.admin.overview = await api.adminOverview();
  if (state.admin.tab === 'bookings') {
    await loadAdminBookings();
  } else {
    render();
  }
}

async function refreshBootstrap() {
  const data = await api.bootstrap();
  state.demoMode = data.demoMode;
  state.user = data.user;
  state.now = data.now;
  state.settings = data.settings;
  state.services = data.services;
  if (state.user?.isAdmin) {
    try {
      state.admin.overview = await api.adminOverview();
    } catch {
      // ignore
    }
  }
}

function setLanguage(lang) {
  state.lang = lang === 'ru' ? 'ru' : 'kk';
  try {
    localStorage.setItem('sheber_lang', state.lang);
  } catch {
    // ignore
  }
  haptic('light');
  render();
}

async function setDemoRole(role) {
  const nextRole = role === 'admin' ? 'admin' : 'client';
  api.setDemoRole(nextRole);
  try {
    localStorage.setItem('sheber_demo_role', nextRole);
  } catch {
    // ignore
  }
  await refreshBootstrap();
  if (nextRole === 'admin') {
    state.activeTab = 'admin';
    state.admin.tab = 'overview';
    await loadAdminTab();
  } else {
    state.activeTab = 'home';
    await loadMyBookings();
    render();
  }
}

function bindGlobalEvents() {
  document.getElementById('brandHomeBtn')?.addEventListener('click', () => goTab('home'));
  els.headerLangBtn.addEventListener('click', () => {
    setLanguage(state.lang === 'kk' ? 'ru' : 'kk');
  });
  document.querySelectorAll('#railLangSwitch .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => setLanguage(btn.dataset.lang));
  });
  document.querySelectorAll('[data-role]').forEach((btn) => {
    btn.addEventListener('click', () => setDemoRole(btn.dataset.role));
  });
  els.nav.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => goTab(btn.dataset.tab));
  });
  els.sheetCloseBtn.addEventListener('click', closeSheet);
  els.sheetBackdrop.addEventListener('click', (e) => {
    if (e.target === els.sheetBackdrop) closeSheet();
  });
}

async function init() {
  if (tg && tg.initData) {
    document.body.classList.add('is-telegram');
    api.setInitData(tg.initData);
    try {
      tg.ready();
      tg.expand();
      tg.setHeaderColor?.('#F6F2EC');
      tg.setBackgroundColor?.('#F6F2EC');
    } catch {
      // ignore older webviews
    }
    if (!savedLang && tg.initDataUnsafe?.user?.language_code === 'ru') {
      state.lang = 'ru';
    }
  } else {
    api.setDemoRole(savedRole);
  }

  bindGlobalEvents();

  try {
    await refreshBootstrap();
    // Respect ?tab=admin deep link from Telegram Bot buttons
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('tab') === 'admin' && state.user?.isAdmin) {
      state.activeTab = 'admin';
      await loadAdminTab();
      return;
    }
    if (state.demoMode && api.demoRole === 'admin' && state.user?.isAdmin) {
      state.activeTab = 'admin';
      await loadAdminTab();
      return;
    }
    render();
  } catch (err) {
    els.main.innerHTML = `
      <div class="empty-state" style="margin-top:40px">
        <strong>Қосылу қатесі / Ошибка подключения</strong>
        <p>${esc(err.message)}</p>
      </div>
    `;
  }
}

init();
