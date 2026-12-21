// app.js — fábrica del manejador HTTP (sin listen, para poder testear).
// Controles de seguridad:
//  - Cookies de sesión HttpOnly + SameSite=Strict (+ Secure configurable).
//  - Token CSRF por sesión (cabecera X-CSRF-Token) en todas las mutaciones admin.
//  - Origin same-origin obligatorio en mutaciones admin cuando el header viene.
//  - Rate-limit del login por IP.
//  - SELLER_TOKEN opcional: si se define, POST /api/sales exige X-Seller-Token.
//  - CSP estricta (sin inline), nosniff, no-referrer, body con límite de tamaño.
//  - Audit log de acciones administrativas.
import { readFileSync, existsSync, statSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { brotliCompressSync, gzipSync, constants as zlibConstants } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { HttpError } from './errors.js';
import { createSessionStore, verifyPassword } from './auth.js';
import { consolidateCorbataCatalog } from '../public/corbata.js';
import {
  getCatalog,
  replaceCatalog,
  createSale,
  correctSale,
  voidSale,
  getSale,
  listSaleHistory,
  listSales,
  logAudit,
  listAudit,
  listClients,
  listClientProfiles,
  upsertClientDetailed,
  updateClient,
  deleteClientDetailed,
  listClientSales,
  createEncargo,
  getEncargo,
  listEncargos,
  deliverEncargo,
  cancelEncargo,
} from './store.js';
import { loadSeed, toPublicCatalog } from './catalog.js';

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const PKG = JSON.parse(readFileSync(path.resolve(PUBLIC_DIR, '..', 'package.json'), 'utf8'));

const MAX_BODY_BYTES = 64 * 1024;
const SESSION_COOKIE = 'cm_session';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

const STATIC_FILES = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8', noCache: true }],
  ['/index.html', { file: 'index.html', type: 'text/html; charset=utf-8', noCache: true }],
  ['/styles.css', { file: 'styles.css', type: 'text/css; charset=utf-8' }],
  ['/app.js', { file: 'app.js', type: 'text/javascript; charset=utf-8' }],
  ['/ui-interactions.js', { file: 'ui-interactions.js', type: 'text/javascript; charset=utf-8' }],
  ['/receipt-image.js', { file: 'receipt-image.js', type: 'text/javascript; charset=utf-8' }],
  ['/domain.js', { file: 'domain.js', type: 'text/javascript; charset=utf-8' }],
  ['/corbata.js', { file: 'corbata.js', type: 'text/javascript; charset=utf-8' }],
  ['/storage.js', { file: 'storage.js', type: 'text/javascript; charset=utf-8' }],
  ['/api.js', { file: 'api.js', type: 'text/javascript; charset=utf-8' }],
  ['/printer.js', { file: 'printer.js', type: 'text/javascript; charset=utf-8' }],
  ['/sw.js', { file: 'sw.js', type: 'text/javascript; charset=utf-8', noCache: true }],
  ['/manifest.webmanifest', { file: 'manifest.webmanifest', type: 'application/manifest+json', noCache: true }],
  ['/icons/icon-192.png', { file: 'icons/icon-192.png', type: 'image/png' }],
  ['/icons/icon-512.png', { file: 'icons/icon-512.png', type: 'image/png' }],
  ['/icons/icon-maskable-192.png', { file: 'icons/icon-maskable-192.png', type: 'image/png' }],
  ['/icons/icon-maskable-512.png', { file: 'icons/icon-maskable-512.png', type: 'image/png' }],
]);

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "font-src 'self'",
  "manifest-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ');

function createRateLimiter({ max = 5, windowMs = 60_000 } = {}) {
  const hits = new Map();
  return {
    /** true si la clave está bloqueada (>= max fallos en la ventana). */
    isBlocked(key) {
      const now = Date.now();
      const h = hits.get(key);
      if (!h || now > h.resetAt) return false;
      return h.count >= max;
    },
    /** Registra un FALLO (no se llama en éxitos). */
    registerFailure(key) {
      const now = Date.now();
      const h = hits.get(key);
      if (!h || now > h.resetAt) hits.set(key, { count: 1, resetAt: now + windowMs });
      else h.count += 1;
    },
    /** Borra el contador (login exitoso). */
    reset(key) {
      hits.delete(key);
    },
  };
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) out[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  return out;
}

