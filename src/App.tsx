import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ABUSE_EMAIL, APP_NAME, TRUST_WARNING } from './config'
import { defaultSettings, newInvoice, paymentSchema, today } from './model'
import type { Backup, Document as InvoiceDocument, Invoice, Payment } from './model'
import { currencyDigits, formatMoney, moneyInput, parseMoney, status, totals } from './money'
import { contentHash, createShare, getSigningIdentity, isEncryptedShare, readShare, rotateSigningIdentity } from './crypto'
import { deleteAllData, disableLock, enableLock, isLocked, isLockEnabled, loadData, lock, saveData } from './storage'
import { downloadPdf, downloadFile, exportCsv } from './exports'
import { Editor } from './Editor'
import { Settings, validateBackup } from './Settings'
import { DocumentPreview } from './Preview'

const freshBackup = (): Backup => ({ version: 1, invoices: [], settings: structuredClone(defaultSettings) })
const friendlyErrors = new Set([
  'Receipt payment not found.',
  'Payment cannot exceed the outstanding balance.',
  'Paste a full document URL.',
  'This document has been modified or is not authentic. Do not rely on it.',
  'Signature is valid, but this document number is not in your local records.',
  'Signature is valid, but content does not match your local document.',
  'Workspace locked. Unlock to continue.',
  'Unlock the workspace first.',
  'Currency cannot change after a payment.',
  'Invoice no longer exists.',
  'Document numbers and identifiers must be unique.',
])
const errorMessage = (error: unknown) => {
  if (error instanceof Error && friendlyErrors.has(error.message)) return error.message
  if (error instanceof Error && /too large|beyond limit/i.test(error.message)) return 'This document or backup is too large. Reduce the logo or content size and try again.'
  return 'Unable to complete this action. Check your fields, amounts, passphrase and browser storage, then try again.'
}

function formatSummaryMoney(amount: bigint, currency: string) {
  const digits = currencyDigits(currency)
  const scale = 10n ** BigInt(digits)
  const fraction = String(amount % scale).padStart(digits, '0')
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).formatToParts(amount / scale)
    .map(part => part.type === 'fraction' ? fraction : part.value).join('')
}

export function snapshot(invoice: Invoice, paymentId: string | null = null): InvoiceDocument {
  const copy = structuredClone(invoice)
  if (paymentId !== null) {
    const index = copy.payments.findIndex(payment => payment.id === paymentId)
    if (index < 0) throw new Error('Receipt payment not found.')
    copy.payments = copy.payments.slice(0, index + 1)
  }
  totals(copy, paymentId)
  return { version: 1, invoice: copy, paymentId }
}

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const container = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const prior = document.activeElement as HTMLElement | null
    const dialog = container.current
    dialog?.showModal()
    return () => { dialog?.close(); prior?.focus() }
  }, [])
  return <dialog ref={container} className="modal" aria-labelledby="modal-title"
    onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => {
      if (event.target !== event.currentTarget) return
      const bounds = event.currentTarget.getBoundingClientRect()
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose()
    }}>
      <div className="section-heading"><h2 id="modal-title">{title}</h2><button type="button" aria-label="Close dialog" onClick={onClose}>×</button></div>
      {children}
  </dialog>
}

