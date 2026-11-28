export function rasterInfo(bytes: Uint8Array): { type: 'PNG' | 'JPEG' | 'WEBP'; width: number; height: number } {
  if (bytes.length < 24) throw new Error('Invalid image')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const ascii = (offset: number, length: number) => String.fromCharCode(...bytes.slice(offset, offset + length))
  let type: 'PNG' | 'JPEG' | 'WEBP'
  let width = 0
  let height = 0
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((n, index) => bytes[index] === n)) {
    if (view.getUint32(8) !== 13 || ascii(12, 4) !== 'IHDR' || bytes.length < 45 || ascii(bytes.length - 8, 4) !== 'IEND') throw new Error('Invalid image')
    type = 'PNG'; width = view.getUint32(16); height = view.getUint32(20)
  } else if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) {
    type = 'JPEG'
    let offset = 2
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 255) throw new Error('Invalid image')
      while (bytes[offset] === 255) offset++
      const marker = bytes[offset++]
      if (marker === undefined || marker === 0xda || marker === 0xd9) break
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue
      if (offset + 2 > bytes.length) break
      const length = view.getUint16(offset)
      if (length < 2 || offset + length > bytes.length) throw new Error('Invalid image')
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        if (length < 8) throw new Error('Invalid image')
        height = view.getUint16(offset + 3); width = view.getUint16(offset + 5)
        break
      }
      offset += length
    }
  } else if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP' && bytes.length >= 30) {
    type = 'WEBP'
    const format = ascii(12, 4)
    if (format === 'VP8X') {
      if ((bytes[20]! & 2) !== 0) throw new Error('Animated image not supported')
      width = 1 + bytes[24]! + (bytes[25]! << 8) + (bytes[26]! << 16)
      height = 1 + bytes[27]! + (bytes[28]! << 8) + (bytes[29]! << 16)
    } else if (format === 'VP8L' && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true)
      width = (bits & 0x3fff) + 1; height = ((bits >>> 14) & 0x3fff) + 1
    } else if (format === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      width = view.getUint16(26, true) & 0x3fff; height = view.getUint16(28, true) & 0x3fff
    }
  } else throw new Error('Invalid image')
  if (!width || !height) throw new Error('Invalid image')
  return { type, width, height }
}

export function safeLogo(value: string): boolean {
  if (!value) return true
  try {
    const match = /^data:image\/(png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(value)
    if (!match?.[2]) return false
    const bytes = Uint8Array.from(atob(match[2]), char => char.charCodeAt(0))
    const info = rasterInfo(bytes)
    return info.type.toLowerCase() === match[1] && info.width <= 300 && info.height <= 300
  } catch { return false }
}
