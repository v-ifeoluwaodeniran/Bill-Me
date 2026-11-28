import { afterEach, describe, expect, it, vi } from 'vitest'
import { csvCell, downloadFile, exportCsv } from './exports'
import { defaultSettings, newInvoice } from './model'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })
describe('inert file downloads', () => {
  it('cannot expose an HTML Blob as a navigable HTML download URL', () => {
    vi.useFakeTimers()
    const click = vi.fn()
    vi.stubGlobal('document', { createElement: () => ({ href: '', download: '', click }) })
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:inert-export')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    downloadFile('receipt.pdf', new Blob(['<script>malicious()</script>'], { type: 'text/html' }), 'application/pdf')
    expect(create.mock.calls[0]?.[0].type).toBe('application/octet-stream')
    expect(click).toHaveBeenCalledOnce()
    expect(() => downloadFile('unsafe.html', 'text', 'text/html')).toThrow()
    vi.runAllTimers()
  })
})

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
