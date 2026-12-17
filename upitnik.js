'use strict';
(() => {
  const { questions, normalizePhone } = window.UpitnikData;
  const form = document.getElementById('questionnaire');
  const step = document.getElementById('step');
  const error = document.getElementById('error');
  const next = document.getElementById('next');
  const back = document.getElementById('back');
  const forward = document.getElementById('forward');
  const progress = document.getElementById('progress');
  const counter = document.getElementById('counter');
  const answers = {};
  let index = 0, phone = '', busy = false, done = false;
  let requestId = '', lastPayload = '';
  const total = questions.length + 1;
  function updateProgress() {
    progress.value = done ? total : Object.keys(answers).length + (normalizePhone(phone) ? 1 : 0);
  }
  function rememberContact() {
    if (index === questions.length) {
      phone = document.getElementById('phone').value;
      updateProgress();
    }
  }
  function render(focus = true) {
    error.textContent = '';
    counter.textContent = `${String(index + 1).padStart(2, '0')} / 07`;
    back.disabled = index === 0;
    forward.hidden = index === questions.length;
    next.textContent = index === questions.length ? 'Pošalji prijavu →' : 'Nastavi →';
    step.replaceChildren();
    const eyebrow = document.createElement('p'); eyebrow.className = 'eyebrow'; eyebrow.textContent = index === questions.length ? 'POSLEDNJI KORAK · TVOJ KONTAKT' : 'HAJDE DA SE UPOZNAMO';
    const title = document.createElement('h1'); title.id = 'question-title'; title.tabIndex = -1;
    const description = document.createElement('p'); description.className = 'description';
    step.append(eyebrow, title, description);
    if (index < questions.length) {
      const q = questions[index]; title.textContent = q.title; description.textContent = 'Izaberi jedan odgovor koji te najbolje opisuje.';
      const field = document.createElement('fieldset'); field.className = 'choices'; field.setAttribute('aria-labelledby', title.id);
      q.options.forEach((text, n) => {
        const label = document.createElement('label'); label.className = 'choice';
        const input = document.createElement('input'); input.type = 'radio'; input.name = q.id; input.value = String(n); input.checked = answers[q.id] === n;
        const letter = document.createElement('span'); letter.className = 'letter'; letter.textContent = String.fromCharCode(65 + n); letter.setAttribute('aria-hidden', 'true');
        const copy = document.createElement('span'); copy.textContent = text;
        const tick = document.createElement('span'); tick.className = 'tick'; tick.textContent = '✓'; tick.setAttribute('aria-hidden', 'true');
        input.addEventListener('change', () => { answers[q.id] = n; error.textContent = ''; updateProgress(); });
        label.append(input, letter, copy, tick); field.append(label);
      });
      step.append(field);
    } else {
      title.textContent = 'Tvoj prvi korak. Moj sledeći potez.';
      description.textContent = 'Ostavi broj telefona i lično ću ti se javiti putem WhatsApp-a da pričamo o tvojim ciljevima.';
      const label = document.createElement('label'); label.htmlFor = 'phone'; label.className = 'phone-label'; label.textContent = 'Tvoj WhatsApp broj';
      const input = document.createElement('input'); input.id = 'phone'; input.className = 'phone'; input.type = 'tel'; input.autocomplete = 'tel'; input.inputMode = 'tel'; input.placeholder = '+381 64 123 4567'; input.maxLength = 40; input.value = phone; input.required = true; input.setAttribute('aria-describedby', 'phone-help error');
      const help = document.createElement('p'); help.id = 'phone-help'; help.className = 'phone-help'; help.textContent = 'Unesi broj sa pozivnim brojem države, npr. +381 za Srbiju. Broj koristim da ti se javim povodom ove prijave.';
      step.append(label, input, help);
      input.addEventListener('input', rememberContact);
    }
    updateProgress(); if (focus) title.focus({ preventScroll: true });
  }
  function moveBack() { if (busy || done || index === 0) return; rememberContact(); index--; render(); }
  back.addEventListener('click', moveBack);
  forward.addEventListener('click', () => form.requestSubmit());
  document.addEventListener('keydown', (event) => {
    // Enter u polju za unos ne menja pitanje i ne šalje prijavu.
    if (event.key === 'Enter' && !event.target.closest('button,a')) { event.preventDefault(); return; }
    if (busy || done || event.altKey || event.ctrlKey || event.metaKey || event.target.matches('input[type="tel"]')) return;
    if (index < questions.length && /^[a-d]$/i.test(event.key)) {
      const n = event.key.toUpperCase().charCodeAt(0) - 65;
      const input = step.querySelectorAll('input[type="radio"]')[n];
      if (input) { event.preventDefault(); input.click(); input.focus(); }
    }
  });
  async function resolveApi() {
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    // U produkciji API ostaje isključivo na istom domenu. Lokalno podržavamo i VS Code Live Server.
    if (!local) return '/api/prijava';
    const candidates = [location.origin, ...[3000, 3001, 3002].map(port => `http://127.0.0.1:${port}`)];
    for (const origin of new Set(candidates)) {
      try {
        const response = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(1800), cache: 'no-store' });
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) continue;
        const health = await response.json();
        if (health.service === 'vanja-coaching' && health.version === 2) return `${origin}/api/prijava`;
      } catch { /* Sledeći lokalni port; ne šaljemo odgovore tokom provere. */ }
    }
    throw new Error('Bekend nije dostupan. Pokreni ili ponovo pokreni npm.cmd start u folderu sajta, pa pokušaj ponovo. Live Server sam ne može da šalje prijave.');
  }
  form.addEventListener('submit', async (event) => {
    event.preventDefault(); if (busy || done) return;
    if (index < questions.length) {
      if (!Number.isInteger(answers[questions[index].id])) { error.textContent = 'Izaberi odgovor da nastaviš.'; return; }
      index++; render(); return;
    }
    rememberContact();
    const normalized = normalizePhone(phone);
    if (!normalized) { error.textContent = 'Unesi ispravan broj sa pozivnim brojem države, npr. +381 64 123 4567.'; document.getElementById('phone').focus(); return; }
    if (location.protocol === 'file:') { error.textContent = 'Otvori upitnik preko http://localhost:3000 nakon pokretanja servera komandom npm start.'; return; }
    const payload = { answers, phone: normalized, website: document.getElementById('website').value };
    const serialized = JSON.stringify(payload);
    if (serialized !== lastPayload) { requestId = crypto.randomUUID(); lastPayload = serialized; }
    busy = true; next.disabled = true; back.disabled = true; form.setAttribute('aria-busy', 'true'); next.textContent = 'Šaljem prijavu…'; error.textContent = '';
    step.querySelectorAll('input').forEach(input => { input.disabled = true; });
    try {
      const endpoint = await resolveApi();
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestId }, body: serialized, signal: AbortSignal.timeout(25000) });
      if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Adresa za slanje nije vratila API odgovor. Pokreni npm.cmd start i otvori adresu koju server ispiše.');
      const result = await response.json();
      if (!response.ok) throw new Error(result.poruka || 'Prijava nije poslata. Pokušaj ponovo.');
      done = true; step.replaceChildren();
      const icon = document.createElement('div'); icon.className = 'success-icon'; icon.textContent = '✓'; icon.setAttribute('aria-hidden', 'true');
      const title = document.createElement('h1'); title.id = 'question-title'; title.tabIndex = -1; title.textContent = 'Prijava je poslata.';
      const text = document.createElement('p'); text.className = 'description'; text.textContent = 'Hvala ti na poverenju. Lično ću ti se javiti putem WhatsApp-a da dogovorimo sledeći korak. — Vanja';
      const link = document.createElement('a'); link.className = 'primary success-link'; link.href = 'index.html'; link.textContent = 'Nazad na sajt ↗';
      step.append(icon, title, text, link); document.getElementById('actions').hidden = true; document.querySelector('.navigation').hidden = true; counter.textContent = '07 / 07'; updateProgress(); title.focus();
    } catch (err) {
      error.textContent = ['TimeoutError', 'AbortError', 'TypeError', 'SyntaxError'].includes(err.name) ? 'Nismo dobili potvrdu servera. Proveri vezu i pokušaj ponovo; ponovljeni pokušaj iste prijave neće poslati dupli mejl.' : err.message;
    } finally {
      busy = false; form.removeAttribute('aria-busy'); next.disabled = false; back.disabled = false; next.textContent = 'Pošalji prijavu →'; step.querySelectorAll('input').forEach(input => { input.disabled = false; });
    }
  });
  render(false);
})();
