'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createApp, validate } = require('./server');
const { normalizePhone } = require('./upitnik-data');

function payload() { return { answers: { cilj: 0, pokusaji: 1, iskustvo: 2, prepreka: 0, motivacija: 3, ozbiljnost: 1 }, phone: '+381 64 123 4567', website: '' }; }
const configured = { RESEND_API_KEY: 'test-only', RESEND_FROM: 'test@example.com', CONTACT_EMAIL: 'coach@example.com' };
async function fixture(t, options = {}) {
  const server = createApp(options);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body = payload(), headers = {}, raw = false) => fetch(base + '/api/prijava', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID(), ...headers }, body: raw ? body : JSON.stringify(body) });
  return { base, post };
}
test('Provera svih odgovora i telefona bez checkboxa', () => {
  assert.equal(validate(payload()).phone, '+381641234567');
  assert.equal(normalizePhone('00381 (64) 123-4567'), '+381641234567');
  for (const phone of ['0641234567', '+00012345678', '+381abc123', '+381\n<script>', '++381641234567']) assert.equal(normalizePhone(phone), null);
  for (const body of [null, [], 'text', {}, { ...payload(), website: 'bot' }, { ...payload(), answers: { ...payload().answers, cilj: '0' } }, { ...payload(), answers: { ...payload().answers, iskustvo: 99 } }]) assert.throws(() => validate(body), { status: 400 });
});
test('Prava putanja slanja i sprečavanje duplikata', async t => {
  const calls = [];
  const { post } = await fixture(t, { env: configured, fetchImpl: async (url, options) => { calls.push({ url, options }); return Response.json({ id: 'fake-email-id' }); } });
  const key = randomUUID();
  assert.equal((await post(payload(), { 'Idempotency-Key': key })).status, 200);
  assert.equal((await post(payload(), { 'Idempotency-Key': key })).status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].options.headers['Idempotency-Key'], `coaching/${key}`);
  const email = JSON.parse(calls[0].options.body);
  assert.equal(email.to, 'coach@example.com');
  assert.match(email.html, /https:\/\/wa.me\/381641234567/);
  assert.match(email.text, /Konačno sam spreman/);
  assert.doesNotMatch(email.text + email.html, /Saglasnost/);
  assert.equal((await post({ ...payload(), phone: '+385911234567' }, { 'Idempotency-Key': key })).status, 409);
});
test('Resend neuspeh i prekid veze ne daju lažni uspeh; retry zadržava ključ', async t => {
  let attempt = 0;
  const { post } = await fixture(t, { env: configured, fetchImpl: async () => { attempt++; if (attempt === 1) throw new Error('network'); if (attempt === 2) return Response.json({}, { status: 401 }); return Response.json({ id: 'ok' }); } });
  const key = randomUUID();
  assert.equal((await post(payload(), { 'Idempotency-Key': key })).status, 502);
  assert.equal((await post(payload(), { 'Idempotency-Key': key })).status, 502);
  assert.equal((await post(payload(), { 'Idempotency-Key': key })).status, 200);
});
test('Konkurentna prijava se šalje samo jednom', async t => {
  let release, started;
  const hasStarted = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  const { post } = await fixture(t, { env: configured, fetchImpl: async () => { started(); await gate; return Response.json({ id: 'ok' }); } });
  const key = randomUUID(); const first = post(payload(), { 'Idempotency-Key': key }); await hasStarted;
  assert.equal((await post(payload(), { 'Idempotency-Key': key })).status, 409);
  release(); assert.equal((await first).status, 200);
});
test('Resend ograničenje test primaoca ima jasan razlog umesto generičke greške', async t => {
  const rejection = async () => Response.json({ name: 'validation_error', message: 'You can only send testing emails to your own email address (owner@example.com).' }, { status: 403 });
  const local = await fixture(t, { env: configured, fetchImpl: rejection });
  const response = await local.post(); assert.equal(response.status, 503); assert.match((await response.json()).poruka, /Verifikuj domen/);
  const production = await fixture(t, { env: { ...configured, NODE_ENV: 'production' }, fetchImpl: rejection });
  const publicResponse = await production.post(); assert.equal(publicResponse.status, 503); assert.doesNotMatch((await publicResponse.json()).poruka, /Resend|owner@example/);
});
test('Nepodešen Resend je 503', async t => {
  const { post } = await fixture(t, { env: {}, fetchImpl: () => { throw Error('Ne sme biti pozvano'); } });
  assert.equal((await post()).status, 503);
});
test('Neispravan JSON, null, tip sadržaja, identifikator i limit tela', async t => {
  const { post } = await fixture(t, { rateLimit: 20, env: {} });
  assert.equal((await post('{', {}, true)).status, 400);
  assert.equal((await post(null)).status, 400);
  assert.equal((await post(payload(), { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post(payload(), { 'Idempotency-Key': 'wrong' })).status, 400);
  assert.equal((await post(' '.repeat(8193), {}, true)).status, 413);
});
test('Rate limit ignoriše lažni X-Forwarded-For i obnavlja se nakon isteka', async t => {
  let time = 100000;
  const { post } = await fixture(t, { env: {}, rateLimit: 2, now: () => time });
  assert.equal((await post(payload(), { 'X-Forwarded-For': '1.1.1.1' })).status, 503);
  assert.equal((await post(payload(), { 'X-Forwarded-For': '2.2.2.2' })).status, 503);
  const limited = await post(); assert.equal(limited.status, 429); assert.equal(limited.headers.get('retry-after'), '900');
  time += 900001;
  assert.equal((await post()).status, 503);
});
test('Origin, preflight, metode, privatni fajlovi i javni fajlovi', async t => {
  const { base, post } = await fixture(t, { env: {} });
  assert.equal((await post(payload(), { Origin: 'https://evil.example' })).status, 403);
  const preflight = await fetch(base + '/api/prijava', { method: 'OPTIONS', headers: { Origin: 'http://localhost:3000' } });
  assert.equal(preflight.status, 204); assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://localhost:3000');
  assert.equal((await fetch(base + '/api/prijava')).status, 405);
  for (const file of ['.env', 'server.js', 'package.json', 'server.test.js', 'missing', 'images/../server.js', 'images/%2e%2e%5cserver.js']) assert.equal((await fetch(base + '/' + file)).status, 404, file);
  const html = await fetch(base + '/upitnik-pc-v2.html'); assert.equal(html.status, 200); assert.match(await html.text(), /Tvoj prvi korak/);
  const js = await fetch(base + '/upitnik.js'); assert.equal(js.status, 200); assert.match(js.headers.get('content-type'), /javascript/);
});
test('Live Server na 5500 pronalazi bekend i šalje prijavu uz CORS', async t => {
  const { base, post } = await fixture(t, { env: configured, fetchImpl: async () => Response.json({ id: 'local-test' }) });
  const origin = 'http://127.0.0.1:5500';
  const health = await fetch(base + '/api/health', { headers: { Origin: origin } });
  assert.equal(health.status, 200); assert.equal(health.headers.get('access-control-allow-origin'), origin);
  assert.deepEqual(await health.json(), { service: 'vanja-coaching', version: 2 });
  const response = await post(payload(), { Origin: origin });
  assert.equal(response.status, 200); assert.equal(response.headers.get('access-control-allow-origin'), origin);
  const html = await fetch(base + '/upitnik-pc-v2.html'); assert.doesNotMatch(await html.text(), /ili pritisni|keyboard-hint/);
});
test('Produkcija ne prihvata razvojne CORS izuzetke', async t => {
  const { base, post } = await fixture(t, { env: { NODE_ENV: 'production' } });
  const headers = { Origin: 'http://127.0.0.1:5500' };
  assert.equal((await fetch(base + '/api/health', { headers })).status, 403);
  assert.equal((await post(payload(), headers)).status, 403);
});
