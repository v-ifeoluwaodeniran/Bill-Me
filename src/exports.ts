import { jsPDF } from 'jspdf'
import type { Document, Invoice } from './model'
import { documentSchema } from './model'
import { documentDetails, palette } from './document-layout'
import { status, totals } from './money'
import documentFont from './assets/document-font.ttf?inline'
import { rasterInfo } from './logo'

export function downloadFile(name: string, content: string | Blob, type = 'application/json') {
  if (!['application/json', 'text/csv;charset=utf-8', 'application/pdf'].includes(type)) throw new Error('Invalid export type')
  const blob = new Blob([content], { type: 'application/octet-stream' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100)
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export const csvCell = (value: string) => `"${(/^[=+\-@\t\r]/.test(value) ? "'" : '') + value.replace(/"/g, '""')}"`
export function exportCsv(invoices: Invoice[]): string {
  const rows = [['Type', 'Number', 'Invoice', 'Customer', 'Date', 'Currency', 'Total minor units', 'Paid minor units', 'Balance minor units', 'Status']]
  for (const invoice of invoices) {
    const t = totals(invoice)
    rows.push(['Invoice', invoice.number, invoice.number, invoice.customer.name, invoice.issueDate, invoice.currency, String(t.total), String(t.paid), String(t.balance), status(invoice)])
    for (const payment of invoice.payments) {
      const pt = totals(invoice, payment.id)
      rows.push(['Receipt', payment.receiptNumber, invoice.number, invoice.customer.name, payment.date, invoice.currency, String(payment.amount), String(pt.paid), String(pt.balance), 'Recorded'])
    }
  }
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n')
}
export async function sanitizeLogo(file: File): Promise<string> {
  if (file.size > 1024 * 1024 || file.size < 12) throw new Error('Invalid image')
  const data = await file.arrayBuffer()
  const info = rasterInfo(new Uint8Array(data))
  if (info.width > 4096 || info.height > 4096 || info.width * info.height > 4_000_000) throw new Error('Invalid image')
  const scale = Math.min(1, 300 / info.width, 300 / info.height)
  const width = Math.max(1, Math.round(info.width * scale))
  const height = Math.max(1, Math.round(info.height * scale))
  const bitmap = await createImageBitmap(new Blob([data], { type: `image/${info.type.toLowerCase()}` }), { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' })
  try {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Invalid image')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png')
  } finally { bitmap.close() }
}
export async function downloadPdf(document: Document, fingerprint: string): Promise<void> {
  documentSchema.parse(document)
  const { invoice: i, payment, amounts, title, number, date, summary, money } = documentDetails(document)
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
  pdf.addFileToVFS('document.ttf', documentFont.split(',')[1] ?? '')
  pdf.addFont('document.ttf', 'Document', 'normal')
  pdf.setFont('Document')
  const accent = palette[i.accent]
  let y = 18
  const page = () => { pdf.addPage(); y = 18 }
  const line = (text: string, size = 10, color = '#172c27') => {
    pdf.setFontSize(size)
    pdf.setTextColor(color)
    const wrapped: string[] = pdf.splitTextToSize(text || ' ', 174)
    for (const part of wrapped) {
      if (y > 266) page()
      pdf.text(part, 18, y)
      y += size * 0.48 + 2
    }
  }
  if (i.template === 'Modern') { pdf.setFillColor(accent); pdf.rect(0, 0, 210, 6, 'F') }
  if (i.template === 'Classic') { pdf.setDrawColor(accent); pdf.rect(12, 12, 186, 272) }
  if (i.business.logo) {
    const properties = pdf.getImageProperties(i.business.logo)
    const ratio = Math.min(25 / properties.width, 25 / properties.height)
    pdf.addImage(i.business.logo, properties.fileType, 164, 18, properties.width * ratio, properties.height * ratio)
    y = 49
  }
  line(`${title.toUpperCase()} · ${number}`, 20, accent)
  line(i.business.name, 15, accent)
  for (const text of [i.business.address, i.business.email, i.business.phone, i.business.website, i.business.taxId && `Tax/VAT ID: ${i.business.taxId}`]) if (text) line(text)
  y += 3
  line(`Date: ${date} · ${payment ? `Invoice: ${i.number}` : `Due: ${i.dueDate}`}`)
  line(`${payment ? 'Received from' : 'Bill to'}: ${i.customer.name}`, 12, accent)
  for (const text of [i.customer.address, i.customer.email, i.customer.phone]) if (text) line(text)
  y += 3
  line('DESCRIPTION / QUANTITY / UNIT PRICE / LINE TAX', 10, accent)
  for (const item of i.items) {
    line(item.description)
    line(`${item.quantity} × ${money(item.unitPrice)} · Tax ${item.taxBps / 100}%`)
    y += 2
  }
  line(`Document tax: ${i.taxBps / 100}% · Currency: ${i.currency}`)
  y += 3
  for (const [label, value] of summary) line(`${label}: ${value}`, label === 'Total' || label === 'Balance due' ? 12 : 10, accent)
  if (amounts.balance === 0 && i.payments.length > 0) line('PAID', 20, accent)
  if (payment) { line(`Payment recorded by sender: ${payment.method} · ${payment.date}`); line(`Reference: ${payment.reference || '—'}`) }
  for (const [heading, value] of [['Payment instructions', i.business.paymentInstructions], ['Notes', i.notes], ['Terms', i.terms], ['Footer', i.business.footer]]) {
    if (value) { y += 3; line(heading ?? '', 12, accent); line(value) }
  }
  const pages = pdf.getNumberOfPages()
  for (let n = 1; n <= pages; n++) {
    pdf.setPage(n)
    pdf.setFontSize(8)
    pdf.setTextColor('#172c27')
    pdf.text(`Key fingerprint: ${fingerprint || 'Unavailable'} · ${n}/${pages}`, 18, 280)
    pdf.text('Unsigned PDF: verify the original signed link. Fingerprint alone proves nothing.', 18, 285)
    pdf.text('Integrity, not identity. Bill-Me does not verify businesses or process payments.', 18, 290)
  }
  downloadFile(`${number}.pdf`, pdf.output('blob'), 'application/pdf')
}
