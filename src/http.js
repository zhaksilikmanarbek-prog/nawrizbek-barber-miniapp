import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function compilePattern(pattern) {
  if (pattern instanceof RegExp) return { regex: pattern, keys: [] };
  const keys = [];
  const escaped = pattern
    .replace(/([.+*?^=!:${}()|\[\]\/\\])/g, '\\$1')
    .replace(/\\:([a-zA-Z0-9_]+)/g, (_m, key) => {
      keys.push(key);
      return '([^/]+)';
    });
  return { regex: new RegExp(`^${escaped}$`), keys };
}

function decorateRes(res) {
  res.statusCode = 200;
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (obj) => {
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify(obj));
  };
  res.send = (body) => {
    if (Buffer.isBuffer(body)) {
      res.end(body);
    } else {
      res.end(String(body ?? ''));
    }
  };
  res.sendFile = (filePath) => {
    const ext = path.extname(filePath).toLowerCase();
    if (!res.getHeader('Content-Type')) {
      res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
    }
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.statusCode = 404;
        res.end('Not found');
      }
    });
    stream.pipe(res);
  };
  return res;
}

export function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        req.destroy();
        const err = new Error('LIMIT_FILE_SIZE');
        err.code = 'LIMIT_FILE_SIZE';
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * Binary-safe multipart/form-data single-file parser.
 */
export async function parseSingleUpload(req, { fieldName, destDir, mimeMap, maxBytes }) {
  const ct = String(req.headers['content-type'] || '');
  const match = ct.match(/multipart\/form-data;\s*boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!match) {
    throw Object.assign(new Error('invalid_multipart'), { code: 'INVALID_MULTIPART' });
  }
  const boundary = match[1] || match[2];
  const boundaryBuf = Buffer.from(`--${boundary}`);
  const raw = await readRawBody(req, maxBytes + 256 * 1024);

  let pos = raw.indexOf(boundaryBuf);
  while (pos !== -1) {
    const partStart = pos + boundaryBuf.length;
    if (raw.subarray(partStart, partStart + 2).toString() === '--') break;
    const headerStart = raw[partStart] === 13 && raw[partStart + 1] === 10 ? partStart + 2 : partStart;
    const headerEnd = raw.indexOf(Buffer.from('\r\n\r\n'), headerStart);
    if (headerEnd === -1) break;
    const nextBoundary = raw.indexOf(boundaryBuf, headerEnd + 4);
    if (nextBoundary === -1) break;

    const headerStr = raw.subarray(headerStart, headerEnd).toString('utf8');
    let bodyEnd = nextBoundary;
    if (raw[bodyEnd - 2] === 13 && raw[bodyEnd - 1] === 10) bodyEnd -= 2;
    const bodyBuf = raw.subarray(headerEnd + 4, bodyEnd);

    const nameMatch = headerStr.match(/content-disposition:[^\r\n]*[;\s]name="([^"]+)"/i);
    const fileMatch = headerStr.match(/content-disposition:[^\r\n]*[;\s]filename="([^"]*)"/i);
    const typeMatch = headerStr.match(/content-type:\s*([^\r\n;]+)/i);

    if (nameMatch && nameMatch[1] === fieldName && fileMatch && fileMatch[1]) {
      const mime = (typeMatch?.[1] || '').trim().toLowerCase();
      if (!mimeMap.has(mime)) {
        throw Object.assign(new Error('INVALID_FILE_TYPE'), { code: 'INVALID_FILE_TYPE' });
      }
      if (bodyBuf.length > maxBytes) {
        throw Object.assign(new Error('LIMIT_FILE_SIZE'), { code: 'LIMIT_FILE_SIZE' });
      }
      if (bodyBuf.length === 0) {
        return null;
      }
      fs.mkdirSync(destDir, { recursive: true });
      const ext = mimeMap.get(mime);
      const filename = `${crypto.randomUUID()}${ext}`;
      fs.writeFileSync(path.join(destDir, filename), bodyBuf);
      return {
        filename,
        originalname: path.basename(fileMatch[1]),
        mimetype: mime,
        size: bodyBuf.length,
      };
    }

    pos = nextBoundary;
  }
  return null;
}

