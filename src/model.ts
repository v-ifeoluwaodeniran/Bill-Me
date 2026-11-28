import { z } from 'zod'
import { safeLogo } from './logo'

export const CURRENCIES = ['USD', 'EUR', 'GBP', 'NGN', 'GHS', 'KES', 'ZAR', 'CAD', 'AUD', 'INR', 'JPY', 'CHF', 'CNY', 'BRL', 'MXN', 'AED', 'BHD', 'KWD'] as const
const text = (max: number) => z.string().max(max)
const minor = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const bps = z.number().int().min(0).max(10000)
export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value =>
  value >= '2000-01-01' && value <= '2100-12-31' &&
  !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value)
export const httpsUrlSchema = text(500).refine(value => {
  if (value === '') return true
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && url.href === value }
  catch { return false }
})
export const contactSchema = z.object({
  name: text(200), email: text(200).refine(v => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)),
  phone: text(100), address: text(500),
}).strict()
export const businessSchema = contactSchema.extend({
  website: httpsUrlSchema, taxId: text(200),
  logo: z.string().max(600000).refine(safeLogo),
  currency: z.enum(CURRENCIES), taxBps: bps, paymentTerms: z.number().int().min(0).max(365),
  paymentInstructions: text(2000), footer: text(2000),
  invoicePrefix: text(30).min(1), receiptPrefix: text(30).min(1),
}).strict()
export const itemSchema = z.object({
  id: z.string().uuid(), description: text(500),
  quantity: z.number().finite().min(0).max(1000000).refine(v => Math.abs(v * 1000 - Math.round(v * 1000)) < 0.000001),
  unitPrice: minor.max(1e12), taxBps: bps,
}).strict()
export const paymentSchema = z.object({
  id: z.string().uuid(), receiptNumber: text(200).min(1), date: dateSchema,
  method: z.enum(['cash', 'bank transfer', 'card', 'mobile money', 'other']),
  amount: minor.refine(v => v > 0), reference: text(200),
}).strict()
export const invoiceSchema = z.object({
  id: z.string().uuid(), number: text(200).min(1), business: businessSchema,
  customer: contactSchema, issueDate: dateSchema, dueDate: dateSchema,
  currency: z.enum(CURRENCIES), items: z.array(itemSchema).min(1).max(200),
  discountType: z.enum(['fixed', 'percent']), discount: minor,
  taxBps: bps, shipping: minor, notes: text(2000), terms: text(2000),
  state: z.enum(['Draft', 'Sent']), payments: z.array(paymentSchema).max(100),
  template: z.enum(['Minimal', 'Classic', 'Modern']),
  accent: z.enum(['forest', 'blue', 'plum']),
}).strict().superRefine((v, ctx) => {
  if (v.discountType === 'percent' && v.discount > 10000) ctx.addIssue({ code: 'custom', message: 'Invalid discount' })
  if (v.dueDate < v.issueDate) ctx.addIssue({ code: 'custom', message: 'Invalid dates' })
  if (new Set(v.items.map(i => i.id)).size !== v.items.length ||
      new Set(v.payments.map(p => p.id)).size !== v.payments.length ||
      new Set(v.payments.map(p => p.receiptNumber)).size !== v.payments.length) ctx.addIssue({ code: 'custom', message: 'Duplicate identifiers' })
})
export const settingsSchema = z.object({
  business: businessSchema, nextInvoice: z.number().int().min(1).max(999999999),
  nextReceipt: z.number().int().min(1).max(999999999),
  lockMinutes: z.number().int().min(1).max(120), noticeAccepted: z.boolean(),
}).strict()
export const backupSchema = z.object({
  version: z.literal(1), invoices: z.array(invoiceSchema).max(5000), settings: settingsSchema,
}).strict().refine(v => new Set(v.invoices.map(i => i.id)).size === v.invoices.length &&
  new Set(v.invoices.map(i => i.number)).size === v.invoices.length &&
  new Set(v.invoices.flatMap(i => i.payments.map(p => p.receiptNumber))).size === v.invoices.reduce((n, i) => n + i.payments.length, 0))
export const documentSchema = z.object({
  version: z.literal(1), invoice: invoiceSchema, paymentId: z.string().uuid().nullable(),
}).strict().refine(v => v.paymentId === null || v.invoice.payments.some(p => p.id === v.paymentId))
export type Business = z.infer<typeof businessSchema>
export type Invoice = z.infer<typeof invoiceSchema>
export type Payment = z.infer<typeof paymentSchema>
export type Settings = z.infer<typeof settingsSchema>
export type Backup = z.infer<typeof backupSchema>
export type Document = z.infer<typeof documentSchema>
export const emptyContact = { name: '', email: '', phone: '', address: '' }
export const defaultBusiness: Business = {
  ...emptyContact, website: '', taxId: '', logo: '', currency: 'USD', taxBps: 0, paymentTerms: 30,
  paymentInstructions: '', footer: '', invoicePrefix: 'INV-', receiptPrefix: 'RCT-',
}
export const defaultSettings: Settings = { business: defaultBusiness, nextInvoice: 1, nextReceipt: 1, lockMinutes: 5, noticeAccepted: false }
export const today = () => new Date().toISOString().slice(0, 10)
export function newInvoice(settings: Settings): Invoice {
  const issueDate = today()
  const due = new Date(`${issueDate}T00:00:00Z`)
  due.setUTCDate(due.getUTCDate() + settings.business.paymentTerms)
  return {
    id: crypto.randomUUID(), number: `${settings.business.invoicePrefix}${String(settings.nextInvoice).padStart(4, '0')}`,
    business: structuredClone(settings.business), customer: { ...emptyContact }, issueDate, dueDate: due.toISOString().slice(0, 10),
    currency: settings.business.currency, items: [{ id: crypto.randomUUID(), description: '', quantity: 1, unitPrice: 0, taxBps: 0 }],
    discountType: 'fixed', discount: 0, taxBps: settings.business.taxBps, shipping: 0, notes: '', terms: '',
    state: 'Draft', payments: [], template: 'Minimal', accent: 'forest',
  }
}
