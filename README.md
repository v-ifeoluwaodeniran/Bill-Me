# Bill-Me

A free, no-account invoice and receipt generator. Static React + strict TypeScript,
with no backend, database server, analytics, trackers, payment processing, CDN
assets, or third-party fonts. Documents remain in this browser unless you
explicitly export or share them. No service subscriptions or paid features.

## Run and deploy

Requires Node.js 22.12+ (or a newer supported LTS) and npm:

```sh
npm ci
npm run dev
npm test
npm run build
npm run preview
```

`build` runs ESLint and strict TypeScript before Vite. Development uses Vite's
local development server; offline support is enabled only in production builds.
Use HTTPS in production; WebCrypto and service workers require a secure context
(`localhost` is also supported). Serve from the domain root, not a subdirectory.

**Cloudflare Pages (preferred):** connect this repository, set build command
`npm run build` and output directory `dist`. Select a supported Node version.
No Functions or server bindings are needed.

**Netlify:** use the same build command and publish directory `dist`. No
functions, forms, redirects, or server database are needed.

Do **not** use GitHub Pages: it cannot apply the required custom response headers.
Both supported hosts consume `public/_headers`, copied to `dist/_headers`.
Verify the deployed document response with `curl -I https://YOUR-DOMAIN/`,
including CSP and `Referrer-Policy: no-referrer`. Vite's development and preview
servers do not apply the hosting `_headers` file. Test the deployed site with CSP
enabled before release.

**Before publishing:** change `ABUSE_EMAIL` in `src/config.ts` from the placeholder
to a monitored abuse mailbox, verify your HTTPS/security headers, and establish
an abuse-response policy. The mailbox is a contact mechanism, not automated
moderation. Review HSTS `includeSubDomains; preload` before enabling it on a
domain with existing subdomains. A preload directive is not a preload submission.

## Architecture

```text
src/
  App.tsx, Editor.tsx, Settings.tsx   dashboard, editing, sharing and local settings
  Preview.tsx                       safe React document renderer
  model.ts                          strict Zod schemas and defaults
  money.ts                          integer/BigInt minor-unit math
  crypto.ts                         canonicalization, signatures, bounded links, encryption
  storage.ts                        IndexedDB and optional encrypted app data
  document-layout.ts, exports.ts     shared template data, drawn PDFs, CSV, logo sanitation
  assets/                           bundled PDF font and its license
  *.test.ts                         critical-logic tests
  styles.css                        responsive UI, templates and print fallback
public/
  _headers                          Cloudflare Pages / Netlify security headers
  manifest.webmanifest, icon*        installable app assets
vite.config.ts                      generates versioned, precaching service worker
eslint.config.js                    prohibits unsafe code/HTML APIs
```

Everything is rendered as text by React. No HTML parsing or HTML-to-PDF plugin is
used. jsPDF draws text, images, lines and template borders programmatically.
Minimal, Classic and Modern share the same field/total model and three fixed,
high-contrast accent palettes across preview, public view, PDF and print. The PDF
is paginated and includes the fingerprint on every page. PDFs are explicitly
unsigned: verify the original signed share link, not a fingerprint printed in a
file. PDF export is disabled for shares with invalid or missing signatures.
Print uses the browser
renderer and can provide better coverage for scripts not supported by the bundled
DejaVu Sans font; use **Print → Save as PDF** for those languages. Layouts are
medium-specific, not pixel-identical. Uploaded logos are decoded, resized and
re-encoded to a raster PNG, with metadata stripped. To bound decoder memory,
source logos additionally must be at most 4096 pixels per side and four million
pixels in total; oversized images should be resized before upload.

## Workflows and backups

1. In Settings, save a business profile and invoice/receipt prefixes.
2. Create an invoice, enter customer and items, and save it locally.
3. Mark it Sent when appropriate. Record one or more payments to create receipts.
   Payments are records entered by the sender, **not** proof a bank settled funds.
4. Download a PDF, print, copy a signed link, or deliberately open a prefilled
   email/WhatsApp message. Bill-Me itself sends no email or messages.
5. Use JSON export regularly. JSON backups contain private business/customer
   data **in plaintext**; store them securely. CSV also contains private data.
