import { useState } from 'react'
import type { FormEvent } from 'react'
import { CURRENCIES, invoiceSchema } from './model'
import type { Invoice } from './model'
import { formatMoney, moneyInput, parseMoney, totals } from './money'
import { DocumentPreview } from './Preview'

type EditorProps = {
  invoice: Invoice
  fingerprint: string
  onSave: (invoice: Invoice) => Promise<void>
  onCancel: () => void
}

export function AmountField({ label, value, currency, onChange }: {
  label: string; value: number; currency: string; onChange: (value: number) => void
}) {
  const [draft, setDraft] = useState(moneyInput(value, currency))
  return <label>{label}<input required inputMode="decimal" value={draft} onChange={event => {
    const text = event.target.value
    setDraft(text)
    try {
      const amount = parseMoney(text, currency)
      event.target.setCustomValidity('')
      onChange(amount)
    } catch { event.target.setCustomValidity(`Enter a nonnegative ${currency} amount with the correct decimal precision.`) }
  }} onBlur={event => {
    if (event.target.validity.valid) setDraft(moneyInput(value, currency))
  }} /></label>
}

export function PercentField({ label, value, onChange }: {
  label: string; value: number; onChange: (value: number) => void
}) {
  const [draft, setDraft] = useState(String(value / 100))
  return <label>{label}<input required inputMode="decimal" value={draft} onChange={event => {
    const text = event.target.value
    setDraft(text)
    const valid = /^\d+(?:\.\d{1,2})?$/.test(text) && Number(text) <= 100
    event.target.setCustomValidity(valid ? '' : 'Enter a percentage from 0 to 100 with up to two decimals.')
    if (valid) onChange(Math.round(Number(text) * 100))
  }} /></label>
}

type ContactFieldsProps = {
  contact: { name: string; email: string; phone: string; address: string }
  onChange: (contact: ContactFieldsProps['contact']) => void
}
export function ContactFields({ contact, onChange }: ContactFieldsProps) {
  return <div className="form-grid">
    <label>Name<input maxLength={200} value={contact.name} onChange={e => onChange({ ...contact, name: e.target.value })} /></label>
    <label>Email<input type="email" maxLength={200} value={contact.email} onChange={e => onChange({ ...contact, email: e.target.value })} /></label>
    <label>Phone<input type="tel" maxLength={100} value={contact.phone} onChange={e => onChange({ ...contact, phone: e.target.value })} /></label>
    <label className="wide">Address<textarea maxLength={500} value={contact.address} onChange={e => onChange({ ...contact, address: e.target.value })} /></label>
  </div>
}

