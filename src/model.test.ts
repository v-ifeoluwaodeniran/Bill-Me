import { describe, expect, it } from 'vitest'
import { backupSchema, dateSchema, defaultSettings, documentSchema, httpsUrlSchema, invoiceSchema, newInvoice } from './model'

describe('untrusted document validation', () => {
  it('rejects unknown fields and enforces text boundaries', () => {
    const invoice = newInvoice(defaultSettings)
    expect(invoiceSchema.safeParse({ ...invoice, unexpected: true }).success).toBe(false)
    invoice.customer.name = 'a'.repeat(200)
    expect(invoiceSchema.safeParse(invoice).success).toBe(true)
    invoice.customer.name += 'a'
    expect(invoiceSchema.safeParse(invoice).success).toBe(false)
    invoice.customer.name = ''
    invoice.notes = 'x'.repeat(2001)
    expect(invoiceSchema.safeParse(invoice).success).toBe(false)
  })
  it('accepts only full canonical HTTPS URLs without credentials', () => {
    expect(httpsUrlSchema.safeParse('https://example.com/').success).toBe(true)
    for (const url of ['javascript:alert(1)', 'data:image/png,a', 'vbscript:x', 'file:///etc/passwd', 'http://example.com/', '//example.com/', '******example.com/']) {
      expect(httpsUrlSchema.safeParse(url).success).toBe(false)
    }
  })
  it('validates leap years and sane date ranges', () => {
    expect(dateSchema.safeParse('2024-02-29').success).toBe(true)
    for (const date of ['2023-02-29', '2024-13-01', '1999-12-31', '2101-01-01', '2026-1-1']) expect(dateSchema.safeParse(date).success).toBe(false)
  })
  it('rejects invalid currencies, fractional minor units, excessive items and payments', () => {
    const invoice = newInvoice(defaultSettings)
    expect(invoiceSchema.safeParse({ ...invoice, currency: 'FAKE' }).success).toBe(false)
    expect(invoiceSchema.safeParse({ ...invoice, taxBps: 10001 }).success).toBe(false)
    for (const quantity of [1000001, -1, Infinity, 0.0001]) {
      expect(invoiceSchema.safeParse({ ...invoice, items: [{ ...invoice.items[0], quantity }] }).success).toBe(false)
    }
    for (const unitPrice of [1e12 + 1, 0.5, NaN]) expect(invoiceSchema.safeParse({ ...invoice, items: [{ ...invoice.items[0], unitPrice }] }).success).toBe(false)
    const items = Array.from({ length: 201 }, () => ({ ...invoice.items[0], id: crypto.randomUUID() }))
    expect(invoiceSchema.safeParse({ ...invoice, items }).success).toBe(false)
    const payments = Array.from({ length: 101 }, (_, n) => ({
      id: crypto.randomUUID(), receiptNumber: `RCT-${n}`, date: '2026-01-01', amount: 1, method: 'cash', reference: '',
    }))
    expect(invoiceSchema.safeParse({ ...invoice, payments }).success).toBe(false)
  })
  it('rejects SVG logos, duplicate document numbers, and orphan receipts', () => {
    const invoice = newInvoice(defaultSettings)
    expect(invoiceSchema.safeParse({ ...invoice, business: { ...invoice.business, logo: 'data:image/svg+xml;base64,YQ==' } }).success).toBe(false)
    expect(backupSchema.safeParse({ version: 1, settings: defaultSettings, invoices: [invoice, { ...invoice, id: crypto.randomUUID() }] }).success).toBe(false)
    expect(documentSchema.safeParse({ version: 1, invoice, paymentId: crypto.randomUUID() }).success).toBe(false)
  })
})
