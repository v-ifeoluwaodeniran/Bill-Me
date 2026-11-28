import { DEFAULT_BUSINESS_PROFILE, ISO_4217_ALLOW_LIST } from '../config'
import type { AppState, BusinessProfile, CurrencyCode, InvoiceDraft, InvoiceLine } from '../types'

const toSafeString = (value: unknown, maxLen: number): string => {
  if (typeof value !== 'string') {
    return ''
  }
  return value.trim().slice(0, maxLen)
}

const clampNumber = (value: unknown, min: number, max: number): number => {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric)) {
    return min
  }
  return Math.min(max, Math.max(min, numeric))
}

const todayIso = (): string => {
  const now = new Date()
  const y = now.getUTCFullYear()
  const m = String(now.getUTCMonth() + 1).padStart(2, '0')
  const d = String(now.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

const addDaysIso = (iso: string, days: number): string => {
  const base = new Date(`${iso}T00:00:00Z`)
  if (Number.isNaN(base.valueOf())) {
    return iso
  }
  base.setUTCDate(base.getUTCDate() + days)
  const y = base.getUTCFullYear()
  const m = String(base.getUTCMonth() + 1).padStart(2, '0')
  const d = String(base.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

const safeDate = (value: unknown, fallback: string): string => {
  const text = toSafeString(value, 20)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return fallback
  }
  const date = new Date(`${text}T00:00:00Z`)
  if (Number.isNaN(date.valueOf())) {
    return fallback
  }
  if (date.getUTCFullYear() < 2000 || date.getUTCFullYear() > 2100) {
    return fallback
  }
  return text
}

const sanitizeLine = (line: Partial<InvoiceLine> | undefined): InvoiceLine => {
  return {
    id: toSafeString(line?.id, 100) || crypto.randomUUID(),
    description: toSafeString(line?.description, 500),
    quantity: clampNumber(line?.quantity, 0, 1_000_000),
    unitPriceMinor: Math.round(clampNumber(line?.unitPriceMinor, 0, 1_000_000_000_000)),
    taxPercent: clampNumber(line?.taxPercent ?? 0, 0, 100),
  }
}

export const clampCurrency = (value: unknown): CurrencyCode => {
  const candidate = toSafeString(value, 3).toUpperCase() as CurrencyCode
  if (ISO_4217_ALLOW_LIST.includes(candidate)) {
    return candidate
  }
  return 'USD'
}

export const sanitizeBusinessProfile = (
  business: Partial<BusinessProfile> | undefined,
): BusinessProfile => {
  return {
    ...DEFAULT_BUSINESS_PROFILE,
    name: toSafeString(business?.name, 200),
    address: toSafeString(business?.address, 500),
    email: toSafeString(business?.email, 200),
    phone: toSafeString(business?.phone, 200),
    website: toSafeString(business?.website, 200),
    taxId: toSafeString(business?.taxId, 200),
    currency: clampCurrency(business?.currency),
    defaultTaxRatePercent: clampNumber(business?.defaultTaxRatePercent, 0, 100),
    paymentTermsDays: clampNumber(business?.paymentTermsDays, 0, 365),
    paymentInstructions: toSafeString(business?.paymentInstructions, 2000),
    footerNote: toSafeString(business?.footerNote, 2000),
    invoicePrefix: toSafeString(business?.invoicePrefix, 12) || 'INV-',
    receiptPrefix: toSafeString(business?.receiptPrefix, 12) || 'RCT-',
  }
}

export const blankInvoice = (currency: CurrencyCode): InvoiceDraft => {
  const issueDate = todayIso()
  return {
    id: crypto.randomUUID(),
    number: 'INV-0001',
    currency,
    issueDate,
    dueDate: addDaysIso(issueDate, 14),
    customerName: '',
    customerEmail: '',
    customerPhone: '',
    customerAddress: '',
    lines: [
      {
        id: crypto.randomUUID(),
        description: '',
        quantity: 1,
        unitPriceMinor: 0,
      },
    ],
    discountPercent: 0,
    shippingMinor: 0,
    notes: '',
    terms: '',
    amountPaidMinor: 0,
  }
}

export const sanitizeInvoiceDraft = (
  invoice: Partial<InvoiceDraft> | undefined,
): InvoiceDraft => {
  const issueDate = safeDate(invoice?.issueDate, todayIso())
  const lines = Array.isArray(invoice?.lines)
    ? invoice.lines.slice(0, 200).map((line) => sanitizeLine(line))
    : []

  return {
    id: toSafeString(invoice?.id, 100) || crypto.randomUUID(),
    number: toSafeString(invoice?.number, 50) || 'INV-0001',
    currency: clampCurrency(invoice?.currency),
    issueDate,
    dueDate: safeDate(invoice?.dueDate, addDaysIso(issueDate, 14)),
    customerName: toSafeString(invoice?.customerName, 200),
    customerEmail: toSafeString(invoice?.customerEmail, 200),
    customerPhone: toSafeString(invoice?.customerPhone, 200),
    customerAddress: toSafeString(invoice?.customerAddress, 500),
    lines: lines.length > 0 ? lines : [sanitizeLine(undefined)],
    discountPercent: clampNumber(invoice?.discountPercent, 0, 100),
    shippingMinor: Math.round(clampNumber(invoice?.shippingMinor, 0, 1_000_000_000_000)),
    notes: toSafeString(invoice?.notes, 2000),
    terms: toSafeString(invoice?.terms, 2000),
    amountPaidMinor: Math.round(clampNumber(invoice?.amountPaidMinor, 0, 1_000_000_000_000)),
  }
}

export type { AppState, InvoiceLine }