function PaymentForm({ invoice, receiptNumber, onSave, onClose }: {
  invoice: Invoice; receiptNumber: string; onSave: (payment: Payment) => Promise<void>; onClose: () => void
}) {
  const balance = totals(invoice).balance
  const [amount, setAmount] = useState(moneyInput(balance, invoice.currency))
  const [date, setDate] = useState(today())
  const [method, setMethod] = useState<Payment['method']>('bank transfer')
  const [reference, setReference] = useState('')
  const [number, setNumber] = useState(receiptNumber)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      const minorAmount = parseMoney(amount, invoice.currency)
      if (minorAmount > balance) throw new Error('Payment cannot exceed the outstanding balance.')
      const payment = paymentSchema.parse({ id: crypto.randomUUID(), receiptNumber: number, date, method, reference, amount: minorAmount })
      await onSave(payment)
    } catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }
  return <Modal title="Record a payment" onClose={onClose}>
    <p>{invoice.number} · Outstanding <strong>{formatMoney(balance, invoice.currency)}</strong></p>
    <p>Record a full or partial payment you have received. Bill-Me does not process payments.</p>
    <form onSubmit={submit}>
      <label>Receipt number<input required maxLength={200} value={number} onChange={e => setNumber(e.target.value)} /></label>
      <label>Amount received ({invoice.currency})<input required inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
      <label>Payment date<input required type="date" min="2000-01-01" max="2100-12-31" value={date} onChange={e => setDate(e.target.value)} /></label>
      <label>Payment method<select value={method} onChange={e => setMethod(e.target.value as Payment['method'])}>{['cash', 'bank transfer', 'card', 'mobile money', 'other'].map(value => <option key={value}>{value}</option>)}</select></label>
      <label>Reference<input maxLength={200} value={reference} onChange={e => setReference(e.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="button-row"><button className="primary" disabled={busy} type="submit">{busy ? 'Recording…' : 'Record payment & create receipt'}</button><button disabled={busy} type="button" onClick={onClose}>Cancel</button></div>
    </form>
  </Modal>
}

function ShareForm({ document: doc, onClose }: { document: InvoiceDocument; onClose: () => void }) {
  const [encrypted, setEncrypted] = useState(false)
  const [passphrase, setPassphrase] = useState('')
  const [url, setUrl] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const number = doc.paymentId ? doc.invoice.payments.find(p => p.id === doc.paymentId)?.receiptNumber : doc.invoice.number
  const text = `Here is ${number}: ${url}`
  async function generate(event: FormEvent) {
    event.preventDefault(); setError(''); setBusy(true); setMessage('')
    try { setUrl(await createShare(doc, encrypted ? passphrase : undefined)); setPassphrase('') }
    catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }
  async function copy() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable')
      await navigator.clipboard.writeText(url)
      setMessage('Link copied.')
    } catch { setMessage('Clipboard unavailable. Select and copy the link below manually.') }
  }
  const phone = doc.invoice.customer.phone.replace(/\D/g, '')
  return <Modal title="Share a signed document" onClose={onClose}>
    <p>The document lives in the link, not on a server. Anyone with an unencrypted link can read it. A signature verifies integrity, not identity.</p>
    <form onSubmit={generate}>
      <label className="checkbox-label"><input type="checkbox" checked={encrypted} onChange={e => { setEncrypted(e.target.checked); setUrl(''); setPassphrase('') }} /> Protect link with a passphrase</label>
      {encrypted && <label>Link passphrase<input required type="password" minLength={10} autoComplete="new-password" value={passphrase} onChange={e => { setPassphrase(e.target.value); setUrl('') }} /></label>}
      {encrypted && <p>Send the passphrase separately through a different channel. It is never included in the link.</p>}
      <button className="primary" disabled={busy} type="submit">{busy ? 'Signing…' : 'Create share link'}</button>
    </form>
    {url && <div className="share-result">
      <label>Signed share URL<textarea readOnly value={url} onFocus={e => e.target.select()} rows={4} /></label>
      <div className="button-row"><button onClick={() => void copy()}>Copy link</button>
        <a className="button" target="_blank" rel="noopener noreferrer nofollow" href={`mailto:${encodeURIComponent(doc.invoice.customer.email)}?subject=${encodeURIComponent(`${APP_NAME} ${number}`)}&body=${encodeURIComponent(text)}`}>Send by email</a>
        {phone.length >= 7 && phone.length <= 15 && <a className="button" target="_blank" rel="noopener noreferrer nofollow" href={`https://wa.me/${phone}?text=${encodeURIComponent(text)}`}>Send via WhatsApp</a>}
      </div>
      <p>Sending opens your chosen app only when you select a link. Long document URLs may exceed messaging limits; download a PDF if needed.</p>
    </div>}
    {message && <p role="status">{message}</p>}{error && <p className="error" role="alert">{error}</p>}
  </Modal>
}

