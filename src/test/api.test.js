import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resetDbForTests } from '../db.js';
import { createApp, expireStaleHolds } from '../server.js';
import { addDaysToDateStr, getNowInTimezone } from '../slots.js';
import { verifyTelegramInitData } from '../auth.js';

function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheber-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const db = resetDbForTests(dbPath);
  const { app } = createApp({ db, bot: { enabled: false, notifyAdminsBookingCreated: async () => {}, notifyAdminsNewReceipt: async () => {}, notifyClientStatusChange: async () => {}, notifyAdminsClientCancelled: async () => {} } });
  const server = app.createServer();
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;
      resolve({
        base,
        db,
        close: () =>
          new Promise((r) => {
            server.close(() => {
              db.close();
              fs.rmSync(tmpDir, { recursive: true, force: true });
              r();
            });
          }),
      });
    });
  });
}

test('full booking lifecycle: server-side 50% calc, double-booking guard, receipt upload, RBAC, admin approve', async () => {
  const srv = await startTestServer();
  try {
    // 1. Bootstrap returns active services and settings
    const bootRes = await fetch(`${srv.base}/api/bootstrap`);
    assert.equal(bootRes.status, 200);
    const boot = await bootRes.json();
    assert.equal(boot.settings.deposit_percent, 50);
    assert.ok(boot.services.length >= 5);

    const combo = boot.services.find((s) => s.category === 'combo'); // 9000 KZT, 75m
    const tomorrow = addDaysToDateStr(getNowInTimezone('Asia/Almaty').dateStr, 1);

    // 2. Check available slots for tomorrow
    const avRes = await fetch(`${srv.base}/api/availability?date=${tomorrow}&duration=${combo.duration_minutes}`);
    const av = await avRes.json();
    assert.equal(av.isOpen, true);
    const firstSlot = av.slots.find((s) => s.available);
    assert.ok(firstSlot, 'Expected at least one available slot tomorrow');

    // 3. Create booking as client (must compute 50% server-side = 4500)
    const createRes = await fetch(`${srv.base}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-demo-role': 'client' },
      body: JSON.stringify({
        serviceIds: [combo.id],
        date: tomorrow,
        startTime: firstSlot.time,
        clientName: 'Ерлан',
        clientPhone: '+7 701 555 12 34',
        clientComment: 'Тест',
        lang: 'kk',
        // Try spoofing price — server must ignore!
        total_price: 100,
        deposit_amount: 50,
      }),
    });
    assert.equal(createRes.status, 201);
    const { booking } = await createRes.json();
    assert.equal(booking.total_price, combo.price);
    assert.equal(booking.deposit_amount, Math.ceil(combo.price * 0.5));
    assert.equal(booking.remaining_amount, combo.price - booking.deposit_amount);
    assert.equal(booking.status, 'awaiting_payment');

    // 4. Attempting to double-book the same slot must return 409 conflict
    const dupRes = await fetch(`${srv.base}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-demo-role': 'client' },
      body: JSON.stringify({
        serviceIds: [combo.id],
        date: tomorrow,
        startTime: firstSlot.time,
        clientName: 'Басқа',
        clientPhone: '+7 702 111 22 33',
      }),
    });
    assert.equal(dupRes.status, 409);

    // 5. Client cannot access Admin API (RBAC -> 403)
    const forbidRes = await fetch(`${srv.base}/api/admin/overview`, {
      headers: { 'x-demo-role': 'client' },
    });
    assert.equal(forbidRes.status, 403);

    // 6. Upload PNG receipt -> transitions to pending_review
    const png1x1 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
      'base64'
    );
    const form = new FormData();
    form.append('receipt', new Blob([png1x1], { type: 'image/png' }), 'kaspi-receipt.png');
    const upRes = await fetch(`${srv.base}/api/bookings/${booking.id}/receipt`, {
      method: 'POST',
      headers: { 'x-demo-role': 'client' },
      body: form,
    });
    assert.equal(upRes.status, 200);
    const { booking: pendingBk } = await upRes.json();
    assert.equal(pendingBk.status, 'pending_review');
    assert.equal(pendingBk.has_receipt, true);

    // 7. Receipt served to owner & admin
    const rcptOwner = await fetch(`${srv.base}/api/uploads/receipts/${booking.id}?demoRole=client`);
    assert.equal(rcptOwner.status, 200);
    const rcptAdmin = await fetch(`${srv.base}/api/uploads/receipts/${booking.id}?demoRole=admin`);
    assert.equal(rcptAdmin.status, 200);

    // 8. Admin sees it in overview & approves
    const ovRes = await fetch(`${srv.base}/api/admin/overview`, {
      headers: { 'x-demo-role': 'admin' },
    });
    assert.equal(ovRes.status, 200);
    const ov = await ovRes.json();
    assert.equal(ov.pendingReviews.length, 1);
    assert.equal(ov.pendingReviews[0].id, booking.id);

    const approveRes = await fetch(`${srv.base}/api/admin/bookings/${booking.id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-demo-role': 'admin' },
      body: JSON.stringify({ status: 'confirmed', note: 'Расталды' }),
    });
    assert.equal(approveRes.status, 200);
    const { booking: confirmed } = await approveRes.json();
    assert.equal(confirmed.status, 'confirmed');

    // 9. Admin blocks full day off -> availability returns closed_by_admin
    const day2 = addDaysToDateStr(tomorrow, 2);
    const blkRes = await fetch(`${srv.base}/api/admin/blocks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-demo-role': 'admin' },
      body: JSON.stringify({ blockDate: day2, isFullDay: true, reason: 'Демалыс' }),
    });
    assert.equal(blkRes.status, 201);
    const avDay2 = await (await fetch(`${srv.base}/api/availability?date=${day2}&duration=45`)).json();
    assert.equal(avDay2.isOpen, false);
    assert.equal(avDay2.reason, 'closed_by_admin');

    // 10. QR SVG endpoint returns crisp SVG
    const qrRes = await fetch(`${srv.base}/api/kaspi-qr`);
    assert.equal(qrRes.status, 200);
    const qrText = await qrRes.text();
    assert.ok(qrText.startsWith('<svg') && qrText.includes('</svg>'));
  } finally {
    await srv.close();
  }
});

