import crypto from 'node:crypto';
import { config } from './config.js';

export const DEMO_CLIENT = {
  id: '900001001',
  first_name: 'Ерлан',
  last_name: 'Сейітов',
  username: 'erlan_demo',
  language_code: 'kk',
  isDemo: true,
  isAdmin: false,
};

export const DEMO_ADMIN = {
  id: '900000001',
  first_name: 'Арман',
  last_name: 'Нұрланұлы',
  username: 'arman_sheber',
  language_code: 'kk',
  isDemo: true,
  isAdmin: true,
};

/**
 * Cryptographically verifies Telegram WebApp initData per official specification:
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
export function verifyTelegramInitData(initDataRaw, botToken, maxAgeSeconds = 86400) {
  if (!initDataRaw || !botToken) return null;
  const params = new URLSearchParams(initDataRaw);
  const hash = params.get('hash');
  if (!hash) return null;

  params.delete('hash');
  const dataCheckString = Array.from(params.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computedHash = crypto
    .createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest('hex');

  const hashBuf = Buffer.from(hash, 'hex');
  const compBuf = Buffer.from(computedHash, 'hex');
  if (hashBuf.length !== compBuf.length || !crypto.timingSafeEqual(hashBuf, compBuf)) {
    return null;
  }

  const authDate = Number(params.get('auth_date') || 0);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!authDate || nowSec - authDate > maxAgeSeconds) {
    return null;
  }

  const userRaw = params.get('user');
  if (!userRaw) return null;

  try {
    const tgUser = JSON.parse(userRaw);
    if (!tgUser?.id) return null;
    const idStr = String(tgUser.id);
    return {
      id: idStr,
      first_name: String(tgUser.first_name || ''),
      last_name: String(tgUser.last_name || ''),
      username: String(tgUser.username || ''),
      language_code: String(tgUser.language_code || 'kk'),
      photo_url: tgUser.photo_url ? String(tgUser.photo_url) : '',
      isDemo: false,
      isAdmin: config.adminTelegramIds.includes(idStr),
    };
  } catch {
    return null;
  }
}

/**
 * Resolves the caller's identity from Telegram initData header/query, or Demo headers when DEMO_MODE=true.
 */
export function resolveUserMiddleware(req, _res, next) {
  const initData = req.headers['x-telegram-init-data'] || req.query.initData || '';
  if (initData && config.botToken) {
    const tgUser = verifyTelegramInitData(String(initData), config.botToken);
    if (tgUser) {
      req.user = tgUser;
      return next();
    }
  }

  if (config.demoMode) {
    const requestedRole = String(req.headers['x-demo-role'] || req.query.demoRole || 'client').toLowerCase();
    req.user = requestedRole === 'admin' ? { ...DEMO_ADMIN } : { ...DEMO_CLIENT };
    return next();
  }

  req.user = null;
  return next();
}

export function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({
      error: 'unauthorized',
      message: 'Telegram арқылы кіру қажет / Требуется вход через Telegram',
    });
  }
  return next();
}

export function requireAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  if (!req.user.isAdmin) {
    return res.status(403).json({
      error: 'forbidden',
      message: 'Тек әкімшіге рұқсат / Доступ только для администратора',
    });
  }
  return next();
}