function clientIp(req, trustProxy) {
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.length > 0) return xff.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

const COMPRESSIBLE_TYPES = /^(?:text\/|application\/(?:json|manifest\+json)|image\/svg\+xml)/i;
const staticCache = new Map();

function pickEncoding(req) {
  const accept = String(req.headers['accept-encoding'] || '').toLowerCase();
  if (/\bbr\b/.test(accept)) return 'br';
  if (/\bgzip\b/.test(accept)) return 'gzip';
  return 'identity';
}

function compressBuffer(buf, encoding, isStatic = false) {
  if (encoding === 'br') {
    return brotliCompressSync(buf, {
      params: {
        [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
        [zlibConstants.BROTLI_PARAM_QUALITY]: isStatic ? 5 : 4,
      },
    });
  }
  if (encoding === 'gzip') {
    return gzipSync(buf, { level: isStatic ? 6 : 4 });
  }
  return buf;
}

function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function loadStaticAsset(filePath, contentType) {
  const stat = statSync(filePath);
  const sig = `${stat.mtimeMs}:${stat.size}`;
  const cached = staticCache.get(filePath);
  if (cached && cached.sig === sig) return cached;

  const raw = readFileSync(filePath);
  const compressible = COMPRESSIBLE_TYPES.test(contentType) && raw.length >= 256;
  const entry = {
    sig,
    etag: `W/"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`,
    raw,
    br: compressible ? compressBuffer(raw, 'br', true) : null,
    gzip: compressible ? compressBuffer(raw, 'gzip', true) : null,
  };
  staticCache.set(filePath, entry);
  return entry;
}

function sendJson(res, status, data, extraHeaders = {}, req = null) {
  const raw = Buffer.from(JSON.stringify(data), 'utf8');
  const encoding = req && raw.length >= 512 ? pickEncoding(req) : 'identity';
  const payload = encoding === 'identity' ? raw : compressBuffer(raw, encoding, false);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    'Cache-Control': 'no-store',
    ...extraHeaders,
  };
  if (encoding !== 'identity') {
    headers['Content-Encoding'] = encoding;
    headers['Vary'] = 'Accept-Encoding';
  }
  res.writeHead(status, headers);
  res.end(payload);
}

function secureHeaders(res, isHtml = false) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (isHtml) res.setHeader('Content-Security-Policy', CSP);
}

/** Lee el body JSON con límite de tamaño. Devuelve null si no hay body. */
async function readJsonBody(req) {
  const ct = req.headers['content-type'];
  if (ct && !String(ct).toLowerCase().startsWith('application/json')) {
    throw new HttpError(415, 'unsupported_media_type', 'Content-Type debe ser application/json');
  }
  const len = Number(req.headers['content-length'] || 0);
  if (len > MAX_BODY_BYTES) throw new HttpError(413, 'body_too_large', 'Cuerpo demasiado grande');
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) throw new HttpError(413, 'body_too_large', 'Cuerpo demasiado grande');
    chunks.push(chunk);
  }
  if (total === 0) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid_json', 'JSON inválido');
  }
}

