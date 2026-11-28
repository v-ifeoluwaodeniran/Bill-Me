import { useEffect, useMemo, useState } from 'react'
import './App.css'
import { DEFAULT_BUSINESS_PROFILE, ISO_4217_ALLOW_LIST } from './config'
import { appDb } from './lib/db'
import {
  calculateInvoiceTotals,
  formatMoney,
  parseMinorUnitsFromInput,
} from './lib/money'
import {
  blankInvoice,
  clampCurrency,
  sanitizeBusinessProfile,
  sanitizeInvoiceDraft,
  type AppState,
  type InvoiceLine,
} from './lib/validate'

function App() {
  const [state, setState] = useState<AppState>({
    business: DEFAULT_BUSINESS_PROFILE,
    invoice: blankInvoice(DEFAULT_BUSINESS_PROFILE.currency),
    hasSeenNotice: false,
  })
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  useEffect(() => {
    let isMounted = true
    appDb
      .get<AppState>('app-state')
      .then((saved) => {
        if (!saved || !isMounted) {
          return
        }

        setState({
          business: sanitizeBusinessProfile(saved.business),
          invoice: sanitizeInvoiceDraft(saved.invoice),
          hasSeenNotice: Boolean(saved.hasSeenNotice),
        })
      })
      .catch(() => {
        if (isMounted) {
          setSaveError('Could not load saved data.')
        }
      })

    return () => {
      isMounted = false
    }
  }, [])

  const totals = useMemo(() => {
    return calculateInvoiceTotals(state.invoice)
  }, [state.invoice])

  const updateAndSave = async (next: AppState): Promise<void> => {
    setState(next)
    setIsSaving(true)
    setSaveError(null)
    try {
      await appDb.set('app-state', next)
    } catch {
      setSaveError('Could not save locally. Check browser storage settings.')
    } finally {
      setIsSaving(false)
    }
  }

  const updateBusinessField = (field: keyof AppState['business'], value: string) => {
    const next = {
      ...state,
      business: sanitizeBusinessProfile({ ...state.business, [field]: value }),
    }
    void updateAndSave(next)
  }

  const updateInvoiceField = (field: keyof AppState['invoice'], value: string) => {
    const nextInvoice = sanitizeInvoiceDraft({ ...state.invoice, [field]: value })
    const next = { ...state, invoice: nextInvoice }
    void updateAndSave(next)
  }

  const updateLine = (lineId: string, field: keyof InvoiceLine, value: string): void => {
    const nextLines = state.invoice.lines.map((line) => {
      if (line.id !== lineId) {
        return line
      }

      if (field === 'unitPriceMinor') {
        return {
          ...line,
          unitPriceMinor: parseMinorUnitsFromInput(value),
        }
      }

      if (field === 'quantity') {
        const quantity = Number.parseFloat(value)
        return {
          ...line,
          quantity: Number.isFinite(quantity) && quantity >= 0 ? quantity : 0,
        }
      }

      return {
        ...line,
        [field]: value,
      }
    })

    const next = {
      ...state,
      invoice: sanitizeInvoiceDraft({
        ...state.invoice,
        lines: nextLines,
      }),
    }
    void updateAndSave(next)
  }

  const addLine = (): void => {
    if (state.invoice.lines.length >= 200) {
      return
    }

    const next = {
      ...state,
      invoice: sanitizeInvoiceDraft({
        ...state.invoice,
        lines: [
          ...state.invoice.lines,
          { id: crypto.randomUUID(), description: '', quantity: 1, unitPriceMinor: 0 },
        ],
      }),
    }
    void updateAndSave(next)
  }

  const removeLine = (lineId: string): void => {
    if (state.invoice.lines.length <= 1) {
      return
    }

    const next = {
      ...state,
      invoice: sanitizeInvoiceDraft({
        ...state.invoice,
        lines: state.invoice.lines.filter((line) => line.id !== lineId),
      }),
    }
    void updateAndSave(next)
  }

  return (
    <main className="layout">
      <header className="topbar">
        <div>
          <h1>BillMe</h1>
          <p className="subtitle">Local-only invoice builder with secure defaults.</p>
        </div>
        <div className="status-pill" aria-live="polite">
          {isSaving ? 'Saving...' : 'Saved locally'}
        </div>
      </header>

      {!state.hasSeenNotice ? (
        <section className="notice" role="status">
          <p>
            First-run notice: Data is saved only in this browser profile. Back up often and avoid shared computers.
          </p>
          <button
            type="button"
            onClick={() => void updateAndSave({ ...state, hasSeenNotice: true })}
          >
            I understand
          </button>
        </section>
      ) : null}

      {saveError ? <p className="error-text">{saveError}</p> : null}

      <section className="workspace">
        <form className="panel" onSubmit={(event) => event.preventDefault()}>
          <h2>Business Profile</h2>

          <label>
            Business Name
            <input
              value={state.business.name}
              onChange={(event) => updateBusinessField('name', event.target.value)}
              maxLength={200}
            />
          </label>

          <label>
            Email
            <input
              value={state.business.email}
              onChange={(event) => updateBusinessField('email', event.target.value)}
              maxLength={200}
            />
          </label>

          <label>
            Currency
            <select
              value={state.business.currency}
              onChange={(event) => {
                const currency = clampCurrency(event.target.value)
                void updateAndSave({
                  ...state,
                  business: sanitizeBusinessProfile({ ...state.business, currency }),
                  invoice: sanitizeInvoiceDraft({ ...state.invoice, currency }),
                })
              }}
            >
              {ISO_4217_ALLOW_LIST.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </label>

          <h2>Invoice</h2>

          <label>
            Invoice Number
            <input
              value={state.invoice.number}
              onChange={(event) => updateInvoiceField('number', event.target.value)}
              maxLength={50}
            />
          </label>

          <label>
            Customer Name
            <input
              value={state.invoice.customerName}
              onChange={(event) => updateInvoiceField('customerName', event.target.value)}
              maxLength={200}
            />
          </label>

          <label>
            Due Date
            <input
              type="date"
              value={state.invoice.dueDate}
              onChange={(event) => updateInvoiceField('dueDate', event.target.value)}
            />
          </label>

          <div className="line-items">
            <div className="line-items-head">
              <h3>Line Items</h3>
              <button type="button" onClick={addLine}>
                Add Line
              </button>
            </div>

            {state.invoice.lines.map((line) => (
              <div key={line.id} className="line-row">
                <input
                  aria-label="Description"
                  placeholder="Description"
                  value={line.description}
                  onChange={(event) => updateLine(line.id, 'description', event.target.value)}
                  maxLength={500}
                />
                <input
                  aria-label="Quantity"
                  type="number"
                  min="0"
                  max="1000000"
                  step="0.01"
                  value={line.quantity}
                  onChange={(event) => updateLine(line.id, 'quantity', event.target.value)}
                />
                <input
                  aria-label="Unit Price"
                  type="number"
                  min="0"
                  step="0.01"
                  value={line.unitPriceMinor / 100}
                  onChange={(event) => updateLine(line.id, 'unitPriceMinor', event.target.value)}
                />
                <button type="button" onClick={() => removeLine(line.id)}>
                  Remove
                </button>
              </div>
            ))}
          </div>

          <label>
            Notes
            <textarea
              value={state.invoice.notes}
              onChange={(event) => updateInvoiceField('notes', event.target.value)}
              maxLength={2000}
            />
          </label>
        </form>

        <aside className="panel preview">
          <div className="fraud-banner" role="status">
            This document was created by the sender, not by BillMe. BillMe does not verify businesses or process payments. Confirm payment details directly with the business before paying.
          </div>

          <h2>Preview</h2>
          <p>
            <strong>From:</strong> {state.business.name || 'Business name'}
          </p>
          <p>
            <strong>To:</strong> {state.invoice.customerName || 'Customer name'}
          </p>
          <p>
            <strong>Invoice:</strong> {state.invoice.number}
          </p>
          <p>
            <strong>Status:</strong> {totals.balanceDueMinor > 0 ? 'Unpaid' : 'Paid'}
          </p>

          <div className="totals">
            <div>
              <span>Subtotal</span>
              <strong>{formatMoney(totals.subtotalMinor, state.invoice.currency)}</strong>
            </div>
            <div>
              <span>Discount</span>
              <strong>-{formatMoney(totals.discountMinor, state.invoice.currency)}</strong>
            </div>
            <div>
              <span>Tax</span>
              <strong>{formatMoney(totals.taxMinor, state.invoice.currency)}</strong>
            </div>
            <div>
              <span>Total</span>
              <strong>{formatMoney(totals.totalMinor, state.invoice.currency)}</strong>
            </div>
            <div>
              <span>Balance Due</span>
              <strong>{formatMoney(totals.balanceDueMinor, state.invoice.currency)}</strong>
            </div>
          </div>
        </aside>
      </section>
    </main>
  )
}

export default App
