import type { Document } from './model'
import { formatMoney, totals } from './money'

export const palette = { forest: '#154e42', blue: '#154a80', plum: '#69316b' } as const
export function documentDetails(document: Document) {
  const invoice = document.invoice
  const payment = document.paymentId ? invoice.payments.find(p => p.id === document.paymentId) : undefined
  const amounts = totals(invoice, document.paymentId)
  const money = (n: number) => formatMoney(n, invoice.currency)
  return {
    invoice, payment, amounts, money,
    title: payment ? 'Receipt' : 'Invoice',
    number: payment?.receiptNumber ?? invoice.number,
    date: payment?.date ?? invoice.issueDate,
    summary: [
      ['Subtotal', money(amounts.subtotal)],
      ['Discount', money(amounts.discount)],
      ['Tax', money(amounts.tax)],
      ['Shipping', money(invoice.shipping)],
      ['Total', money(amounts.total)],
      ...(payment ? [['This payment', money(payment.amount)]] : []),
      ['Cumulative paid', money(amounts.paid)],
      ['Balance due', money(amounts.balance)],
    ],
  }
}