6. To restore, select a JSON file (maximum 5 MiB), review the preview, and confirm
   replacement. Strict validation and money checks reject malformed imports.
   Import replaces documents/settings, not the browser's signing identity.

The ISO 4217 allow-list is deliberately limited to the supported currencies in
`model.ts`; it is not the entire ISO registry. Zero-, two-, and three-decimal
currencies are supported. Quantity supports up to three decimal places. Tax and
percentage discounts support basis-point precision (0.01%). Money is stored in
integer minor units; BigInt intermediates prevent floating-point arithmetic
errors. Half-up rounding is deterministic. Fixed discounts apply before tax;
line tax is applied after proportional discount allocation, document tax is
additional, and shipping is untaxed. Unsafe aggregate totals and overpayments are
rejected. Summaries keep currencies separate; no FX conversion is performed.
Confirm these tax rules fit your jurisdiction.

### Signing keys and fingerprints

First local use generates an ECDSA P-256 key pair with WebCrypto. The private key
is stored as a **non-extractable CryptoKey** in IndexedDB. Share links contain the
canonical document payload, signature, and public JWK. A valid signature means
**Unmodified since issued**, not verified, official, or trusted.

The fingerprint is the first eight bytes of SHA-256 over the canonical public
JWK, formatted `XXXX-XXXX-XXXX-XXXX`. Give customers your fingerprint via an
independent, trusted channel (for example in person or via an already known
telephone number). A matching fingerprint is useful only if its source is
trusted. The Verify page compares a pasted link with local document numbers and
content hashes; it is not a global business registry.

**Explicit safe alternative to private-key migration:** WebCrypto prohibits
exporting a non-extractable private key. Bill-Me does not retain an extractable
copy, seed, recovery secret or hidden private JWK. Settings can export an
AES-GCM-encrypted **public identity** file, but this is NOT a private-key backup
and cannot restore signing ability. Existing signatures remain verifiable from
their links after key loss. Moving browsers, deleting all data, or losing browser
storage requires a new key and communicating a new fingerprint. Data backups do
not migrate keys. This deliberately favors non-extractability over private-key
migration; the two requirements cannot both be met for the same WebCrypto key
without retaining additional exportable private material.

### Passphrases and local app lock

Optional shared-link encryption uses AES-256-GCM and PBKDF2-SHA256 with 600,000
iterations, a random 16-byte salt, and random 12-byte IV. Send the passphrase
through a **separate channel**, not alongside the link. There is no recovery.
Use a strong, unique passphrase: PBKDF2 only slows offline guessing.

The optional local lock encrypts saved documents and settings with the same
parameters. It drops its in-memory encryption key and document UI after the
configured inactivity interval. Browser timers may be delayed when suspended.
The signing CryptoKey remains non-extractable in IndexedDB, outside this
JSON-data encryption envelope: non-extractable CryptoKeys cannot be serialized
and wrapped by this data lock. This is not protection from malicious same-origin
JavaScript, browser extensions, browser/profile compromise, screenshots, already
downloaded files, or data while unlocked. Close the app on shared computers.

Delete all data requires confirmation, clears IndexedDB, clears caches and
unregisters service workers. It cannot revoke previously shared links or delete
exported files, browser history, recipients' copies, or OS backups.

## Security checklist and threat model