export class MiniRouter {
  constructor() {
    this.middlewares = [];
    this.routes = [];
    this.staticDir = null;
  }

  use(fn) {
    this.middlewares.push(fn);
  }

  serveStatic(dir) {
    this.staticDir = path.resolve(dir);
  }

  addRoute(method, pattern, ...handlers) {
    this.routes.push({ method, ...compilePattern(pattern), handlers });
  }

  get(pattern, ...handlers) {
    this.addRoute('GET', pattern, ...handlers);
  }

  post(pattern, ...handlers) {
    this.addRoute('POST', pattern, ...handlers);
  }

  put(pattern, ...handlers) {
    this.addRoute('PUT', pattern, ...handlers);
  }

  delete(pattern, ...handlers) {
    this.addRoute('DELETE', pattern, ...handlers);
  }

  createServer() {
    return http.createServer((req, res) => {
      this.handle(req, res).catch((err) => {
        console.error('[ServerError]', err);
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: 'server_error' }));
        }
      });
    });
  }

  async handle(req, res) {
    decorateRes(res);
    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    req.path = parsedUrl.pathname;
    req.query = Object.fromEntries(parsedUrl.searchParams.entries());
    req.params = {};
    req.body = {};

    // Run global middlewares
    for (const mw of this.middlewares) {
      let proceeded = false;
      await new Promise((resolve, reject) => {
        const next = (err) => {
          if (err) return reject(err);
          proceeded = true;
          resolve();
        };
        const out = mw(req, res, next);
        if (out && typeof out.then === 'function') {
          out.then(() => {
            if (!proceeded) resolve();
          }, reject);
        } else if (res.writableEnded) {
          resolve();
        }
      });
      if (res.writableEnded || !proceeded) return;
    }

    // Parse JSON body for non-multipart requests
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    if (['POST', 'PUT', 'PATCH'].includes(req.method) && ct.includes('application/json')) {
      try {
        const buf = await readRawBody(req, 1024 * 1024);
        const text = buf.toString('utf8').trim();
        req.body = text ? JSON.parse(text) : {};
      } catch {
        return res.status(400).json({ error: 'invalid_json' });
      }
    }

    // Match explicit routes
    for (const route of this.routes) {
      if (route.method !== req.method) continue;
      const m = req.path.match(route.regex);
      if (!m) continue;
      const params = {};
      route.keys.forEach((k, i) => {
        params[k] = decodeURIComponent(m[i + 1]);
      });
      req.params = params;
      return this._runChain(route.handlers, req, res);
    }

    // Serve static files on GET/HEAD
    if ((req.method === 'GET' || req.method === 'HEAD') && this.staticDir) {
      let safeRel = decodeURIComponent(req.path).replace(/^\/+/, '');
      if (!safeRel) safeRel = 'index.html';
      const target = path.resolve(this.staticDir, safeRel);
      if (target.startsWith(this.staticDir) && fs.existsSync(target) && fs.statSync(target).isFile()) {
        return res.sendFile(target);
      }
      // SPA fallback for non-API routes
      if (!req.path.startsWith('/api/')) {
        const indexPath = path.join(this.staticDir, 'index.html');
        if (fs.existsSync(indexPath)) return res.sendFile(indexPath);
      }
    }

    res.status(404).json({ error: 'not_found' });
  }

  async _runChain(handlers, req, res) {
    for (const fn of handlers) {
      let calledNext = false;
      const isLast = fn === handlers[handlers.length - 1];
      await new Promise((resolve, reject) => {
        const next = (err) => {
          if (err) return reject(err);
          calledNext = true;
          resolve();
        };
        try {
          const out = fn(req, res, next);
          if (out && typeof out.then === 'function') {
            out.then(() => {
              if (isLast || res.writableEnded || !calledNext) resolve();
            }, reject);
          } else if (isLast || res.writableEnded) {
            resolve();
          }
        } catch (err) {
          reject(err);
        }
      });
      if (res.writableEnded || (!calledNext && !isLast)) return;
    }
  }
}
