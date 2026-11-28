import { webcrypto } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { snapshot } from './App'
import { validateBackup } from './Settings'
import { defaultSettings, newInvoice } from './model'
import type { Backup, Invoice, Payment } from './model'
import { totals } from './money'
import { contentHash, createShare, readShare } from './crypto'

const database = vi.hoisted(() => new Map<string, unknown>())
vi.mock('idb-keyval', () => ({
  createStore: vi.fn(() => ({})),
  get: vi.fn(async (key: string) => database.get(key)),
  update: vi.fn(async (key: string, updater: (value: unknown) => unknown) => database.set(key, updater(database.get(key)))),
  clear: vi.fn(async () => database.clear()),
}))
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('location', { href: 'https://bill-me.example/' })
  database.clear()
})
function payment(number: string, amount: number): Payment {
  return { id: crypto.randomUUID(), receiptNumber: number, amount, date: '2026-11-01', method: 'cash', reference: '' }
}
function invoice(): Invoice {
  const result = newInvoice(defaultSettings)
  result.items[0]!.unitPrice = 10000
  result.payments = [payment('RCT-0001', 2000), payment('RCT-0002', 3000), payment('RCT-0003', 1000)]
  return result
}
function backup(invoices: Invoice[]): Backup {
  return { version: 1, settings: structuredClone(defaultSettings), invoices }
}

describe('workspace validation and receipt snapshots', () => {
  it('retains all earlier payments but removes later payments from a receipt snapshot', () => {
    const original = invoice()
    const receipt = snapshot(original, original.payments[1]!.id)
    expect(receipt.invoice.payments).toHaveLength(2)
    expect(totals(receipt.invoice, receipt.paymentId).paid).toBe(5000)
    expect(totals(receipt.invoice, receipt.paymentId).balance).toBe(5000)
    expect(original.payments).toHaveLength(3)
  })
  it('deep clones the document so later local edits cannot change a created receipt snapshot', async () => {
    const original = invoice()
    const receipt = snapshot(original, original.payments[0]!.id)
    const hash = await contentHash(receipt)
    original.customer.name = 'Changed customer'
    original.payments[0]!.amount = 9000
    original.items[0]!.description = 'Changed description'
    expect(await contentHash(receipt)).toBe(hash)
    expect(receipt.invoice.payments[0]!.amount).toBe(2000)
  })
  it('shares an immutable signed receipt without including later payments', async () => {
    const original = invoice()
    const receipt = snapshot(original, original.payments[1]!.id)
    const url = await createShare(receipt)
    original.payments.push(payment('RCT-0004', 500))
    const read = await readShare(new URL(url).hash)
    expect(read.valid).toBe(true)
    expect(read.document.invoice.payments).toHaveLength(2)
    expect(await contentHash(read.document)).toBe(await contentHash(receipt))
  })
  it('rejects an orphan receipt instead of generating an incorrect balance', () => {
    expect(() => snapshot(invoice(), crypto.randomUUID())).toThrow()
  })
  it('validates totals on import, including excessive discount and overpayment', () => {
    const invalid = invoice()
    invalid.discount = 10001
    expect(() => validateBackup(backup([invalid]))).toThrow()
    invalid.discount = 0
    invalid.payments[0]!.amount = 10000
    expect(() => validateBackup(backup([invalid]))).toThrow()
  })
  it('rejects invoice numbers, receipt numbers and payment IDs colliding across records', () => {
    const first = invoice(), second = invoice()
    second.number = 'INV-0002'
    second.payments = second.payments.map((p, i) => ({ ...p, receiptNumber: `RCT-${i + 10}` }))
    expect(validateBackup(backup([first, second])).invoices).toHaveLength(2)
    second.payments[0]!.id = first.payments[0]!.id
    expect(() => validateBackup(backup([first, second]))).toThrow()
    second.payments[0]!.id = crypto.randomUUID()
    second.payments[0]!.receiptNumber = first.payments[0]!.receiptNumber
    expect(() => validateBackup(backup([first, second]))).toThrow()
    second.payments[0]!.receiptNumber = 'RCT-0010'
    second.number = first.number
    expect(() => validateBackup(backup([first, second]))).toThrow()
  })
})
