# Vanja — sajt i upitnik

Potreban je Node.js 22.9 ili noviji (preporuka: Node 24). Nema npm zavisnosti niti baze.

## Lokalno

1. Otvori terminal u ovom folderu.
2. Kopiraj `.env.example` u `.env`.
3. Unesi `RESEND_API_KEY`, `RESEND_FROM` i `CONTACT_EMAIL` u `.env`.
4. Pokreni `npm.cmd start`.
5. Otvori http://localhost:3000/upitnik-pc-v2.html ili početnu na http://localhost:3000.

Za pregled dizajna ključ nije potreban. Dok Resend nije podešen, server na slanje vraća 503, a forma ostaje popunjena i prikazuje grešku. Nikada ne prikazuje uspeh bez potvrde Resend API-ja. Uspeh znači da je Resend prihvatio mejl; ne garantuje dostavu u inbox.

Upitnik šalje šest odgovora, broj telefona sa međunarodnim prefiksom na `POST /api/prijava`. Trener dobija mejl sa svim odgovorima i linkom za WhatsApp. WhatsApp poruka se ne šalje automatski. Broj telefona se proverava po formatu; vlasništvo i postojanje WhatsApp naloga se ne proveravaju.

Na stranici se odgovori čuvaju samo u memoriji do osvežavanja. Server ne čuva prijave u bazi ili fajlovima, već ih šalje kroz Resend na podešeni mejl. Privremeno drži brojače po IP-u i heševe za ponovljene pokušaje. Sadržaj prijava i telefoni se ne ispisuju u server log. Mejlovi ostaju kod mejl provajdera/primaoca.

## Resend

- Ključ ostaje samo u `.env`, na serveru.
- `RESEND_FROM`: koristi adresu sa domena verifikovanog u Resendu.
- `CONTACT_EMAIL`: stvarni primalac prijava. Nije unapred upisana tuđa adresa.
- Test pošiljalac `onboarding@resend.dev` ima Resend ograničenja primaoca; za javni sajt koristi verifikovan domen.
- Dokumentacija: https://resend.com/docs/api-reference/emails/send-email
- Dupli pokušaji koriste isti idempotency ključ: https://resend.com/docs/dashboard/emails/idempotency-keys

## Zaštite i hosting

- Najviše 5 POST pokušaja po IP adresi u 15 minuta (uključujući nevalidne prijave); odgovor 429 uključuje Retry-After.
- JSON do 8 KiB, provereni odgovori i kontakt, honeypot protiv jednostavnih botova.
- Dozvoljeni origin-i su eksplicitni. CORS sam po sebi ne zaustavlja direktne HTTP klijente.
- Klijent blokira dupli klik, a server i Resend koriste idempotency ključ. Ponovni pokušaj iste prijave u istoj sesiji ne šalje novi mejl; Resend čuva ključeve 24 sata.
- Brojači su u memoriji jedne Node instance i resetuju se restartom. Za više instanci ili serverless okruženje potreban je zajednički limiter kod hosting provajdera/edge proxy-ja. Ovo nije garancija jedne prijave po osobi niti potpuna zaštita od distribuiranog spama.
- `TRUSTED_PROXY_IPS` ostavi prazno pri lokalnom radu. Iza proxy-ja unesi tačnu adresu neposrednog proxy-ja (npr. `127.0.0.1,::1,::ffff:127.0.0.1` za lokalni proxy). Proxy mora pravilno postaviti X-Forwarded-For; nikada ne veruj proizvoljnom zaglavlju posetioca.
- Produkcija zahteva Node hosting i HTTPS; običan statički hosting/GitHub Pages ne izvršava ovaj bekend. Frontend koristi relativan `/api/prijava`, pa i sajt i API treba da budu na istom domenu.
- Postavi `ALLOWED_ORIGINS=https://tvoj-domen.rs` (dodaj i www varijantu ako se koristi). Port i HOST zavise od hostinga.
- Server dozvoljava samo javne fajlove sajta i medije; `.env`, server kod i testovi nisu javno dostupni.

## Provere

`npm test` proverava validaciju, rate limiting, nedozvoljene izvore, ograničenje tela, zaštitu privatnih fajlova, uspeh/neuspeh slanja i ponovljene pokušaje. Testovi koriste lažni Resend odgovor i ne šalju stvarne mejlove.

Prvobitni upitnik je sačuvan kao `work/upitnik-original.html` u Codex radnom prostoru, van javnih fajlova sajta. Početni `index.html`, `styles.css` i `script.js` nisu menjani.

## Live Server i lokalni portovi

Forma može da se otvori i preko VS Code Live Servera (5500/5501), ali Node bekend mora posebno da radi. Forma automatski traži novu verziju bekenda na istoj adresi i lokalnim portovima 3000, 3001, 3002. Lokalni CORS izuzeci važe samo za loopback vezu van produkcije. U produkciji API ostaje na istom domenu.

Posle izmene server.js zaustavi stari proces sa Ctrl+C i pokreni `npm.cmd start` ponovo. Ako je 3000 zauzet, u PowerShell-u pokreni `$env:PORT="3001"` pa `npm.cmd start`. Nije potrebno ručno menjati ALLOWED_ORIGINS za lokalni port koji server koristi.

Enter u poljima ne šalje prijavu i ne prelazi na sledeće pitanje. Za slanje i nastavak koriste se dugmad. Završni checkbox je uklonjen; mejl ne sadrži tvrdnju o saglasnosti.