test('hold expiration frees slot automatically', async () => {
  const srv = await startTestServer();
  try {
    const boot = await (await fetch(`${srv.base}/api/bootstrap`)).json();
    const hair = boot.services.find((s) => s.category === 'hair');
    const day = addDaysToDateStr(getNowInTimezone('Asia/Almaty').dateStr, 2);
    const av = await (await fetch(`${srv.base}/api/availability?date=${day}&duration=${hair.duration_minutes}`)).json();
    const slot = av.slots.find((s) => s.available);

    const res = await fetch(`${srv.base}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-demo-role': 'client' },
      body: JSON.stringify({
        serviceIds: [hair.id],
        date: day,
        startTime: slot.time,
        clientName: 'Асқар',
        clientPhone: '+7 700 222 33 44',
      }),
    });
    const { booking } = await res.json();
    // Move hold_expires_at into the past
    srv.db
      .prepare('UPDATE bookings SET hold_expires_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 60_000).toISOString(), booking.id);
    const expiredCount = expireStaleHolds(srv.db);
    assert.equal(expiredCount, 1);

    const avAfter = await (await fetch(`${srv.base}/api/availability?date=${day}&duration=${hair.duration_minutes}`)).json();
    const slotAfter = avAfter.slots.find((s) => s.time === slot.time);
    assert.equal(slotAfter.available, true);
  } finally {
    await srv.close();
  }
});

test('verifyTelegramInitData validates HMAC-SHA256 signature and rejects tampering', () => {
  const botToken = '123456:TEST_TOKEN_XYZ';
  const authDate = String(Math.floor(Date.now() / 1000));
  const userJson = JSON.stringify({ id: 424242, first_name: 'Арман', username: 'arman_kz' });
  const params = new URLSearchParams({ auth_date: authDate, user: userJson });
  const checkStr = Array.from(params.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(checkStr).digest('hex');
  params.set('hash', hash);

  const verified = verifyTelegramInitData(params.toString(), botToken);
  assert.ok(verified);
  assert.equal(verified.id, '424242');
  assert.equal(verified.first_name, 'Арман');

  // Tamper user payload
  params.set('user', JSON.stringify({ id: 999999, first_name: 'Hacker' }));
  assert.equal(verifyTelegramInitData(params.toString(), botToken), null);
});