function secureEquals(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function sameOrigin(req, origin) {
  try {
    const u = new URL(origin);
    const host = req.headers.host || '';
    return u.host === host && (u.protocol === 'http:' || u.protocol === 'https:');
  } catch {
    return false;
  }
}

/**
 * @param {object} opts
 * @param {import('node:sqlite').DatabaseSync} opts.db
 * @param {string} opts.adminPasswordHash   Hash scrypt (auth.hashPassword). NUNCA la contraseña en texto plano.
 * @param {string|null} opts.sellerToken    Si se define, protege la creación y consulta de ventas
 * @param {string|null} opts.seedCatalog    Ruta a productos.json para el seed inicial
 * @param {object} [opts.sessions]          Almacén de sesiones (auth.createSessionStore)
 * @param {boolean} [opts.secureCookies]    Añade Secure a la cookie (HTTPS)
 * @param {string|null} [opts.secureCookieHost] Host HTTPS cuando el acceso directo de LAN sigue usando HTTP
 * @param {boolean} [opts.trustProxy]       Respeta X-Forwarded-For
 * @param {object} [opts.loginRateLimit]    {max, windowMs} para el rate-limit del login
 */
export function createApp(opts) {
  const {
    db,
    adminPasswordHash,
    sellerToken = null,
    seedCatalog = null,
    sessions = createSessionStore({ ttlMs: SESSION_TTL_MS, db }),
    secureCookies = false,
    secureCookieHost = null,
    trustProxy = false,
    loginRateLimit = { max: 5, windowMs: 60_000 },
  } = opts;

  if (typeof adminPasswordHash !== 'string' || !adminPasswordHash.startsWith('scrypt$')) {
    throw new Error('createApp exige adminPasswordHash (hash scrypt). La contraseña en texto plano no es aceptable.');
  }

  // Seed inicial: si no hay productos, cargar desde productos.json
  if (seedCatalog && getCatalog(db).length === 0) {
    replaceCatalog(db, loadSeed(seedCatalog));
  }

  const loginLimiter = createRateLimiter(loginRateLimit);

  const httpsHost = secureCookieHost?.toLowerCase();
  const cookieAttrs = 'HttpOnly; SameSite=Strict; Path=/';
  const secureCookieAttr = (req) =>
    secureCookies || (httpsHost && req.headers.host?.toLowerCase() === httpsHost) ? '; Secure' : '';

  async function handleApi(req, res, url) {
    const { pathname } = url;
    const method = req.method;

    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { status: 'ok', time: new Date().toISOString(), version: PKG.version });
    }

    if (method === 'GET' && pathname === '/api/catalog') {
      return sendJson(res, 200, { catalog: toPublicCatalog(getCatalog(db)), generatedAt: new Date().toISOString() }, {}, req);
    }

    // ---- Ventas (público en la red autorizada; X-Seller-Token si está activo) ----
    const sellerOk = !sellerToken || (typeof req.headers['x-seller-token'] === 'string' && secureEquals(req.headers['x-seller-token'], sellerToken));

    if (method === 'GET' && pathname === '/api/sales') {
      if (!sellerOk) {
        throw new HttpError(401, 'seller_token_required', 'Se requiere X-Seller-Token');
      }
      const cursor = url.searchParams.get('before');
      const before = cursor === null ? null : Number(cursor);
      const limit = Number(url.searchParams.get('limit') ?? 30);
      if ((before !== null && (!Number.isSafeInteger(before) || before < 1)) ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
        throw new HttpError(400, 'invalid_sales_query', 'Folio o límite de ventas no válido');
      }
      return sendJson(res, 200, listSaleHistory(db, { before, limit }), {}, req);
    }

    if (method === 'POST' && pathname === '/api/sales') {
      if (!sellerOk) {
        throw new HttpError(401, 'seller_token_required', 'Se requiere X-Seller-Token');
      }
      const body = await readJsonBody(req);
      const existing = body && typeof body.id === 'string' ? getSale(db, body.id) : null;
      const sale = createSale(db, body ?? {}, getCatalog(db));
      if (!existing) {
        logAudit(db, 'sale.create', sale.deviceId, { folio: sale.folio, totalCents: sale.totalCents });
      }
      const { corrections, ...publicSale } = sale;
      return sendJson(res, existing ? 200 : 201, { sale: publicSale });
    }

    if (method === 'GET' && /^\/api\/sales\/[^/]+$/.test(pathname)) {
      if (!sellerOk) {
        throw new HttpError(401, 'seller_token_required', 'Se requiere X-Seller-Token');
      }
      const id = decodeURIComponent(pathname.split('/').pop());
      const sale = getSale(db, id);
      if (!sale) throw new HttpError(404, 'sale_not_found', 'Venta no encontrada');
      const { corrections, ...publicSale } = sale;
      return sendJson(res, 200, { sale: publicSale });
    }

    // ---- Clientes recordados ----
    if (method === 'GET' && pathname === '/api/clients') {
      const limit = Number(url.searchParams.get('limit')) || 50;
      return sendJson(res, 200, { clients: listClients(db, limit) }, {}, req);
    }

    if (method === 'GET' && pathname === '/api/clients/profiles') {
      const limit = Number(url.searchParams.get('limit')) || 500;
      return sendJson(res, 200, { clients: listClientProfiles(db, limit) }, {}, req);
    }

    if (method === 'POST' && pathname === '/api/clients') {
      const body = await readJsonBody(req);
      const input = body !== null && typeof body === 'object' && !Array.isArray(body) ? body : { name: body?.name };
      const result = upsertClientDetailed(db, input);
      if (!result) throw new HttpError(400, 'invalid_client_name', 'Nombre de cliente inválido');
      const ip = clientIp(req, trustProxy);
      if (result.created) {
        logAudit(db, 'client.create', ip, { id: result.id, name: result.name });
      } else if (result.changedFields.length > 0) {
        logAudit(db, 'client.update', ip, { id: result.id, name: result.name, changed: result.changedFields });
      }
      return sendJson(res, 201, { name: result.name });
    }

    if (method === 'PUT' && pathname === '/api/clients') {
      const body = await readJsonBody(req);
      const result = updateClient(db, body ?? {});
      if (result.renamed || result.changedFields.length > 0) {
        const detail = { id: result.id };
        if (result.renamed) {
          detail.from = result.from;
          detail.to = result.to;
        }
        if (result.changedFields.length > 0) detail.changed = result.changedFields;
        logAudit(db, 'client.update', clientIp(req, trustProxy), detail);
      }
      return sendJson(res, 200, { name: result.name });
    }

    if (method === 'DELETE' && pathname === '/api/clients') {
      const name = url.searchParams.get('name');
      const deleted = deleteClientDetailed(db, name);
      logAudit(db, 'client.delete', clientIp(req, trustProxy), { id: deleted.id, name: deleted.name });
      return sendJson(res, 200, { name: deleted.name });
    }

    if (method === 'GET' && pathname === '/api/clients/sales') {
      if (!sellerOk) {
        throw new HttpError(401, 'seller_token_required', 'Se requiere X-Seller-Token');
      }
      const requestedName = url.searchParams.get('name') ?? '';
      const rawLimit = url.searchParams.get('limit');
      const limit = rawLimit === null || !Number.isFinite(Number(rawLimit)) ? undefined : Number(rawLimit);
      const sales = listClientSales(db, requestedName, limit);
      return sendJson(res, 200, { clientName: requestedName.trim(), sales }, {}, req);
    }

    // ---- Encargos (Pedidos a futuro) ----
    if (method === 'GET' && pathname === '/api/encargos') {
      if (!sellerOk) {
        throw new HttpError(401, 'seller_token_required', 'Se requiere X-Seller-Token');
      }
      const status = url.searchParams.get('status') || 'pending';
      const limit = Number(url.searchParams.get('limit')) || 100;
      return sendJson(res, 200, { encargos: listEncargos(db, { status, limit }) }, {}, req);
    }

    if (method === 'POST' && pathname === '/api/encargos') {
      if (!sellerOk) {
        throw new HttpError(401, 'seller_token_required', 'Se requiere X-Seller-Token');
      }
      const body = await readJsonBody(req);
      const existing = body && typeof body.id === 'string' ? getEncargo(db, body.id) : null;
      const encargo = createEncargo(db, body ?? {}, getCatalog(db));
      return sendJson(res, existing ? 200 : 201, { encargo });
    }

    if (method === 'POST' && /^\/api\/encargos\/[^/]+\/deliver$/.test(pathname)) {
      if (!sellerOk) {
        throw new HttpError(401, 'seller_token_required', 'Se requiere X-Seller-Token');
      }
      const id = decodeURIComponent(pathname.split('/')[3]);
      const body = await readJsonBody(req);
      const encargo = deliverEncargo(db, id, body?.saleId);
      return sendJson(res, 200, { encargo });
    }

    if (method === 'POST' && /^\/api\/encargos\/[^/]+\/cancel$/.test(pathname)) {
      if (!sellerOk) {
        throw new HttpError(401, 'seller_token_required', 'Se requiere X-Seller-Token');
      }
      const id = decodeURIComponent(pathname.split('/')[3]);
      const encargo = cancelEncargo(db, id);
      return sendJson(res, 200, { encargo });
    }

    if (method === 'GET' && /^\/api\/encargos\/[^/]+$/.test(pathname)) {
      if (!sellerOk) {
        throw new HttpError(401, 'seller_token_required', 'Se requiere X-Seller-Token');
      }
      const id = decodeURIComponent(pathname.split('/').pop());
      const encargo = getEncargo(db, id);
      if (!encargo) throw new HttpError(404, 'encargo_not_found', 'Encargo no encontrado');
      return sendJson(res, 200, { encargo });
    }

    // ---- Admin ----
    if (pathname.startsWith('/api/admin/')) {
      const cookies = parseCookies(req);
      const sessionId = cookies[SESSION_COOKIE] || null;
      const session = sessionId ? sessions.get(sessionId) : null;
      const ip = clientIp(req, trustProxy);

      // login NO requiere sesión previa
      if (method === 'POST' && pathname === '/api/admin/login') {
        if (loginLimiter.isBlocked(ip)) {
          logAudit(db, 'admin.login_blocked', ip);
          throw new HttpError(429, 'too_many_attempts', 'Demasiados intentos; espera un minuto e inténtalo de nuevo');
        }
        const body = await readJsonBody(req);
        const ok = typeof body?.password === 'string' && (await verifyPassword(body.password, adminPasswordHash));
        if (!ok) {
          loginLimiter.registerFailure(ip);
          logAudit(db, 'admin.login_fail', ip);
          throw new HttpError(401, 'invalid_credentials', 'Contraseña incorrecta');
        }
        loginLimiter.reset(ip);
        const { sessionId: sid, csrfToken } = sessions.create();
        logAudit(db, 'admin.login_ok', ip);
        const maxAge = Math.floor(SESSION_TTL_MS / 1000);
        return sendJson(res, 200, { ok: true, csrfToken }, {
          'Set-Cookie': `${SESSION_COOKIE}=${sid}; ${cookieAttrs}; Max-Age=${maxAge}${secureCookieAttr(req)}`,
        });
      }

      // El resto exige sesión; session siempre responde 200 con el estado
      if (!session) {
        if (method === 'GET' && pathname === '/api/admin/session') {
          return sendJson(res, 200, { authenticated: false });
        }
        throw new HttpError(401, 'unauthorized', 'Sesión requerida');
      }

      // Mutaciones admin (incluido logout): CSRF + Origin same-origin
      const isMutation = method === 'POST' || method === 'PUT' || method === 'DELETE';
      if (isMutation) {
        const origin = req.headers.origin;
        if (origin && !sameOrigin(req, origin)) {
          throw new HttpError(403, 'origin_mismatch', 'Origen no permitido');
        }
        const csrfHeader = req.headers['x-csrf-token'];
        if (typeof csrfHeader !== 'string' || !sessions.hasValidCsrf(sessionId, csrfHeader)) {
          throw new HttpError(403, 'csrf_failed', 'Token CSRF inválido');
        }
      }

      if (method === 'POST' && pathname === '/api/admin/logout') {
        sessions.destroy(sessionId);
        logAudit(db, 'admin.logout', ip);
        return sendJson(res, 200, { ok: true }, {
          'Set-Cookie': `${SESSION_COOKIE}=; ${cookieAttrs}; Max-Age=0${secureCookieAttr(req)}`,
        });
      }

      if (method === 'GET' && pathname === '/api/admin/session') {
        return sendJson(res, 200, { authenticated: true, csrfToken: session.csrfToken });
      }

      if (method === 'GET' && pathname === '/api/admin/sales') {
        const status = typeof url.searchParams.get('status') === 'string' && url.searchParams.get('status') !== ''
          ? url.searchParams.get('status')
          : null;
        const limit = Number(url.searchParams.get('limit')) || 100;
        return sendJson(res, 200, { sales: listSales(db, { status, limit }) }, {}, req);
      }

      if (method === 'POST' && /^\/api\/admin\/sales\/[^/]+\/correct$/.test(pathname)) {
        const id = decodeURIComponent(pathname.split('/')[4]);
        const body = await readJsonBody(req);
        const sale = correctSale(db, id, body, getCatalog(db), ip);
        return sendJson(res, 200, { sale });
      }

      if (method === 'POST' && /^\/api\/admin\/sales\/[^/]+\/void$/.test(pathname)) {
        const id = decodeURIComponent(pathname.split('/')[4]);
        const body = await readJsonBody(req);
        const sale = voidSale(db, id, body?.reason);
        logAudit(db, 'sale.void', ip, { folio: sale.folio, reason: sale.voidReason });
        return sendJson(res, 200, { sale });
      }

      if (method === 'PUT' && pathname === '/api/admin/catalog') {
        const body = await readJsonBody(req);
        const clean = replaceCatalog(db, body?.catalog);
        logAudit(db, 'catalog.replace', ip, { products: clean.length });
        return sendJson(res, 200, { catalog: toPublicCatalog(clean) });
      }

      if (method === 'GET' && pathname === '/api/admin/audit') {
        const limit = Number(url.searchParams.get('limit')) || 200;
        return sendJson(res, 200, { entries: listAudit(db, limit) }, {}, req);
      }

      throw new HttpError(404, 'not_found', 'Endpoint admin no encontrado');
    }

    throw new HttpError(404, 'not_found', 'Endpoint no encontrado');
  }

  return async function handler(req, res) {
    secureHeaders(res);
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      if (url.pathname.startsWith('/api/')) {
        await handleApi(req, res, url);
        return;
      }

      const staticEntry = STATIC_FILES.get(url.pathname);
      if (!staticEntry) {
        secureHeaders(res);
        sendJson(res, 404, { error: { code: 'not_found', message: 'No encontrado' } });
        return;
      }
      const filePath = path.join(PUBLIC_DIR, staticEntry.file);
      if (!existsSync(filePath)) {
        secureHeaders(res);
        sendJson(res, 404, { error: { code: 'not_found', message: 'No encontrado' } });
        return;
      }
      const isHtml = staticEntry.type.startsWith('text/html');
      secureHeaders(res, isHtml);
      const cache = staticEntry.noCache ? 'no-cache' : 'public, max-age=300';
      const encoding = pickEncoding(req);

      if (isHtml) {
        const asset = loadStaticAsset(filePath, staticEntry.type);
        const catalogButtons = consolidateCorbataCatalog(toPublicCatalog(getCatalog(db)))
          .map((p) => `<button type="button" class="btn" aria-pressed="false">${escapeHtml(p.name)}</button>`)
          .join('');
        const htmlText = asset.raw.toString('utf8').replace(
          '<div id="categoryList" class="category-list" role="group" aria-label="Categorías"></div>',
          `<div id="categoryList" class="category-list" role="group" aria-label="Categorías">${catalogButtons}</div>`
        );
        const htmlRaw = Buffer.from(htmlText, 'utf8');
        const payload = encoding === 'identity' ? htmlRaw : compressBuffer(htmlRaw, encoding, false);
        const headers = {
          'Content-Type': staticEntry.type,
          'Cache-Control': cache,
          'Content-Length': payload.length,
          'Vary': 'Accept-Encoding',
        };
        if (encoding !== 'identity') headers['Content-Encoding'] = encoding;
        res.writeHead(200, headers);
        res.end(payload);
        return;
      }

      const asset = loadStaticAsset(filePath, staticEntry.type);
      if (req.headers['if-none-match'] === asset.etag) {
        res.writeHead(304, {
          'Cache-Control': cache,
          'ETag': asset.etag,
          'Vary': 'Accept-Encoding',
        });
        res.end();
        return;
      }

      const payload = (encoding === 'br' && asset.br)
        || (encoding === 'gzip' && asset.gzip)
        || asset.raw;
      const usedEncoding = payload === asset.br ? 'br' : payload === asset.gzip ? 'gzip' : 'identity';
      const headers = {
        'Content-Type': staticEntry.type,
        'Cache-Control': cache,
        'ETag': asset.etag,
        'Content-Length': payload.length,
      };
      if (asset.br || asset.gzip) headers['Vary'] = 'Accept-Encoding';
      if (usedEncoding !== 'identity') headers['Content-Encoding'] = usedEncoding;
      res.writeHead(200, headers);
      res.end(payload);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      const code = err instanceof HttpError ? err.code : 'internal';
      const message = err instanceof HttpError ? err.message : 'Error interno del servidor';
      if (!(err instanceof HttpError)) console.error('ERROR no controlado:', err);
      try {
        secureHeaders(res);
        sendJson(res, status, { error: { code, message } });
      } catch {
        res.destroy();
      }
    }
  };
}
