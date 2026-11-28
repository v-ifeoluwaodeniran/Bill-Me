import { describe, expect, it } from 'vitest'
import { rasterInfo, safeLogo } from './logo'

function pngHeader(width: number, height: number) {
  const bytes = new Uint8Array(45)
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10])
  const view = new DataView(bytes.buffer)
  view.setUint32(8, 13)
  bytes.set([73, 72, 68, 82], 12)
  view.setUint32(16, width); view.setUint32(20, height)
  bytes.set([73, 69, 78, 68], bytes.length - 8)
  return bytes
}
describe('raster logo boundaries', () => {
  it('checks magic bytes and dimensions before browser image decoding', () => {
    expect(rasterInfo(pngHeader(10, 10000))).toEqual({ type: 'PNG', width: 10, height: 10000 })
    expect(() => rasterInfo(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toThrow()
  })
  it('rejects corrupt and oversized imported raster logos', () => {
    const logo = (width: number) => `data:image/png;base64,${btoa(String.fromCharCode(...pngHeader(width, 20)))}`
    expect(safeLogo(logo(300))).toBe(true)
    expect(safeLogo(logo(301))).toBe(false)
    expect(safeLogo('data:image/png;base64,YQ==')).toBe(false)
    expect(safeLogo('data:image/svg+xml;base64,YQ==')).toBe(false)
  })
})