function VerifyForm({ backup, onClose }: { backup: Backup; onClose: () => void }) {
  const [url, setUrl] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [result, setResult] = useState('')
  const [valid, setValid] = useState(false)
  const [busy, setBusy] = useState(false)
  return <Modal title="Verify a pasted document link" onClose={onClose}>
    <p>Compare the signature, document number and exact content hash with your local record. This does not verify a business identity.</p>
    <form onSubmit={event => {
      event.preventDefault(); setBusy(true); setResult('')
      void (async () => {
        try {
          const parsedUrl = new URL(url)
          if (!['https:', 'http:'].includes(parsedUrl.protocol)) throw new Error('Paste a full document URL.')
          const read = await readShare(parsedUrl.hash, passphrase || undefined)
          if (!read.valid) throw new Error('This document has been modified or is not authentic. Do not rely on it.')
          const remote = read.document
          const receipt = remote.paymentId ? remote.invoice.payments.find(p => p.id === remote.paymentId) : null
          const localInvoice = backup.invoices.find(invoice => remote.paymentId
            ? invoice.payments.some(payment => payment.receiptNumber === receipt?.receiptNumber)
            : invoice.number === remote.invoice.number)
          if (!localInvoice) throw new Error('Signature is valid, but this document number is not in your local records.')
          const localPayment = remote.paymentId ? localInvoice.payments.find(payment => payment.receiptNumber === receipt?.receiptNumber) : null
          const local = snapshot(localInvoice, localPayment?.id ?? null)
          if (await contentHash(local) !== await contentHash(remote)) throw new Error('Signature is valid, but content does not match your local document.')
          setValid(true); setResult('Valid signature. Document number and content hash exactly match your local record. This confirms integrity, not identity.')
        } catch (error) { setValid(false); setResult(errorMessage(error)) }
        finally { setBusy(false); setPassphrase('') }
      })()
    }}>
      <label>Full share URL<textarea required value={url} onChange={e => setUrl(e.target.value)} /></label>
      <label>Passphrase, if encrypted<input type="password" autoComplete="off" value={passphrase} onChange={e => setPassphrase(e.target.value)} /></label>
      <button disabled={busy} type="submit">{busy ? 'Verifying…' : 'Verify against local record'}</button>
    </form>
    {result && <p role="status" className={valid ? 'success' : 'error'}>{result}</p>}
  </Modal>
}

