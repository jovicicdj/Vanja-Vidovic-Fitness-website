'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { questions, normalizePhone } = require('./upitnik-data');

const BODY_LIMIT = 8192;
const WINDOW = 15 * 60 * 1000;
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const problem = (status, message) => Object.assign(new Error(message), { status });

function validate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw problem(400, 'Neispravna prijava.');
  if (typeof body.website !== 'string' || body.website !== '') throw problem(400, 'Prijava nije prihvaćena.');
  if (!body.answers || typeof body.answers !== 'object' || Array.isArray(body.answers) || Object.keys(body.answers).length !== questions.length) throw problem(400, 'Odgovori na sva pitanja.');
  const answers = {};
  for (const q of questions) {
    const answer = body.answers[q.id];
    if (!Number.isInteger(answer) || answer < 0 || answer >= q.options.length) throw problem(400, 'Odgovori na sva pitanja ponuđenim izborima.');
    answers[q.id] = answer;
  }
  const phone = normalizePhone(body.phone);
  if (!phone) throw problem(400, 'Unesi ispravan broj sa pozivnim brojem države.');
  return { answers, phone };
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > BODY_LIMIT) { req.resume(); reject(problem(413, 'Zahtev je prevelik.')); return; }
    let size = 0, over = false;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (over) return;
      if (size > BODY_LIMIT) { over = true; chunks.length = 0; reject(problem(413, 'Zahtev je prevelik.')); }
      else chunks.push(chunk);
    });
    req.on('end', () => {
      if (over) return;
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(problem(400, 'Neispravan JSON format.')); }
    });
    req.on('error', () => reject(problem(400, 'Zahtev nije primljen u celosti.')));
    req.on('aborted', () => reject(problem(400, 'Zahtev je prekinut.')));
  });
}

function emailContent(submission, env) {
  const rows = questions.map(q => ({ title: q.title, answer: q.options[submission.answers[q.id]] }));
  const whatsapp = `https://wa.me/${submission.phone.slice(1)}`;
  return {
    from: env.RESEND_FROM,
    to: env.CONTACT_EMAIL,
    subject: 'Nova prijava za online coaching — Vanja Vidović',
    text: `Nova prijava\n\nTelefon: ${submission.phone}\nWhatsApp: ${whatsapp}\n\n${rows.map(row => `${row.title}\n${row.answer}`).join('\n\n')}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:640px;color:#15202b"><h1>Nova prijava za coaching</h1><p><b>Telefon:</b> ${escapeHtml(submission.phone)}</p><p><a href="${whatsapp}">Otvori WhatsApp razgovor</a></p>${rows.map(row => `<h3>${escapeHtml(row.title)}</h3><p>${escapeHtml(row.answer)}</p>`).join('')}</div>`
  };
}

async function sendEmail(submission, key, env, fetchImpl) {
  if (!env.RESEND_API_KEY || !env.RESEND_FROM || !env.CONTACT_EMAIL) throw problem(503, 'Slanje prijava trenutno nije dostupno. Pokušaj kasnije.');
  try {
    const result = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': `coaching/${key}` },
      body: JSON.stringify(emailContent(submission, env)),
      signal: AbortSignal.timeout(15000)
    });
    if (!result.ok) {
      const details = await result.json().catch(() => ({}));
      const testRestriction = result.status === 403 && typeof details.message === 'string' && /only send testing emails to your own email address/i.test(details.message);
      // Ne zapisujemo ključ, odgovore, telefon ili sadržaj mejla u log.
      if (testRestriction) {
        console.error('Resend 403: test pošiljalac dozvoljava samo mejl vlasnika naloga. Za CONTACT_EMAIL drugog primaoca verifikuj domen u Resendu i postavi RESEND_FROM sa tog domena.');
        throw problem(503, env.NODE_ENV === 'production' ? 'Slanje prijava trenutno nije dostupno. Pokušaj kasnije.' : 'Resend test pošiljalac ne dozvoljava slanje na podešenu adresu primaoca. Verifikuj domen pošiljaoca i promeni RESEND_FROM.');
      }
      const errorName = typeof details.name === 'string' && /^[a-z_]{1,60}$/.test(details.name) ? details.name : 'unknown';
      console.error('Resend je odbio zahtev. HTTP status:', result.status, 'Tip:', errorName);
      throw problem(502, 'Slanje prijave nije potvrđeno. Pokušaj ponovo.');
    }
    const resultBody = await result.json();
    if (!resultBody.id) throw problem(502, 'Slanje prijave nije potvrđeno. Pokušaj ponovo.');
  } catch (err) {
    if (err.status) throw err;
    throw problem(502, 'Veza sa servisom za mejlove nije uspela. Pokušaj ponovo.');
  }
}

