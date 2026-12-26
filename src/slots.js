import { config } from './config.js';

export const ACTIVE_BOOKING_STATUSES = ['awaiting_payment', 'pending_review', 'confirmed'];

/**
 * Returns YYYY-MM-DD and minutes-since-midnight for a Date in the configured timezone.
 */
export function getNowInTimezone(tz = config.timezone, now = new Date()) {
  const dtf = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(dtf.formatToParts(now).map((p) => [p.type, p.value]));
  const dateStr = `${parts.year}-${parts.month}-${parts.day}`;
  const hour = Number(parts.hour === '24' ? '0' : parts.hour);
  const minute = Number(parts.minute);
  return {
    dateStr,
    hour,
    minute,
    minutesOfDay: hour * 60 + minute,
    timeStr: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

export function isValidDateStr(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isValidTimeStr(timeStr) {
  if (typeof timeStr !== 'string' || !/^\d{2}:\d{2}$/.test(timeStr)) return false;
  const [h, m] = timeStr.split(':').map(Number);
  return h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

export function timeToMinutes(timeStr) {
  const [h, m] = String(timeStr).split(':').map(Number);
  return h * 60 + m;
}

export function minutesToTime(totalMinutes) {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function addDaysToDateStr(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Returns JS weekday (0=Sun..6=Sat) for a YYYY-MM-DD calendar date.
 */
export function getWeekday(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

export function getDaySchedule(settings, dateStr) {
  const weekday = String(getWeekday(dateStr));
  const schedule = settings.work_schedule || {};
  return schedule[weekday] || {
    enabled: false,
    start: '10:00',
    end: '21:00',
    lunchStart: '14:00',
    lunchEnd: '15:00',
  };
}

/**
 * Computes all candidate slots for a single date, with availability state and reason.
 */
export function computeSlotsForDate({
  dateStr,
  durationMinutes,
  settings,
  bookings,
  blockedSlots,
  now = new Date(),
}) {
  const daySched = getDaySchedule(settings, dateStr);
  const todayInfo = getNowInTimezone(config.timezone, now);
  const maxDays = Number(settings.booking_window_days || 14);
  const maxDate = addDaysToDateStr(todayInfo.dateStr, maxDays);

  if (!isValidDateStr(dateStr)) {
    return { date: dateStr, isOpen: false, reason: 'invalid_date', slots: [] };
  }
  if (dateStr < todayInfo.dateStr) {
    return { date: dateStr, isOpen: false, reason: 'past_date', slots: [] };
  }
  if (dateStr > maxDate) {
    return { date: dateStr, isOpen: false, reason: 'out_of_window', slots: [] };
  }
  if (!daySched.enabled) {
    return { date: dateStr, isOpen: false, reason: 'day_off', slots: [] };
  }

  const fullDayBlock = blockedSlots.find(
    (b) => b.block_date === dateStr && Number(b.is_full_day) === 1
  );
  if (fullDayBlock) {
    return {
      date: dateStr,
      isOpen: false,
      reason: 'closed_by_admin',
      note: fullDayBlock.reason || '',
      slots: [],
    };
  }

  const step = Math.max(10, Number(settings.slot_step_minutes || 30));
  const buffer = Math.max(0, Number(settings.buffer_minutes || 0));
  const minLeadMinutes = Math.max(0, Number(settings.min_lead_minutes ?? 30));
  const effectiveDuration = Math.max(15, Number(durationMinutes || 30));

  const openMin = timeToMinutes(daySched.start);
  const closeMin = timeToMinutes(daySched.end);
  const hasLunch =
    daySched.lunchStart &&
    daySched.lunchEnd &&
    isValidTimeStr(daySched.lunchStart) &&
    isValidTimeStr(daySched.lunchEnd) &&
    timeToMinutes(daySched.lunchEnd) > timeToMinutes(daySched.lunchStart);
  const lunchStart = hasLunch ? timeToMinutes(daySched.lunchStart) : -1;
  const lunchEnd = hasLunch ? timeToMinutes(daySched.lunchEnd) : -1;

  const activeBookings = bookings.filter(
    (b) => b.booking_date === dateStr && ACTIVE_BOOKING_STATUSES.includes(b.status)
  );
  const partialBlocks = blockedSlots.filter(
    (b) => b.block_date === dateStr && Number(b.is_full_day) === 0
  );

  const slots = [];
  for (let start = openMin; start + effectiveDuration <= closeMin; start += step) {
    const end = start + effectiveDuration;
    const endWithBuffer = end + buffer;
    let available = true;
    let reason = null;

    if (dateStr === todayInfo.dateStr && start < todayInfo.minutesOfDay + minLeadMinutes) {
      available = false;
      reason = 'past';
    } else if (hasLunch && overlaps(start, end, lunchStart, lunchEnd)) {
      available = false;
      reason = 'lunch';
    } else if (
      partialBlocks.some((b) =>
        overlaps(start, end, timeToMinutes(b.start_time), timeToMinutes(b.end_time))
      )
    ) {
      available = false;
      reason = 'blocked';
    } else if (
      activeBookings.some((b) =>
        overlaps(start, endWithBuffer, timeToMinutes(b.start_time), timeToMinutes(b.end_time) + buffer)
      )
    ) {
      available = false;
      reason = 'booked';
    }

    slots.push({
      time: minutesToTime(start),
      endTime: minutesToTime(end),
      available,
      reason,
    });
  }

  return {
    date: dateStr,
    isOpen: true,
    openTime: daySched.start,
    closeTime: daySched.end,
    lunchStart: hasLunch ? daySched.lunchStart : null,
    lunchEnd: hasLunch ? daySched.lunchEnd : null,
    durationMinutes: effectiveDuration,
    slots,
    availableCount: slots.filter((s) => s.available).length,
  };
}

/**
 * Checks whether a specific [startTime, startTime + duration] interval can be booked.
 */
export function isIntervalBookable({
  dateStr,
  startTime,
  durationMinutes,
  settings,
  bookings,
  blockedSlots,
  now = new Date(),
}) {
  if (!isValidDateStr(dateStr) || !isValidTimeStr(startTime)) {
    return { ok: false, reason: 'invalid_datetime' };
  }
  const dayInfo = computeSlotsForDate({
    dateStr,
    durationMinutes,
    settings,
    bookings,
    blockedSlots,
    now,
  });
  if (!dayInfo.isOpen) {
    return { ok: false, reason: dayInfo.reason };
  }
  const target = dayInfo.slots.find((s) => s.time === startTime);
  if (!target) {
    return { ok: false, reason: 'invalid_slot' };
  }
  if (!target.available) {
    return { ok: false, reason: target.reason || 'unavailable' };
  }
  return { ok: true, endTime: target.endTime };
}

/**
 * Returns YYYY-MM-DD HH:MM UTC-comparable timestamp or JS Date parsing for Asia/Almaty (+05:00).
 * Uses Intl offset calculation so it stays exact for any IANA timezone.
 */
export function localDateTimeToEpochMs(dateStr, timeStr, tz = config.timezone) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  const utcGuess = Date.UTC(y, m - 1, d, hh, mm, 0);
  const dtf = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(dtf.formatToParts(new Date(utcGuess)).map((p) => [p.type, p.value]));
  const renderedAsUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour === '24' ? '0' : parts.hour),
    Number(parts.minute),
    Number(parts.second)
  );
  const offsetMs = renderedAsUtc - utcGuess;
  return utcGuess - offsetMs;
}
