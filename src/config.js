import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');

function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadEnvFile(path.join(ROOT_DIR, '.env'));

function parseBool(value, fallback = false) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

function parseAdminIds(raw) {
  if (!raw) return [];
  return String(raw)
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s));
}

export const config = {
  port: Number(process.env.PORT || 3000),
  demoMode: parseBool(process.env.DEMO_MODE, true),
  webappUrl: String(process.env.WEBAPP_URL || 'http://localhost:3000').replace(/\/+$/, ''),
  botToken: String(process.env.BOT_TOKEN || '').trim(),
  adminTelegramIds: parseAdminIds(process.env.ADMIN_TELEGRAM_IDS),
  botUseWebhook: parseBool(process.env.BOT_USE_WEBHOOK, false),
  botWebhookSecret: String(process.env.BOT_WEBHOOK_SECRET || '').trim(),
  timezone: String(process.env.TIMEZONE || 'Asia/Almaty').trim(),
  dbPath: path.resolve(ROOT_DIR, process.env.DB_PATH || './data/sheber.db'),
  uploadsDir: path.join(ROOT_DIR, 'uploads'),
  receiptsDir: path.join(ROOT_DIR, 'uploads', 'receipts'),
  qrDir: path.join(ROOT_DIR, 'uploads', 'qr'),
  publicDir: path.join(ROOT_DIR, 'public'),
};
