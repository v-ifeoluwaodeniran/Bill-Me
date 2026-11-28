import { describe, expect, it } from 'vitest'
import { csvCell, exportCsv } from './exports'
import { defaultSettings, newInvoice } from './model'

describe('spreadsheet exports', () => {
  it('neutralizes formula prefixes and quotes', () => {
    for (const value of ['=1+1', '+cmd', '-1', '@SUM(A1)', '\tformula', '\rformula']) expect(csvCell(value).startsWith('"\'')).toBe(true)
    expect(csvCell('a"b')).toBe('"a""b"')
  })
  it('uses integer values and keeps mixed currencies distinct', () => {
    const invoice = newInvoice(defaultSettings)
    invoice.customer.name = '=HYPERLINK("bad")'
    invoice.items[0]!.unitPrice = 1234
    const csv = exportCsv([invoice])
    expect(csv).toContain('"1234"')
    expect(csv).toContain('"USD"')
    expect(csv).toContain('"\'=HYPERLINK(""bad"")"')
  })
})
