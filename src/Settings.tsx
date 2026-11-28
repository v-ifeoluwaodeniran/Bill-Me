import { useState } from 'react'
import type { FormEvent } from 'react'
import { backupSchema, CURRENCIES, settingsSchema } from './model'
import type { Backup, Settings as SettingsData } from './model'
import { totals } from './money'
import { ContactFields, PercentField } from './Editor'
import { downloadFile, exportCsv, sanitizeLogo } from './exports'
import { exportPublicIdentity } from './crypto'

export function validateBackup(input: unknown): Backup {
  const backup = backupSchema.parse(input)
  const paymentIds = new Set<string>()
  for (const invoice of backup.invoices) {
    totals(invoice)
    for (const payment of invoice.payments) {
      if (paymentIds.has(payment.id)) throw new Error('Duplicate payment identifiers in backup.')
      paymentIds.add(payment.id)
    }
  }
  return backup
}

type SettingsProps = {
  backup: Backup
  fingerprint: string
  lockEnabled: boolean
  onSave: (settings: SettingsData) => Promise<void>
  onImport: (backup: Backup) => Promise<void>
  onEnableLock: (passphrase: string) => Promise<void>
  onDisableLock: () => Promise<void>
  onLock: () => void
  onRotateKeys: () => Promise<void>
  onDelete: () => Promise<void>
  onClose: () => void
}