export function Editor({ invoice, fingerprint, onSave, onCancel }: EditorProps) {
  const [draft, setDraft] = useState<Invoice>(() => structuredClone(invoice))
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [preview, setPreview] = useState<'desktop' | 'mobile'>('desktop')
  const [showMobilePreview, setShowMobilePreview] = useState(false)
  const update = <K extends keyof Invoice>(key: K, value: Invoice[K]) => setDraft(current => ({ ...current, [key]: value }))
  const updateItem = (id: string, patch: Partial<Invoice['items'][number]>) =>
    setDraft(current => ({ ...current, items: current.items.map(item => item.id === id ? { ...item, ...patch } : item) }))
  function moveItem(index: number, direction: number) {
    const items = [...draft.items]
    const item = items.splice(index, 1)[0]
    if (item) items.splice(index + direction, 0, item)
    update('items', items)
  }
  let summary: ReturnType<typeof totals> | undefined
  try { summary = totals(draft) } catch { /* An incomplete form can temporarily have invalid totals. */ }
  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setSaving(true)
    try {
      const validated = invoiceSchema.parse(draft)
      totals(validated)
      await onSave(validated)
    } catch { setError('Unable to save invoice. Check dates, unique document numbers, decimal amounts, discount, and existing payments. Ensure browser storage is available.') }
    finally { setSaving(false) }
  }
  return <section aria-labelledby="editor-title">
    <div className="section-heading"><div><p className="eyebrow">YOUR WORKSPACE</p><h1 id="editor-title">Invoice editor</h1></div><button type="button" onClick={onCancel}>Back to documents</button></div>
    <button className="mobile-preview-toggle" type="button" aria-expanded={showMobilePreview} aria-controls="editor-preview" onClick={() => setShowMobilePreview(value => !value)}>{showMobilePreview ? 'Back to editor' : 'Show live preview'}</button>
    <div className={`editor-layout ${showMobilePreview ? 'editor-show-preview' : 'editor-show-form'}`}>
      <form id="editor-form" onSubmit={submit} className="editor-form">
        <fieldset><legend>Invoice details</legend><div className="form-grid">
          <label>Invoice number<input required maxLength={200} value={draft.number} onChange={e => update('number', e.target.value)} /></label>
          <label>Status<select value={draft.state} onChange={e => update('state', e.target.value as Invoice['state'])}><option>Draft</option><option>Sent</option></select></label>
          <label>Issue date<input required type="date" min="2000-01-01" max="2100-12-31" value={draft.issueDate} onChange={e => update('issueDate', e.target.value)} /></label>
          <label>Due date<input required type="date" min={draft.issueDate} max="2100-12-31" value={draft.dueDate} onChange={e => update('dueDate', e.target.value)} /></label>
          <label>Currency<select disabled={draft.payments.length > 0} value={draft.currency} onChange={e => update('currency', e.target.value as Invoice['currency'])}>{CURRENCIES.map(currency => <option key={currency}>{currency}</option>)}</select>{draft.payments.length > 0 && <small>Currency cannot change after a payment.</small>}</label>
        </div></fieldset>
        <fieldset><legend>From · business snapshot</legend>
          <ContactFields contact={draft.business} onChange={contact => update('business', { ...draft.business, ...contact })} />
          <div className="form-grid">
            <label>Website (full HTTPS URL)<input type="url" maxLength={500} value={draft.business.website} onChange={e => update('business', { ...draft.business, website: e.target.value })} placeholder="https://example.com/" /></label>
            <label>Tax / registration ID<input maxLength={200} value={draft.business.taxId} onChange={e => update('business', { ...draft.business, taxId: e.target.value })} /></label>
          </div>
        </fieldset>
        <fieldset><legend>Bill to</legend><ContactFields contact={draft.customer} onChange={contact => update('customer', contact)} /></fieldset>
        <fieldset><legend>Line items</legend>
          {draft.items.map((item, index) => <div className="line-item" key={item.id}>
            <label>Description<input maxLength={500} value={item.description} onChange={e => updateItem(item.id, { description: e.target.value })} /></label>
            <div className="form-grid">
              <label>Quantity<input required inputMode="decimal" defaultValue={item.quantity} onChange={e => {
                const text = e.target.value
                const valid = /^\d+(?:\.\d{1,3})?$/.test(text) && Number(text) <= 1000000
                e.target.setCustomValidity(valid ? '' : 'Use a nonnegative quantity with up to 3 decimals (maximum 1,000,000).')
                if (valid) updateItem(item.id, { quantity: Number(text) })
              }} /></label>
              <AmountField key={`${item.id}-${draft.currency}`} label={`Unit price (${draft.currency})`} currency={draft.currency} value={item.unitPrice} onChange={unitPrice => updateItem(item.id, { unitPrice })} />
              <PercentField label="Item tax (%)" value={item.taxBps} onChange={taxBps => updateItem(item.id, { taxBps })} />
            </div>
            <div className="button-row">
              <button type="button" aria-label={`Move item ${index + 1} up`} disabled={index === 0} onClick={() => moveItem(index, -1)}>↑ Up</button>
              <button type="button" aria-label={`Move item ${index + 1} down`} disabled={index === draft.items.length - 1} onClick={() => moveItem(index, 1)}>↓ Down</button>
              <button type="button" disabled={draft.items.length === 1} onClick={() => update('items', draft.items.filter(i => i.id !== item.id))}>Remove item {index + 1}</button>
            </div>
          </div>)}
          <button type="button" disabled={draft.items.length >= 200} onClick={() => update('items', [...draft.items, { id: crypto.randomUUID(), description: '', quantity: 1, unitPrice: 0, taxBps: 0 }])}>＋ Add item</button>
        </fieldset>
        <fieldset><legend>Adjustments</legend><div className="form-grid">
          <label>Discount type<select value={draft.discountType} onChange={e => setDraft(current => ({ ...current, discountType: e.target.value as Invoice['discountType'], discount: 0 }))}><option value="fixed">Fixed amount</option><option value="percent">Percentage</option></select></label>
          {draft.discountType === 'fixed'
            ? <AmountField key={`discount-${draft.currency}`} label={`Discount (${draft.currency})`} value={draft.discount} currency={draft.currency} onChange={value => update('discount', value)} />
            : <PercentField key="percent-discount" label="Discount (%)" value={draft.discount} onChange={value => update('discount', value)} />}
          <PercentField label="Invoice tax (%)" value={draft.taxBps} onChange={value => update('taxBps', value)} />
          <AmountField key={`shipping-${draft.currency}`} label={`Shipping (${draft.currency})`} value={draft.shipping} currency={draft.currency} onChange={value => update('shipping', value)} />
        </div><small>Item tax and invoice tax are added after the proportional discount. Shipping is not taxed.</small></fieldset>
        <fieldset><legend>Notes & terms</legend>
          <label>Notes<textarea maxLength={2000} value={draft.notes} onChange={e => update('notes', e.target.value)} /></label>
          <label>Terms<textarea maxLength={2000} value={draft.terms} onChange={e => update('terms', e.target.value)} /></label>
          <label>Payment instructions<textarea maxLength={2000} value={draft.business.paymentInstructions} onChange={e => update('business', { ...draft.business, paymentInstructions: e.target.value })} /></label>
          <label>Footer<textarea maxLength={2000} value={draft.business.footer} onChange={e => update('business', { ...draft.business, footer: e.target.value })} /></label>
        </fieldset>
        <fieldset><legend>Appearance</legend><div className="form-grid">
          <label>Template<select value={draft.template} onChange={e => update('template', e.target.value as Invoice['template'])}>{['Minimal', 'Classic', 'Modern'].map(value => <option key={value}>{value}</option>)}</select></label>
          <label>Accent<select value={draft.accent} onChange={e => update('accent', e.target.value as Invoice['accent'])}><option value="forest">Forest</option><option value="blue">Blue</option><option value="plum">Plum</option></select></label>
        </div></fieldset>
        {error && <p role="alert" className="error">{error}</p>}
        {!summary && <p role="alert" className="error">Adjust the discount or payment totals before saving.</p>}
        {summary && <p className="editor-total">Total <strong>{formatMoney(summary.total, draft.currency)}</strong> · Balance {formatMoney(summary.balance, draft.currency)}</p>}
        <div className="button-row"><button className="primary" disabled={saving || !summary} type="submit">{saving ? 'Saving…' : 'Save invoice'}</button><button type="button" onClick={onCancel}>Cancel</button></div>
      </form>
      <aside id="editor-preview" className="preview-panel editor-preview" aria-label="Live invoice preview">
        <div className="section-heading"><h2>Live preview</h2><div className="button-row"><button type="button" aria-pressed={preview === 'desktop'} onClick={() => setPreview('desktop')}>Desktop</button><button type="button" aria-pressed={preview === 'mobile'} onClick={() => setPreview('mobile')}>Mobile</button></div></div>
        <div className={`preview-frame preview-${preview}`}>{summary ? <DocumentPreview document={{ version: 1, invoice: draft, paymentId: null }} fingerprint={fingerprint} /> : <p>Preview will return when amounts are valid.</p>}</div>
      </aside>
    </div>
  </section>
}