function createApp({ env = process.env, root = __dirname, fetchImpl = fetch, now = Date.now, rateLimit = 5 } = {}) {
  const buckets = new Map();
  const submissions = new Map();
  const origins = new Set((env.ALLOWED_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000').split(',').map(s => s.trim()).filter(Boolean));
  function allowedOrigin(req) {
    const origin = req.headers.origin;
    if (!origin || origins.has(origin)) return true;
    // Razvojni izuzeci važe samo za vezu sa loopback adrese, nikad za javni sajt.
    if (env.NODE_ENV === 'production' || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return false;
    try {
      const url = new URL(origin);
      return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && [String(req.socket.localPort), '5500', '5501'].includes(url.port);
    } catch { return false; }
  }
  // Prosleđeni IP se čita samo kada je neposredni proxy izričito naveden.
  const proxies = new Set((env.TRUSTED_PROXY_IPS || '').split(',').map(s => s.trim()).filter(Boolean));
  const cleanup = setInterval(() => {
    const time = now();
    for (const [ip, value] of buckets) if (value.reset <= time) buckets.delete(ip);
    for (const [key, value] of submissions) if (value.expires <= time && !value.pending) submissions.delete(key);
  }, 60000);
  cleanup.unref();
  function json(res, status, poruka, headers = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
    res.end(JSON.stringify({ poruka }));
  }
  function clientIp(req) {
    const peer = req.socket.remoteAddress || 'unknown';
    if (!proxies.has(peer)) return peer;
    const forwarded = req.headers['x-forwarded-for'];
    // Proxy mora da prepiše/pravilno dopuni X-Forwarded-For; koristimo poslednji hop.
    return typeof forwarded === 'string' ? forwarded.split(',').at(-1).trim() || peer : peer;
  }
  function limit(req, res) {
    const ip = clientIp(req), time = now();
    let bucket = buckets.get(ip);
    if (!bucket || bucket.reset <= time) {
      if (buckets.size >= 10000 && !bucket) { json(res, 503, 'Server je zauzet. Pokušaj kasnije.'); return false; }
      bucket = { count: 0, reset: time + WINDOW }; buckets.set(ip, bucket);
    }
    bucket.count++;
    if (bucket.count > rateLimit) {
      const seconds = Math.max(1, Math.ceil((bucket.reset - time) / 1000));
      json(res, 429, `Previše pokušaja. Pokušaj ponovo za ${Math.ceil(seconds / 60)} min.`, { 'Retry-After': String(seconds) }); return false;
    }
    return true;
  }
  async function api(req, res) {
    const origin = req.headers.origin;
    if (!allowedOrigin(req)) { req.resume(); return json(res, 403, 'Ovaj izvor nije dozvoljen.'); }
    if (req.headers['sec-fetch-site'] === 'cross-site' && !origin) { req.resume(); return json(res, 403, 'Ovaj izvor nije dozvoljen.'); }
    if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type, Idempotency-Key', 'Access-Control-Max-Age': '600' }); return res.end();
    }
    if (req.method !== 'POST') { req.resume(); return json(res, 405, 'Koristi POST zahtev.', { Allow: 'POST, OPTIONS' }); }
    if (!limit(req, res)) { req.resume(); return; }
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) { req.resume(); return json(res, 415, 'Očekuje se JSON zahtev.'); }
    const key = req.headers['idempotency-key'];
    if (typeof key !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) { req.resume(); return json(res, 400, 'Neispravan identifikator prijave.'); }
    const submission = validate(await readJson(req));
    const fingerprint = createHash('sha256').update(JSON.stringify(submission)).digest('hex');
    const existing = submissions.get(key);
    if (existing && existing.expires > now()) {
      if (existing.fingerprint !== fingerprint) return json(res, 409, 'Identifikator je već upotrebljen za druge odgovore.');
      if (existing.pending) return json(res, 409, 'Prijava se već šalje. Sačekaj pa pokušaj ponovo.');
      if (existing.sent) return json(res, 200, 'Prijava je uspešno poslata.');
    }
    if (!existing && submissions.size >= 10000) return json(res, 503, 'Server je zauzet. Pokušaj kasnije.');
    const record = { fingerprint, pending: true, sent: false, expires: now() + 24 * 60 * 60 * 1000 };
    submissions.set(key, record);
    try { await sendEmail(submission, key, env, fetchImpl); record.sent = true; }
    finally { record.pending = false; }
    return json(res, 200, 'Prijava je uspešno poslata.');
  }
  const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.webm': 'video/webm', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf' };
  const publicFiles = new Set(['index.html', 'styles.css', 'script.js', 'upitnik-pc-v2.html', 'upitnik.css', 'upitnik.js', 'upitnik-data.js', 'favicon.ico']);
  async function staticFile(req, res, pathname) {
    if (!['GET', 'HEAD'].includes(req.method)) { req.resume(); return json(res, 405, 'Metoda nije dozvoljena.', { Allow: 'GET, HEAD' }); }
    let relative;
    try { relative = decodeURIComponent(pathname).replace(/^\/+/, '') || 'index.html'; }
    catch { return json(res, 400, 'Neispravna putanja.'); }
    if (relative.includes('\\') || relative.split('/').some(p => p.startsWith('.') || p.includes(':'))) return json(res, 404, 'Stranica nije pronađena.');
    const ext = path.extname(relative).toLowerCase();
    if (!publicFiles.has(relative) && !(/^(images|videos|fonts)\//.test(relative) && mime[ext] && !['.js', '.html', '.css'].includes(ext))) return json(res, 404, 'Stranica nije pronađena.');
    const file = path.resolve(root, relative);
    // Provera realne putanje sprečava i symlink izlaz iz javnog direktorijuma.
    let real;
    try { real = await fs.promises.realpath(file); const base = await fs.promises.realpath(root); if (!real.startsWith(base + path.sep)) return json(res, 404, 'Stranica nije pronađena.'); }
    catch { return json(res, 404, 'Stranica nije pronađena.'); }
    const stat = await fs.promises.stat(real);
    if (!stat.isFile()) return json(res, 404, 'Stranica nije pronađena.');
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream', 'Content-Length': stat.size, 'Cache-Control': 'no-cache' });
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(real); stream.on('error', () => res.destroy()); stream.pipe(res);
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    try {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      if (pathname === '/api/health') {
        if (!allowedOrigin(req)) return json(res, 403, 'Ovaj izvor nije dozvoljen.');
        if (!['GET', 'HEAD'].includes(req.method)) return json(res, 405, 'Koristi GET zahtev.', { Allow: 'GET, HEAD' });
        if (req.headers.origin) { res.setHeader('Access-Control-Allow-Origin', req.headers.origin); res.setHeader('Vary', 'Origin'); }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ service: 'vanja-coaching', version: 2 }));
      }
      else if (pathname === '/api/prijava') await api(req, res);
      else if (pathname.startsWith('/api/')) json(res, 404, 'API ruta nije pronađena.');
      else await staticFile(req, res, pathname);
    } catch (err) {
      if (!err.status) console.error('Neočekivana greška servera:', err.code || err.name);
      if (!res.headersSent && !res.destroyed) json(res, err.status || 500, err.status ? err.message : 'Došlo je do greške. Pokušaj ponovo.');
      else if (!res.destroyed) res.end();
    }
  });
  server.requestTimeout = 20000; server.headersTimeout = 10000; server.keepAliveTimeout = 5000;
  server.on('close', () => clearInterval(cleanup));
  return server;
}

if (require.main === module) {
  const server = createApp();
  const port = Number(process.env.PORT || 3000);
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Sajt: http://localhost:${port}\nUpitnik: http://localhost:${port}/upitnik-pc-v2.html`);
    if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM || !process.env.CONTACT_EMAIL) console.log('Resend nije podešen. Unesi RESEND_API_KEY, RESEND_FROM i CONTACT_EMAIL u .env za slanje prijava.');
  });
  server.on('error', err => { console.error('Server nije pokrenut:', err.code); process.exitCode = 1; });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { server.close(); server.closeIdleConnections(); });
}
module.exports = { createApp, validate, emailContent };