export function Settings({ backup, fingerprint, lockEnabled, onSave, onImport, onEnableLock, onDisableLock, onLock, onRotateKeys, onDelete, onClose }: SettingsProps) {
  const [draft, setDraft] = useState(() => structuredClone(backup.settings))
  const [pendingImport, setPendingImport] = useState<Backup | null>(null)
  const [passphrase, setPassphrase] = useState('')
  const [confirmPassphrase, setConfirmPassphrase] = useState('')
  const [publicPassphrase, setPublicPassphrase] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [formVersion, setFormVersion] = useState(0)
  const business = draft.business
  const setBusiness = (patch: Partial<typeof business>) => setDraft(current => ({ ...current, business: { ...current.business, ...patch } }))
  async function run(work: () => Promise<void>, success = '') {
    setBusy(true); setError(''); setMessage('')
    try { await work(); setMessage(success) }
    catch (cause) {
      const safeMessages = ['Backup exceeds the 5 MB import limit.', 'Use a passphrase of at least 10 characters.', 'Passphrases do not match.']
      setError(cause instanceof Error && safeMessages.includes(cause.message) ? cause.message : 'Unable to complete this action. Check backup validity, logo size, passphrase and browser storage, then try again.')
    }
    finally { setBusy(false) }
  }
  function save(event: FormEvent) {
    event.preventDefault()
    void run(async () => { await onSave(settingsSchema.parse(draft)) }, 'Defaults saved. Existing invoices keep their business snapshots.')
  }
  return <section aria-labelledby="settings-title">
    <div className="section-heading"><div><p className="eyebrow">MAKE IT YOURS</p><h1 id="settings-title">Settings</h1></div><button onClick={onClose}>Back to documents</button></div>
    <div className="settings-layout">
      <form key={formVersion} className="settings-form" onSubmit={save}>
        <fieldset><legend>Default business profile</legend>
          <ContactFields contact={business} onChange={contact => setBusiness(contact)} />
          <div className="form-grid">
            <label>Website (full HTTPS URL)<input type="url" maxLength={500} value={business.website} placeholder="https://example.com/" onChange={e => setBusiness({ website: e.target.value })} /></label>
            <label>Tax / registration ID<input maxLength={200} value={business.taxId} onChange={e => setBusiness({ taxId: e.target.value })} /></label>
            <label>Currency<select value={business.currency} onChange={e => setBusiness({ currency: e.target.value as typeof business.currency })}>{CURRENCIES.map(currency => <option key={currency}>{currency}</option>)}</select></label>
            <PercentField key={`settings-tax-${backup.settings.business.taxBps}`} label="Default tax (%)" value={business.taxBps} onChange={taxBps => setBusiness({ taxBps })} />
            <label>Payment terms (days)<input required type="number" min={0} max={365} step={1} value={business.paymentTerms} onChange={e => setBusiness({ paymentTerms: Number(e.target.value) })} /></label>
            <label>Invoice prefix<input required maxLength={30} value={business.invoicePrefix} onChange={e => setBusiness({ invoicePrefix: e.target.value })} /></label>
            <label>Receipt prefix<input required maxLength={30} value={business.receiptPrefix} onChange={e => setBusiness({ receiptPrefix: e.target.value })} /></label>
            <label>Next invoice number<input required type="number" min={1} max={999999999} step={1} value={draft.nextInvoice} onChange={e => setDraft({ ...draft, nextInvoice: Number(e.target.value) })} /></label>
            <label>Next receipt number<input required type="number" min={1} max={999999999} step={1} value={draft.nextReceipt} onChange={e => setDraft({ ...draft, nextReceipt: Number(e.target.value) })} /></label>
          </div>
          <label>Payment instructions<textarea maxLength={2000} value={business.paymentInstructions} onChange={e => setBusiness({ paymentInstructions: e.target.value })} /></label>
          <label>Footer<textarea maxLength={2000} value={business.footer} onChange={e => setBusiness({ footer: e.target.value })} /></label>
          <label>Business logo<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={e => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void run(async () => setBusiness({ logo: await sanitizeLogo(file) }), 'Logo imported as a safe raster image.')
          }} /></label>
          {business.logo && <div className="logo-setting"><img src={business.logo} alt="Business logo" width={100} /><button type="button" onClick={() => setBusiness({ logo: '' })}>Remove logo</button></div>}
        </fieldset>
        <fieldset><legend>Privacy preferences</legend>
          <label>Auto-lock after inactivity (minutes)<input required type="number" min={1} max={120} step={1} value={draft.lockMinutes} onChange={e => setDraft({ ...draft, lockMinutes: Number(e.target.value) })} /></label>
          <p>Auto-lock operates when local encryption is enabled. It clears the workspace from this page; shared links remain independently accessible.</p>
        </fieldset>
        <button type="submit" className="primary" disabled={busy}>Save settings</button>
      </form>
      <aside className="settings-tools">
        <fieldset><legend>Backups & exports</legend>
          <p>All invoices are stored only in this browser. Clearing browser data can erase them. Keep regular backups somewhere safe.</p>
          <p><strong>JSON and CSV exports are plaintext, even when the workspace is locked.</strong> They contain customer and business information. Store them securely.</p>
          <div className="button-row"><button disabled={busy} onClick={() => downloadFile('bill-me-PLAINTEXT-backup.json', JSON.stringify(backup, null, 2), 'application/json')}>Export plaintext JSON</button><button disabled={busy} onClick={() => downloadFile('bill-me-PLAINTEXT-invoices.csv', exportCsv(backup.invoices), 'text/csv;charset=utf-8')}>Export CSV</button></div>
          <label>Import JSON backup (maximum 5 MB)<input type="file" accept=".json,application/json" disabled={busy} onChange={e => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void run(async () => {
              if (file.size > 5 * 1024 * 1024) throw new Error('Backup exceeds the 5 MB import limit.')
              const imported = validateBackup(JSON.parse(await file.text()))
              setPendingImport(imported)
            })
          }} /></label>
          {pendingImport && <section className="import-preview" aria-label="Backup import preview">
            <h3>Preview before replacing data</h3>
            <p>{pendingImport.invoices.length} invoices · {pendingImport.invoices.reduce((n, i) => n + i.payments.length, 0)} receipts</p>
            <p>Business: {pendingImport.settings.business.name || 'Not specified'} · Default currency: {pendingImport.settings.business.currency}</p>
            <ul>{pendingImport.invoices.slice(0, 5).map(invoice => <li key={invoice.id}>{invoice.number} — {invoice.customer.name || 'Unnamed customer'}</li>)}</ul>
            <p><strong>This replaces all current invoices and settings. Export your current backup first.</strong></p>
            <div className="button-row"><button className="danger" disabled={busy} onClick={() => void run(async () => {
              await onImport(pendingImport)
              setDraft(structuredClone(pendingImport.settings))
              setFormVersion(version => version + 1)
              setPendingImport(null)
            }, 'Backup imported.')}>Confirm overwrite</button><button disabled={busy} onClick={() => setPendingImport(null)}>Cancel import</button></div>
          </section>}
        </fieldset>
        <fieldset><legend>Optional encrypted local lock</legend>
          <p>Encryption protects the saved workspace at rest. It does not protect an unlocked page, erase downloaded backups, or prove anyone's identity. There is no passphrase recovery.</p>
          {lockEnabled ? <div className="button-row"><button onClick={onLock} disabled={busy}>Lock now</button><button disabled={busy} onClick={() => {
            if (window.confirm('Disable local encryption? Your workspace will be saved unencrypted in this browser.')) void run(onDisableLock, 'Local encryption disabled.')
          }}>Disable encryption</button></div> : <form onSubmit={e => {
            e.preventDefault()
            void run(async () => {
              if (passphrase.length < 10) throw new Error('Use a passphrase of at least 10 characters.')
              if (passphrase !== confirmPassphrase) throw new Error('Passphrases do not match.')
              await onEnableLock(passphrase)
              setPassphrase(''); setConfirmPassphrase('')
            }, 'Local encryption enabled.')
          }}>
            <label>New passphrase<input required type="password" minLength={10} autoComplete="new-password" value={passphrase} onChange={e => setPassphrase(e.target.value)} /></label>
            <label>Confirm passphrase<input required type="password" minLength={10} autoComplete="new-password" value={confirmPassphrase} onChange={e => setConfirmPassphrase(e.target.value)} /></label>
            <button disabled={busy} type="submit">Enable encryption</button>
          </form>}
        </fieldset>
        <fieldset><legend>Signing keys</legend>
          <p>Signing fingerprint</p><code className="fingerprint">{fingerprint || 'Unavailable'}</code>
          <p>A signature checks document integrity, not the sender's identity. The private signing key is nonextractable and cannot be exported or recovered. JSON backups do not contain it. Clearing this browser creates a new signing identity.</p>
          <button disabled={busy} onClick={() => {
            if (window.confirm('Rotate signing keys? Future documents will have a new fingerprint. Old shares remain valid with their original key. The previous private key cannot be recovered.')) void run(onRotateKeys, 'Signing identity rotated. Existing share links keep their original signatures.')
          }}>Rotate signing keys</button>
          <form onSubmit={e => {
            e.preventDefault()
            void run(async () => {
              const identity = await exportPublicIdentity(publicPassphrase)
              downloadFile('bill-me-encrypted-PUBLIC-identity.json', typeof identity === 'string' ? identity : JSON.stringify(identity), 'application/json')
              setPublicPassphrase('')
            }, 'Encrypted public identity exported. This is not a private-key backup.')
          }}>
            <label>Public identity export passphrase<input required type="password" minLength={10} autoComplete="new-password" value={publicPassphrase} onChange={e => setPublicPassphrase(e.target.value)} /></label>
            <button disabled={busy || !fingerprint}>Export encrypted public identity</button>
          </form>
        </fieldset>
        <fieldset className="danger-zone"><legend>Delete browser data</legend>
          <p>Delete all saved invoices, receipts, settings, encryption data and signing keys. This cannot be undone and does not revoke previously shared links.</p>
          <button className="danger" disabled={busy} onClick={() => {
            if (window.confirm('Permanently delete ALL browser data and signing keys? Export a backup first. This cannot be undone.')) void run(onDelete)
          }}>Delete all data</button>
        </fieldset>
      </aside>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {message && <p className="success" role="status">{message}</p>}
  </section>
}