export default function App() {
  const [backup, setBackup] = useState<Backup | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [locked, setLocked] = useState(false)
  const [lockEnabled, setLockEnabled] = useState(false)
  const [fingerprint, setFingerprint] = useState('')
  const [unlockPhrase, setUnlockPhrase] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [page, setPage] = useState<'dashboard' | 'settings' | 'editor'>('dashboard')
  const [editing, setEditing] = useState<Invoice | null>(null)
  const [selected, setSelected] = useState<InvoiceDocument | null>(null)
  const [paymentInvoice, setPaymentInvoice] = useState<Invoice | null>(null)
  const [shareDocument, setShareDocument] = useState<InvoiceDocument | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [tab, setTab] = useState<'invoices' | 'receipts'>('invoices')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('All statuses')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [hash, setHash] = useState(window.location.hash)
  const [shared, setShared] = useState<{ document: InvoiceDocument; valid: boolean; fingerprint: string } | null>(null)
  const [shareError, setShareError] = useState('')
  const [shareLoading, setShareLoading] = useState(false)
  const [sharedPhrase, setSharedPhrase] = useState('')
  const sharedRequest = useRef(0)
  const persistenceGeneration = useRef(0)

  const clearPrivateState = useCallback(() => {
    setBackup(null); setFingerprint(''); setEditing(null); setSelected(null); setPaymentInvoice(null)
    setShareDocument(null); setVerifying(false); setPage('dashboard'); setSearch(''); setFromDate(''); setToDate('')
    setStatusFilter('All statuses'); setError(''); setMessage(''); setUnlockPhrase('')
  }, [])
  const lockWorkspace = useCallback(() => {
    persistenceGeneration.current++
    lock(); clearPrivateState(); setLocked(true); setBusy(false)
  }, [clearPrivateState])

  useEffect(() => {
    let active = true
    const meta = document.querySelector<HTMLMetaElement>('meta[name="robots"]') ?? document.createElement('meta')
    meta.name = 'robots'; meta.content = 'noindex, nofollow'; document.head.appendChild(meta)
    void (async () => {
      try {
        const inaccessible = await isLocked()
        const enabled = await isLockEnabled()
        if (!active) return
        setLocked(inaccessible); setLockEnabled(enabled)
        if (!inaccessible) {
          const saved = validateBackup(await loadData())
          const identity = await getSigningIdentity()
          if (active) { setBackup(saved); setFingerprint(identity.fingerprint) }
        }
      } catch (error) { if (active) setError(errorMessage(error)) }
      finally { if (active) setLoaded(true) }
    })()
    const navigate = () => {
      setHash(window.location.hash); setShared(null); setSharedPhrase(''); setShareError('')
      setSelected(null); setShareDocument(null); setPaymentInvoice(null); setEditing(null); setPage('dashboard')
    }
    window.addEventListener('hashchange', navigate)
    return () => { active = false; window.removeEventListener('hashchange', navigate) }
  }, [])

  const openShare = useCallback(async (fragment: string, passphrase?: string) => {
    const request = ++sharedRequest.current
    setShareLoading(true); setShareError(''); setShared(null)
    try {
      const value = await readShare(fragment, passphrase)
      totals(value.document.invoice, value.document.paymentId)
      if (request === sharedRequest.current) setShared(value)
    } catch (error) { if (request === sharedRequest.current) setShareError(errorMessage(error)) }
    finally { if (request === sharedRequest.current) { setShareLoading(false); setSharedPhrase('') } }
  }, [])
  useEffect(() => {
    sharedRequest.current++
    setShared(null); setShareError(''); setSharedPhrase('')
    if (!hash) { setShareLoading(false); return }
    try { if (!isEncryptedShare(hash)) void openShare(hash) }
    catch (error) { setShareError(errorMessage(error)) }
  }, [hash, openShare])

  useEffect(() => {
    if (!backup || !lockEnabled || locked) return
    let timer: ReturnType<typeof setTimeout>
    const reset = () => { clearTimeout(timer); timer = setTimeout(() => lockWorkspace(), backup.settings.lockMinutes * 60_000) }
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const
    reset()
    events.forEach(event => window.addEventListener(event, reset, { passive: true }))
    return () => { clearTimeout(timer); events.forEach(event => window.removeEventListener(event, reset)) }
  }, [backup, locked, lockEnabled, lockWorkspace])

  async function persist(next: Backup) {
    const generation = persistenceGeneration.current
    const valid = validateBackup(next)
    await saveData(valid)
    if (generation !== persistenceGeneration.current) throw new Error('Workspace locked. Unlock to continue.')
    setBackup(valid)
  }
  async function perform(work: () => Promise<void>, success = '') {
    setBusy(true); setError(''); setMessage('')
    try { await work(); setMessage(success) } catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }
  function edit(invoice: Invoice) { setEditing(structuredClone(invoice)); setSelected(null); setPage('editor'); setError('') }
  function duplicateInvoice(invoice: Invoice) {
    if (!backup) return
    const duplicate = structuredClone(invoice)
    duplicate.id = crypto.randomUUID(); duplicate.number = `${backup.settings.business.invoicePrefix}${String(backup.settings.nextInvoice).padStart(4, '0')}`
    duplicate.payments = []; duplicate.items = duplicate.items.map(item => ({ ...item, id: crypto.randomUUID() })); duplicate.state = 'Draft'
    edit(duplicate)
  }
  function leaveShare() { window.location.hash = ''; setHash('') }
  const currentInvoice = selected && backup?.invoices.find(invoice => invoice.id === selected.invoice.id)
  const currentDoc = currentInvoice && selected ? snapshot(currentInvoice, selected.paymentId) : selected

  async function saveInvoice(invoice: Invoice) {
    if (!backup) throw new Error('Unlock the workspace first.')
    const existing = backup.invoices.find(i => i.id === invoice.id)
    if (backup.invoices.some(i => i.id !== invoice.id && i.number === invoice.number)) throw new Error('Document numbers and identifiers must be unique.')
    if (existing?.payments.length && existing.currency !== invoice.currency) throw new Error('Currency cannot change after a payment.')
    const invoices = existing ? backup.invoices.map(i => i.id === invoice.id ? invoice : i) : [...backup.invoices, invoice]
    const nextInvoice = existing ? backup.settings.nextInvoice : backup.settings.nextInvoice + 1
    await persist({ ...backup, invoices, settings: { ...backup.settings, nextInvoice } })
    setPage('dashboard'); setEditing(null); setSelected(snapshot(invoice)); setMessage('Invoice saved.')
  }
  async function removeInvoice(invoice: Invoice) {
    if (!backup || !window.confirm(`Delete invoice ${invoice.number}${invoice.payments.length ? ' and all linked payments / receipts' : ''}? This cannot be undone.`)) return
    await perform(async () => {
      await persist({ ...backup, invoices: backup.invoices.filter(i => i.id !== invoice.id) })
      setSelected(null)
    }, 'Invoice deleted.')
  }
  async function removePayment(invoice: Invoice, payment: Payment) {
    if (!backup || !window.confirm(`Delete receipt ${payment.receiptNumber} and its linked payment of ${formatMoney(payment.amount, invoice.currency)}? The invoice balance will increase. Later receipt balances will change.`)) return
    await perform(async () => {
      const updated = { ...invoice, payments: invoice.payments.filter(p => p.id !== payment.id) }
      await persist({ ...backup, invoices: backup.invoices.map(i => i.id === invoice.id ? updated : i) })
      setSelected(null)
    }, 'Receipt and linked payment deleted.')
  }

  if (hash) {
    let encryptedShare = false
    try { encryptedShare = isEncryptedShare(hash) } catch { /* The reader will report malformed links. */ }
    return <div className="app shared-app">
      <header className="app-header"><a className="brand" href="#" onClick={leaveShare}>{APP_NAME}<span> / Shared document</span></a><button onClick={leaveShare}>Open my workspace</button></header>
      <main className="main-content">
        <aside className="trust-warning" role="note"><strong>Before you pay</strong><p>{TRUST_WARNING}</p><p>Signatures verify integrity, not the identity of a person or business. Never pay solely because a signature is valid.</p><a target="_blank" rel="noopener noreferrer nofollow" href={`mailto:${ABUSE_EMAIL}?subject=${encodeURIComponent('Report abuse: Bill-Me shared document')}`}>Report abuse</a></aside>
        {shareLoading && <p role="status">Opening shared document…</p>}
        {!shared && encryptedShare && !shareLoading && <form className="unlock-card" onSubmit={event => { event.preventDefault(); void openShare(hash, sharedPhrase) }}>
          <h1>Passphrase-protected document</h1><p>Ask the sender for the passphrase through a separate channel.</p>
          <label>Document passphrase<input required type="password" autoComplete="off" value={sharedPhrase} onChange={e => setSharedPhrase(e.target.value)} /></label>
          <button className="primary" type="submit">Open document</button>
        </form>}
        {shareError && <p className="error" role="alert">Unable to open shared document. {shareError}</p>}
        {shared && <>
          {!shared.valid && <p className="error invalid-signature" role="alert"><strong>This document has been modified or is not authentic. Do not rely on it.</strong></p>}
          {shared.valid && <p className="signature-status" role="status"><strong>Unmodified since issued</strong> · Key fingerprint: {shared.fingerprint}. Sender identity is not verified.</p>}
          {!shared.valid && <p role="status">PDF export is unavailable for documents with an invalid or missing signature.</p>}
          <div className="button-row"><button disabled={busy || !shared.valid} onClick={() => {
            if (!shared.valid) return
            void perform(() => downloadPdf(shared.document, shared.fingerprint))
          }}>Download PDF</button><button onClick={() => window.print()}>Print</button></div>
          {error && <p className="error" role="alert">{error}</p>}
          <DocumentPreview document={shared.document} fingerprint={shared.fingerprint} />
          {shared.document.invoice.business.website && <p>Business website (provided by sender): <a target="_blank" rel="noopener noreferrer nofollow" href={shared.document.invoice.business.website}>{shared.document.invoice.business.website}</a></p>}
          <p className="muted">This shared document is read-only and is never saved to your workspace. Share links are snapshots and cannot be revoked.</p>
        </>}
      </main>
    </div>
  }
  if (!loaded) return <main className="unlock-card"><h1>{APP_NAME}</h1><p role="status">Loading your browser workspace…</p></main>
  if (locked) return <main className="unlock-card">
    <p className="eyebrow">PRIVATE BY DEFAULT</p><h1>Your workspace is locked</h1><p>Enter your local passphrase. There is no passphrase recovery; keep a secure backup.</p>
    <form onSubmit={event => {
      event.preventDefault()
      void perform(async () => {
        const saved = validateBackup(await loadData(unlockPhrase))
        const identity = await getSigningIdentity()
        setBackup(saved); setFingerprint(identity.fingerprint); setLocked(false); setLockEnabled(await isLockEnabled()); setUnlockPhrase('')
      })
    }}>
      <label>Workspace passphrase<input required autoFocus type="password" autoComplete="current-password" value={unlockPhrase} onChange={e => setUnlockPhrase(e.target.value)} /></label>
      <button className="primary" disabled={busy} type="submit">{busy ? 'Unlocking…' : 'Unlock workspace'}</button>
    </form>{error && <p className="error" role="alert">{error}</p>}
    <button className="danger" disabled={busy} onClick={() => {
      if (window.confirm('Permanently erase locked data and signing keys? This cannot be undone.')) void perform(async () => {
        await deleteAllData(); clearPrivateState(); setBackup(freshBackup()); setLocked(false); setLockEnabled(false); setFingerprint((await getSigningIdentity()).fingerprint)
      })
    }}>Delete locked browser data</button>
  </main>
  if (!backup) return <main className="unlock-card"><h1>Workspace unavailable</h1><p className="error" role="alert">{error || 'Unable to read browser storage.'}</p><button onClick={() => window.location.reload()}>Try again</button><p>Existing data has not been overwritten. Check your browser's storage permissions.</p></main>
  if (!backup.settings.noticeAccepted) return <main className="welcome-card">
    <div className="brand">{APP_NAME}</div><p className="eyebrow">YOUR BUSINESS. YOUR BROWSER.</p><h1>Beautiful invoices.<br />No account required.</h1>
    <p>Create invoices and receipts on your device, with no server uploads or payment processing.</p>
    <ul><li><strong>Browser-only storage:</strong> clearing browser data may permanently erase invoices and signing keys.</li><li><strong>Keep backups:</strong> export regularly. JSON and CSV downloads contain plaintext personal data.</li><li><strong>Shared computers:</strong> enable the optional encrypted lock, lock when leaving, and avoid sensitive work on untrusted devices.</li><li><strong>Sharing:</strong> documents are embedded in signed links. Anyone with a link can read it unless you add a passphrase. Signatures check integrity, not business identity.</li></ul>
    <button className="primary" disabled={busy} onClick={() => void perform(() => persist({ ...backup, settings: { ...backup.settings, noticeAccepted: true } }))}>I understand · Start creating</button>
    {error && <p className="error" role="alert">{error}</p>}
  </main>

  const summaries = new Map<string, { outstanding: bigint; overdue: bigint; paid: bigint }>()
  const month = today().slice(0, 7)
  for (const invoice of backup.invoices) {
    const amounts = totals(invoice)
    const summary = summaries.get(invoice.currency) ?? { outstanding: 0n, overdue: 0n, paid: 0n }
    if (invoice.state === 'Sent') {
      summary.outstanding += BigInt(amounts.balance)
      if (invoice.dueDate < today()) summary.overdue += BigInt(amounts.balance)
    }
    summary.paid += invoice.payments.filter(payment => payment.date.startsWith(month)).reduce((sum, payment) => sum + BigInt(payment.amount), 0n)
    summaries.set(invoice.currency, summary)
  }
  if (summaries.size === 0) summaries.set(backup.settings.business.currency, { outstanding: 0n, overdue: 0n, paid: 0n })
  const query = search.toLocaleLowerCase().trim()
  const inDateRange = (date: string) => (!fromDate || date >= fromDate) && (!toDate || date <= toDate)
  const matches = (invoice: Invoice, number: string) => `${number} ${invoice.number} ${invoice.customer.name} ${invoice.customer.email}`.toLocaleLowerCase().includes(query) && (statusFilter === 'All statuses' || status(invoice) === statusFilter)
  const filteredInvoices = backup.invoices.filter(invoice => matches(invoice, invoice.number) && inDateRange(invoice.issueDate)).sort((a, b) => b.issueDate.localeCompare(a.issueDate))
  const filteredReceipts = backup.invoices.flatMap(invoice => invoice.payments.map(payment => ({ invoice, payment }))).filter(({ invoice, payment }) => matches(invoice, payment.receiptNumber) && inDateRange(payment.date)).sort((a, b) => b.payment.date.localeCompare(a.payment.date))
  return <div className="app">
    <header className="app-header">
      <a className="brand" href="#" onClick={event => { event.preventDefault(); setPage('dashboard'); setEditing(null); setSelected(null) }}>{APP_NAME}<span>Invoices, simply.</span></a>
      <nav aria-label="Main navigation"><button aria-current={page === 'dashboard' ? 'page' : undefined} onClick={() => { setPage('dashboard'); setEditing(null); setSelected(null) }}>Documents</button><button aria-current={page === 'settings' ? 'page' : undefined} onClick={() => { setPage('settings'); setEditing(null); setSelected(null) }}>Settings</button>{lockEnabled && <button onClick={lockWorkspace}>Lock</button>}</nav>
    </header>
    <main className="main-content">
      {error && <p role="alert" className="error">{error}</p>}{message && <p role="status" className="success">{message}</p>}
      {page === 'settings' && <Settings backup={backup} fingerprint={fingerprint} lockEnabled={lockEnabled}
        onClose={() => setPage('dashboard')}
        onSave={settings => persist({ ...backup, settings })}
        onImport={imported => persist(imported)}
        onEnableLock={async passphrase => { await enableLock(passphrase, backup); setLockEnabled(true) }}
        onDisableLock={async () => { await disableLock(backup); setLockEnabled(false) }}
        onLock={lockWorkspace}
        onRotateKeys={async () => setFingerprint((await rotateSigningIdentity()).fingerprint)}
        onDelete={async () => { await deleteAllData(); clearPrivateState(); setBackup(freshBackup()); setLockEnabled(false); setFingerprint((await getSigningIdentity()).fingerprint) }}
      />}
      {page === 'editor' && editing && <Editor key={editing.id} invoice={editing} fingerprint={fingerprint} onSave={saveInvoice} onCancel={() => { setPage('dashboard'); setEditing(null) }} />}
      {page === 'dashboard' && <>
        <div className="section-heading"><div><p className="eyebrow">A LITTLE LESS ADMIN</p><h1>Your documents</h1><p className="muted">Everything you need. Nothing you don't.</p></div><button className="primary" disabled={busy} onClick={() => edit(newInvoice(backup.settings))}>＋ New invoice</button></div>
        <section className="summary-grid" aria-label="Financial summary by currency">
          {[...summaries].map(([currency, summary]) => <div className="summary-card" key={currency}><h2>{currency}</h2><dl><div><dt>Outstanding</dt><dd>{formatSummaryMoney(summary.outstanding, currency)}</dd></div><div><dt>Overdue</dt><dd>{formatSummaryMoney(summary.overdue, currency)}</dd></div><div><dt>Paid this month</dt><dd>{formatSummaryMoney(summary.paid, currency)}</dd></div></dl><small>Outstanding excludes drafts. Currencies are never combined.</small></div>)}
        </section>
        <section className="documents-section" aria-labelledby="documents-title">
          <div className="section-heading"><div className="button-row" role="group" aria-label="Document type"><button id="documents-title" aria-pressed={tab === 'invoices'} onClick={() => { setTab('invoices'); setSelected(null) }}>Invoices ({backup.invoices.length})</button><button aria-pressed={tab === 'receipts'} onClick={() => { setTab('receipts'); setSelected(null) }}>Receipts ({backup.invoices.reduce((count, invoice) => count + invoice.payments.length, 0)})</button></div><div className="button-row"><button onClick={() => setVerifying(true)}>Verify link</button><button onClick={() => downloadFile('bill-me-PLAINTEXT-invoices.csv', exportCsv(filteredInvoices), 'text/csv;charset=utf-8')}>Export CSV</button></div></div>
          <div className="filters">
            <label>Search documents<input type="search" placeholder="Number, customer or email…" value={search} onChange={e => setSearch(e.target.value)} /></label>
            <label>Invoice status<select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>{['All statuses', 'Draft', 'Sent', 'Partially Paid', 'Paid', 'Overdue'].map(value => <option key={value}>{value}</option>)}</select></label>
            <label>From date<input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} /></label>
            <label>To date<input type="date" min={fromDate || undefined} value={toDate} onChange={e => setToDate(e.target.value)} /></label>
            <button onClick={() => { setSearch(''); setStatusFilter('All statuses'); setFromDate(''); setToDate('') }}>Clear filters</button>
          </div>
          <p className="muted">Date filters use invoice issue dates or receipt payment dates.</p>
          {tab === 'invoices' ? <div className="table-scroll">
            <table className="documents-table"><caption>Invoices · {filteredInvoices.length} matching documents</caption>
              <thead><tr><th scope="col">Invoice</th><th scope="col">Customer</th><th scope="col">Dates</th><th scope="col">Status</th><th scope="col">Amount</th><th scope="col">Actions</th></tr></thead>
              <tbody>
            {!filteredInvoices.length && <tr><td colSpan={6}><div className="empty-state"><h2>{backup.invoices.length ? 'No matching invoices' : 'A fresh start for your business'}</h2><p>{backup.invoices.length ? 'Try a different search or clear your filters.' : 'Create your first invoice. Your documents stay right here in your browser.'}</p>{!backup.invoices.length && <button className="primary" onClick={() => edit(newInvoice(backup.settings))}>Create an invoice</button>}</div></td></tr>}
            {filteredInvoices.map(invoice => {
              const amount = totals(invoice)
              return <tr className="document-row" key={invoice.id}>
                <th scope="row"><button className="document-number" onClick={() => setSelected(snapshot(invoice))}>{invoice.number}</button></th>
                <td>{invoice.customer.name || 'Unnamed customer'}</td>
                <td><small>Issued {invoice.issueDate}<br />Due {invoice.dueDate}</small></td>
                <td><span className={`status-badge status-${status(invoice).toLowerCase().replaceAll(' ', '-')}`}>{status(invoice)}</span></td>
                <td><div className="document-amount"><strong>{formatMoney(amount.total, invoice.currency)}</strong><small>{formatMoney(amount.balance, invoice.currency)} due</small></div></td>
                <td><div className="button-row">
                  <button disabled={busy} onClick={() => edit(invoice)}>Edit</button>
                  <button disabled={busy} onClick={() => duplicateInvoice(invoice)}>Duplicate</button>
                  <button disabled={busy || amount.balance === 0 || invoice.payments.length >= 100} onClick={() => setPaymentInvoice(invoice)}>Record payment</button>
                  <button disabled={busy} onClick={() => setShareDocument(snapshot(invoice))}>Share</button>
                  <button disabled={busy} onClick={() => void perform(() => downloadPdf(snapshot(invoice), fingerprint))}>PDF</button>
                  <button className="danger-text" disabled={busy} onClick={() => void removeInvoice(invoice)}>Delete</button>
                </div></td>
              </tr>
            })}
              </tbody>
            </table>
          </div> : <div className="table-scroll">
            <table className="documents-table"><caption>Receipts · {filteredReceipts.length} matching documents</caption>
              <thead><tr><th scope="col">Receipt</th><th scope="col">Customer / invoice</th><th scope="col">Payment</th><th scope="col">Amount received</th><th scope="col">Actions</th></tr></thead>
              <tbody>
            {!filteredReceipts.length && <tr><td colSpan={5}><div className="empty-state"><h2>No receipts yet</h2><p>Record a payment on an invoice to create a receipt, or clear your filters.</p></div></td></tr>}
            {filteredReceipts.map(({ invoice, payment }) => <tr className="document-row" key={payment.id}>
              <th scope="row"><button className="document-number" onClick={() => setSelected(snapshot(invoice, payment.id))}>{payment.receiptNumber}</button></th>
              <td>{invoice.customer.name || 'Unnamed customer'}<br /><small>Invoice {invoice.number}</small></td>
              <td><small>{payment.date}<br />{payment.method}</small></td>
              <td><strong>{formatMoney(payment.amount, invoice.currency)}</strong></td>
              <td><div className="button-row"><button onClick={() => edit(invoice)}>Edit parent invoice</button><button onClick={() => duplicateInvoice(invoice)}>Duplicate parent invoice (no payments)</button><button onClick={() => setShareDocument(snapshot(invoice, payment.id))}>Share receipt</button><button disabled={busy} onClick={() => void perform(() => downloadPdf(snapshot(invoice, payment.id), fingerprint))}>PDF</button><button className="danger-text" disabled={busy} onClick={() => void removePayment(invoice, payment)}>Delete linked payment</button></div></td>
            </tr>)}
              </tbody>
            </table>
          </div>}
        </section>
        {currentDoc && <section className="selected-preview" aria-label="Selected document preview">
          <div className="section-heading"><h2>{currentDoc.paymentId ? 'Receipt preview' : 'Invoice preview'}</h2><div className="button-row"><button disabled={busy} onClick={() => void perform(() => downloadPdf(currentDoc, fingerprint))}>Download PDF</button><button onClick={() => window.print()}>Print</button><button onClick={() => setShareDocument(currentDoc)}>Share</button><button onClick={() => setSelected(null)}>Close preview</button></div></div>
          <DocumentPreview document={currentDoc} fingerprint={fingerprint} />
        </section>}
      </>}
    </main>
    <footer className="app-footer"><p>Made for small businesses. Stored in your browser. No account, no server uploads.</p><a target="_blank" rel="noopener noreferrer nofollow" href={`mailto:${ABUSE_EMAIL}`}>Report abuse</a></footer>
    {paymentInvoice && <PaymentForm invoice={paymentInvoice} receiptNumber={`${backup.settings.business.receiptPrefix}${String(backup.settings.nextReceipt).padStart(4, '0')}`} onClose={() => setPaymentInvoice(null)} onSave={async payment => {
      const current = backup.invoices.find(invoice => invoice.id === paymentInvoice.id)
      if (!current) throw new Error('Invoice no longer exists.')
      if (backup.invoices.some(invoice => invoice.payments.some(p => p.id === payment.id || p.receiptNumber === payment.receiptNumber))) throw new Error('Document numbers and identifiers must be unique.')
      const updated = { ...current, state: 'Sent' as const, payments: [...current.payments, payment] }
      await persist({ ...backup, invoices: backup.invoices.map(invoice => invoice.id === current.id ? updated : invoice), settings: { ...backup.settings, nextReceipt: backup.settings.nextReceipt + 1 } })
      setPaymentInvoice(null); setSelected(snapshot(updated, payment.id)); setTab('receipts'); setMessage('Payment recorded and receipt created.')
    }} />}
    {shareDocument && <ShareForm document={shareDocument} onClose={() => setShareDocument(null)} />}
    {verifying && <VerifyForm backup={backup} onClose={() => setVerifying(false)} />}
  </div>
}