| Threat / requirement | Mitigation and boundary |
| --- | --- |
| Sender impersonation / phishing | Persistent non-dismissible public warning; no badges; full HTTPS-only website URLs; payment instructions never linkified; configurable report-abuse mailto; no payment processing |
| Document tampering | Stable, whitespace-free, recursively key-sorted JSON; ECDSA verification before displaying integrity state; invalid/missing signature gets a prominent red warning; safe document data is still schema validated |
| Attacker substitutes both key and content | Signature is integrity, **not identity**; fingerprint must be checked independently; no claim of authentication from a self-signed key |
| Shared URLs leak sensitive data | Hash only (`#d=`), never query parameters; no-referrer; noindex,nofollow; optional authenticated encryption; customer must consciously share |
| Compression/resource exhaustion | 100 KiB compressed hash cap and bounded decompression to 300 KiB before JSON parse; strict schema, 200-item / 100-payment caps; 5 MiB JSON import limit |
| Malicious JSON/forms | Unknown keys rejected by strict Zod schemas, bounded strings, dates, allow-listed currencies, finite non-negative numbers, checked aggregate totals |
| XSS / unsafe APIs | React text rendering; ESLint forbids `innerHTML`, `dangerouslySetInnerHTML`, `eval`, `new Function`, string timers and related HTML sinks; build fails on violations; CSP includes Trusted Types script enforcement |
| Malicious logo | PNG/JPEG/WebP magic bytes, no SVG, maximum 1 MiB upload; canvas re-encoding and maximum 300×300 output; logo references limited to raster data URLs |
| Spreadsheet formulas | CSV cells beginning `=`, `+`, `-`, `@`, tab or carriage return receive an apostrophe; CSV quotes escaped |
| Opener/referrer abuse | External web links open separately with `noopener noreferrer nofollow`; no-referrer response policy |
| Data loss / browser eviction | First-run local-only warning, JSON export/import, explicit confirmation before replacement/deletion |
| Passive network tracking | No analytics, external fetches, third-party fonts or CDN assets; service worker precaches first-party app assets for subsequent offline use |
| Browser feature abuse | Restrictive CSP, nosniff, Permissions-Policy, COOP, CORP, HSTS, no frames/objects/base URLs |

Tests cover integer math/rounding, validation boundaries, canonicalization,
signing and tamper detection, bounded hash decompression, encryption, and CSV
escaping. They do not constitute an independent security audit.
Downloads are re-wrapped as inert `application/octet-stream` attachments rather
than navigable HTML, including when the input is already a Blob.

## Dependencies and justification

Runtime:

- **React / react-dom:** accessible, declarative UI with escaped text rendering.
- **Zod:** one strict validation boundary for forms, storage, imports and shares.
- **idb-keyval:** small IndexedDB wrapper supporting structured-cloned CryptoKeys.
- **jsPDF:** client-side PDF drawing; its HTML entry points are never called.
  jsPDF declares optional HTML-related dependencies upstream, but Bill-Me does
  not use `html2canvas`, `html()`, or any HTML-to-PDF integration.
- **lz-string:** compact URL-safe document compression; decoding is bounded
  rather than using the library's unbounded decoder on untrusted input.

Development: **Vite** bundles local assets and generates the offline worker;
**TypeScript** checks strict types; **ESLint + typescript-eslint** enforce safety;
**Vitest** runs critical-logic tests; **React type packages** provide compile-time
definitions; **Node type definitions** cover build-time asset hashing. No
dependency provides analytics or server communication.
The locally bundled DejaVu Sans font's license is in `src/assets/FONT-LICENSE`.

## Remaining risks and non-goals

- No identity/business verification, settlement verification, escrow, payment
  collection, fraud guarantee, business registry, tax advice or legal compliance
  certification. A receipt is a sender assertion.
- Shared links are self-contained: no expiration, revocation, live updates,
  password reset, server moderation or global abuse takedown. Deleting a local
  document does not delete a link. Anyone with an unencrypted link can read it.
  A forged document signed with an attacker's own key still has a valid signature.
- Link lengths can exceed messaging/email limits, particularly with logos.
  Choose PDF/manual sending when a recipient's channel truncates a link.
- Browser storage can be evicted. Backups are the user's responsibility.
  Concurrent editing in multiple tabs is not a supported collaborative workflow;
  use one editing tab to avoid last-write-wins conflicts.
- Browser extensions, compromised hosts/dependencies, malicious same-origin
  scripts and compromised devices remain outside the trust boundary. Security
  headers must actually be served by the deployment host.
- Font coverage, image decoders, browser print layouts and offline installation
  vary by browser. Use print fallback for unsupported PDF glyphs.
- Host access logs, browser-controlled update checks, and deliberately opened
  email/WhatsApp/website links are outside app-runtime privacy guarantees.
  Share hashes are not sent in HTTP requests, but can remain in browser history,
  clipboard, messaging systems, synced browser data, and screenshots.
