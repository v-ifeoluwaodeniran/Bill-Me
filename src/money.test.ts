import { describe, expect, it } from 'vitest'
import { defaultSettings, newInvoice } from './model'
import { currencyDigits, formatMoney, moneyInput, parseMoney, totals } from './money'

describe('integer minor-unit calculations', () => {
  it('rounds fractional quantities and tax half up deterministically', () => {
    const invoice = newInvoice(defaultSettings)
    invoice.items = [{ id: crypto.randomUUID(), description: 'Service', quantity: 1.5, unitPrice: 101, taxBps: 1000 }]
    invoice.taxBps = 500
    expect(totals(invoice)).toEqual({ subtotal: 152, discount: 0, tax: 23, total: 175, paid: 0, balance: 175 })
  })
  it('allocates discounts across items and rejects negative totals', () => {
    const invoice = newInvoice(defaultSettings)
    invoice.items = [
      { id: crypto.randomUUID(), description: 'A', quantity: 1, unitPrice: 1000, taxBps: 1000 },
      { id: crypto.randomUUID(), description: 'B', quantity: 1, unitPrice: 1000, taxBps: 2000 },
    ]
    invoice.discountType = 'percent'
    invoice.discount = 1000
    invoice.shipping = 100
    expect(totals(invoice).total).toBe(2170)
    invoice.discountType = 'fixed'
    invoice.discount = 2001
    expect(() => totals(invoice)).toThrow()
  })
  it('rejects unsafe aggregate values rather than losing precision', () => {
    const invoice = newInvoice(defaultSettings)
    invoice.items = [{ id: crypto.randomUUID(), description: '', quantity: 1000000, unitPrice: 1e12, taxBps: 0 }]
    expect(() => totals(invoice)).toThrow()
  })
  it('never allocates a rounding remainder larger than a line value', () => {
    const invoice = newInvoice(defaultSettings)
    invoice.items = Array.from({ length: 3 }, () => ({
      id: crypto.randomUUID(), description: '', quantity: 1, unitPrice: 1, taxBps: 10000,
    }))
    invoice.discount = 2
    expect(totals(invoice)).toMatchObject({ subtotal: 3, discount: 2, tax: 1, total: 2 })
  })
  it('computes receipt balances at that transaction, not after later payments', () => {
    const invoice = newInvoice(defaultSettings)
    invoice.items[0]!.unitPrice = 1000
    invoice.payments = [
      { id: crypto.randomUUID(), receiptNumber: 'RCT-0001', date: '2026-01-01', amount: 400, method: 'cash', reference: '' },
      { id: crypto.randomUUID(), receiptNumber: 'RCT-0002', date: '2026-01-02', amount: 600, method: 'card', reference: '' },
    ]
    expect(totals(invoice, invoice.payments[0]!.id).balance).toBe(600)
    expect(totals(invoice).balance).toBe(0)
    invoice.payments[1]!.amount = 601
    expect(() => totals(invoice)).toThrow()
  })
  it('handles ISO currency minor-unit scales without float multiplication', () => {
    expect(currencyDigits('JPY')).toBe(0)
    expect(currencyDigits('KWD')).toBe(3)
    expect(parseMoney('12.34', 'USD')).toBe(1234)
    expect(parseMoney('12.345', 'KWD')).toBe(12345)
    expect(moneyInput(12345, 'KWD')).toBe('12.345')
    for (const invalid of ['-1', '1e3', 'NaN', '1.001', 'Infinity']) expect(() => parseMoney(invalid, 'USD')).toThrow()
    expect(() => parseMoney('1.1', 'JPY')).toThrow()
    expect(formatMoney(Number.MAX_SAFE_INTEGER, 'USD')).toContain('90,071,992,547,409.91')
    expect(formatMoney(1001, 'KWD')).toContain('1.001')
  })
})
