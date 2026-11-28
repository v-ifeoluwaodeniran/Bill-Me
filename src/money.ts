import type { Invoice } from './model'
import { today } from './model'

function safe(value: bigint): number {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Invalid amount')
  return Number(value)
}
const round = (n: bigint, d: bigint) => (n + d / 2n) / d
export function totals(invoice: Invoice, paymentId: string | null = null) {
  const lines = invoice.items.map(item => round(BigInt(item.unitPrice) * BigInt(Math.round(item.quantity * 1000)), 1000n))
  const subtotal = lines.reduce((a, b) => a + b, 0n)
  const discount = invoice.discountType === 'percent' ? round(subtotal * BigInt(invoice.discount), 10000n) : BigInt(invoice.discount)
  if (discount > subtotal) throw new Error('Invalid discount')
  const net = subtotal - discount
  // Cumulative allocation keeps each line's discount within that line's value.
  let allocated = 0n
  let cumulative = 0n
  const lineTax = invoice.items.reduce((sum, item, index) => {
    const line = lines[index] ?? 0n
    cumulative += line
    const nextAllocated = subtotal ? discount * cumulative / subtotal : 0n
    const share = nextAllocated - allocated
    allocated = nextAllocated
    return sum + round((line - share) * BigInt(item.taxBps), 10000n)
  }, 0n)
  const tax = lineTax + round(net * BigInt(invoice.taxBps), 10000n)
  const total = net + tax + BigInt(invoice.shipping)
  const paymentIndex = paymentId === null ? invoice.payments.length - 1 : invoice.payments.findIndex(p => p.id === paymentId)
  if (paymentId !== null && paymentIndex < 0) throw new Error('Invalid payment')
  const paid = invoice.payments.slice(0, paymentIndex + 1).reduce((sum, p) => sum + BigInt(p.amount), 0n)
  const allPaid = invoice.payments.reduce((sum, p) => sum + BigInt(p.amount), 0n)
  if (allPaid > total) throw new Error('Invalid payments')
  return { subtotal: safe(subtotal), discount: safe(discount), tax: safe(tax), total: safe(total), paid: safe(paid), balance: safe(total - paid) }
}
export function status(invoice: Invoice) {
  const t = totals(invoice)
  if (t.balance === 0 && invoice.payments.length > 0) return 'Paid'
  if (invoice.state === 'Draft') return 'Draft'
  if (invoice.dueDate < today() && t.balance > 0) return 'Overdue'
  return t.paid > 0 ? 'Partially Paid' : 'Sent'
}
export function currencyDigits(currency: string): number {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
}
export function formatMoney(amount: number, currency: string) {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('Invalid amount')
  const digits = currencyDigits(currency)
  const scale = 10n ** BigInt(digits)
  const minor = BigInt(amount)
  const fraction = String(minor % scale).padStart(digits, '0')
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).formatToParts(minor / scale)
    .map(part => part.type === 'fraction' ? fraction : part.value).join('')
}
export function parseMoney(value: string, currency: string): number {
  const digits = currencyDigits(currency)
  const pattern = digits ? new RegExp(`^\\d+(?:\\.\\d{1,${digits}})?$`) : /^\d+$/
  if (!pattern.test(value)) throw new Error('Invalid amount')
  const [whole = '0', fraction = ''] = value.split('.')
  return safe(BigInt(whole) * 10n ** BigInt(digits) + BigInt(fraction.padEnd(digits, '0') || '0'))
}
export function moneyInput(amount: number, currency: string): string {
  const digits = currencyDigits(currency)
  const value = String(amount).padStart(digits + 1, '0')
  return digits ? `${value.slice(0, -digits)}.${value.slice(-digits)}` : value
}
