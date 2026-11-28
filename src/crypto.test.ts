import { webcrypto } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import LZString from 'lz-string'
import { defaultSettings, newInvoice } from './model'
import type { Document } from './model'
import {
  canonicalize, contentHash, createShare, decrypt, encrypt, exportPublicIdentity,
  getSigningIdentity, isEncryptedShare, MAX_HASH_LENGTH, MAX_TEXT_BYTES, readShare, rotateSigningIdentity, STORAGE_MAX_BYTES,
} from './crypto'
import { deleteAllData, disableLock, enableLock, isLocked, isLockEnabled, loadData, lock, saveData } from './storage'

const database = vi.hoisted(() => new Map<string, unknown>())
vi.mock('idb-keyval', () => ({
  createStore: vi.fn(() => ({})),
  get: vi.fn(async (key: string) => database.get(key)),
  update: vi.fn(async (key: string, updater: (value: unknown) => unknown) => {
    database.set(key, updater(database.get(key)))
  }),
  clear: vi.fn(async () => database.clear()),
}))
beforeEach(() => {
  vi.unstubAllGlobals()
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('location', { href: 'https://bill-me.example/app/' })
  database.clear()
  lock()
})
function document(): Document {
  const invoice = newInvoice(defaultSettings)
  invoice.items[0]!.unitPrice = 1000
  return { version: 1, invoice, paymentId: null }
}
function fragment(value: unknown): string {
  return `#d=${LZString.compressToEncodedURIComponent(JSON.stringify(value))}`
}
function unpack(url: string): Record<string, unknown> {
  return JSON.parse(LZString.decompressFromEncodedURIComponent(new URL(url).hash.slice(3))) as Record<string, unknown>
}
describe('canonical document signatures', () => {
  it('sorts nested objects and rejects non-JSON input', () => {
    expect(canonicalize({ z: [true, { b: 1, a: 2 }], a: null })).toBe('{"a":null,"z":[true,{"a":2,"b":1}]}')
    expect(() => canonicalize({ a: undefined })).toThrow()
    expect(() => canonicalize(NaN)).toThrow()
    const cyclic: unknown[] = []
    cyclic.push(cyclic)
    expect(() => canonicalize(cyclic)).toThrow()
  })
  it('hashes deterministically, including reordered keys', async () => {
    const doc = document()
    expect(await contentHash(doc)).toMatch(/^[a-f0-9]{64}$/)
    expect(await contentHash(doc)).toBe(await contentHash({ paymentId: doc.paymentId, invoice: doc.invoice, version: 1 }))
    expect(await contentHash({ ...doc, invoice: { ...doc.invoice, notes: 'Changed' } })).not.toBe(await contentHash(doc))
  })
  it('uses a persistent nonextractable P-256 signing key and verifies using node webcrypto', async () => {
    const identity = await getSigningIdentity()
    expect(identity.privateKey.extractable).toBe(false)
    expect(identity.privateKey.algorithm).toEqual({ name: 'ECDSA', namedCurve: 'P-256' })
    await expect(crypto.subtle.exportKey('jwk', identity.privateKey)).rejects.toThrow()
    expect((await getSigningIdentity()).privateKey).toBe(identity.privateKey)
    const share = await createShare(document())
    expect(new URL(share).origin).toBe('https://bill-me.example')
    const result = await readShare(new URL(share).hash)
    expect(result.valid).toBe(true)
    expect(result.fingerprint).toBe(identity.fingerprint)
    expect(result.fingerprint).toMatch(/^[A-F0-9]{4}(?:-[A-F0-9]{4}){3}$/)
    const expectedFingerprint = Array.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalize(identity.publicKey)))),
      byte => byte.toString(16).padStart(2, '0'),
    ).join('').slice(0, 16).toUpperCase().match(/.{4}/g)!.join('-')
    expect(result.fingerprint).toBe(expectedFingerprint)
    const payload = unpack(share)
    const signature = Uint8Array.from(atob((payload.signature as string).replaceAll('-', '+').replaceAll('_', '/') + '=='), char => char.charCodeAt(0))
    const publicKey = await crypto.subtle.importKey('jwk', identity.publicKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, signature, new TextEncoder().encode(canonicalize(payload.document)))).toBe(true)
  })
  it('reports tampering and missing signatures without trusting unsafe documents', async () => {
    const doc = document()
    const payload = unpack(await createShare(doc))
    ;(payload.document as Document).invoice.notes = 'Altered'
    expect((await readShare(fragment(payload))).valid).toBe(false)
    delete payload.signature
    expect((await readShare(fragment(payload))).valid).toBe(false)
    delete payload.publicKey
    expect((await readShare(fragment(payload))).fingerprint).toBe('')
    ;(payload.document as Document).invoice.discount = 999999
    await expect(readShare(fragment(payload))).rejects.toThrow()
    await expect(readShare(fragment({ version: 1, document: doc, extra: true }))).rejects.toThrow()
    await expect(createShare({ ...doc, invoice: { ...doc.invoice, items: [{ ...doc.invoice.items[0]!, unitPrice: -1 }] } })).rejects.toThrow()
  })
  it('rotates signing identity without breaking verification of old shares', async () => {
    const old = await getSigningIdentity()
    const share = await createShare(document())
    const replacement = await rotateSigningIdentity()
    expect(replacement.privateKey.extractable).toBe(false)
    expect(replacement.fingerprint).not.toBe(old.fingerprint)
    expect((await getSigningIdentity()).fingerprint).toBe(replacement.fingerprint)
    expect((await readShare(new URL(share).hash)).valid).toBe(true)
  })
  it('removes entry URL query parameters from generated share links', async () => {
    vi.stubGlobal('location', { href: 'https://bill-me.example/app/?tracking=private&campaign=test#old' })
    const url = new URL(await createShare(document()))
    expect(url.origin).toBe('https://bill-me.example')
    expect(url.pathname).toBe('/app/')
    expect(url.search).toBe('')
    expect(url.hash.startsWith('#d=')).toBe(true)
    expect((await readShare(url.hash)).valid).toBe(true)
  })
  it('rejects public key metadata and noncanonical coordinates', async () => {
    const payload = unpack(await createShare(document()))
    const publicKey = payload.publicKey as JsonWebKey
    await expect(readShare(fragment({ ...payload, publicKey: { ...publicKey, kid: 'arbitrary' } }))).rejects.toThrow()
    const noncanonical = `${publicKey.x!.slice(0, -1)}${publicKey.x!.endsWith('B') ? 'C' : 'B'}`
    await expect(readShare(fragment({ ...payload, publicKey: { ...publicKey, x: noncanonical } }))).rejects.toThrow()
  })
  it('rejects money overflow and invalid payment references', async () => {
    const doc = document()
    doc.invoice.items[0]!.unitPrice = 1e12
    doc.invoice.items[0]!.quantity = 1e6
    await expect(contentHash(doc)).rejects.toThrow()
    await expect(readShare(fragment({ version: 1, document: doc }))).rejects.toThrow()
    doc.invoice.items[0]!.quantity = 1
    doc.paymentId = crypto.randomUUID()
    await expect(createShare(doc)).rejects.toThrow()
  })
})
describe('bounded share decoding', () => {
  it('rejects oversized compressed and expansion-bomb input', async () => {
    await expect(readShare(`#d=${'A'.repeat(MAX_HASH_LENGTH + 1)}`)).rejects.toThrow()
    const bomb = fragment({ notes: 'x'.repeat(MAX_TEXT_BYTES * 10) })
    expect(bomb.length).toBeLessThan(MAX_HASH_LENGTH)
    await expect(readShare(bomb)).rejects.toThrow('Share expands beyond limit')
    expect(() => isEncryptedShare(bomb)).toThrow('Share expands beyond limit')
    await expect(readShare('#d=A')).rejects.toThrow()
  })
  it('handles unicode and large valid dictionary expansions', async () => {
    const doc = document()
    doc.invoice.notes = '😀é中'.repeat(200)
    doc.invoice.business.logo = `data:image/png;base64,${'A'.repeat(200_000)}`
    expect((await readShare(new URL(await createShare(doc)).hash)).document).toEqual(doc)
    doc.invoice.business.logo = `data:image/png;base64,${'A'.repeat(MAX_TEXT_BYTES)}`
    await expect(createShare(doc)).rejects.toThrow('Payload too large')
  })
  it('bounds incompressible outgoing shares', async () => {
    const doc = document()
    const random = crypto.getRandomValues(new Uint8Array(60_000))
    let text = ''
    for (const byte of random) text += String.fromCharCode(byte)
    doc.invoice.business.logo = `data:image/png;base64,${btoa(text).repeat(3)}`
    await expect(createShare(doc)).rejects.toThrow('Share too large')
  })
  it('decodes diverse literal and prefix dictionary transitions', async () => {
    const doc = document()
    const symbols = ['a', 'z', 'é', '中', '😀', '\\', '"', '\n', '\ud800', '\udfff']
    let seed = 1729
    for (let round = 0; round < 30; round++) {
      let text = ''
      for (let i = 0; i < 500; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0
        text += symbols[seed % symbols.length]
      }
      doc.invoice.notes = text
      const decoded = await readShare(fragment({ version: 1, document: doc }))
      expect(decoded.document.invoice.notes).toBe(text)
      expect(decoded.valid).toBe(false)
    }
  })
})
describe('authenticated encryption', () => {
  it('uses fixed KDF parameters, fresh salts and IVs and rejects tampering', async () => {
    const first = await encrypt('private 😀 data', 'strong passphrase')
    const second = await encrypt('private 😀 data', 'strong passphrase')
    expect(first.iterations).toBe(600_000)
    expect(first.salt).toHaveLength(22)
    expect(first.iv).toHaveLength(16)
    expect(first.salt).not.toBe(second.salt)
    expect(first.iv).not.toBe(second.iv)
    expect(await decrypt(first, 'strong passphrase')).toBe('private 😀 data')
    await expect(decrypt(first, 'wrong')).rejects.toThrow()
    await expect(decrypt({ ...first, ciphertext: `${first.ciphertext[0] === 'A' ? 'B' : 'A'}${first.ciphertext.slice(1)}` }, 'strong passphrase')).rejects.toThrow()
    await expect(decrypt({ ...first, iterations: 1 }, 'strong passphrase')).rejects.toThrow()
    await expect(decrypt({ ...first, unexpected: true }, 'strong passphrase')).rejects.toThrow()
    await expect(encrypt('é'.repeat(MAX_TEXT_BYTES), 'strong passphrase')).rejects.toThrow()
    await expect(encrypt('x', '')).rejects.toThrow()
  })
  it('roundtrips encrypted shares and rejects oversized encrypted payloads', async () => {
    const doc = document()
    const url = await createShare(doc, 'private link')
    expect(isEncryptedShare(new URL(url).hash)).toBe(true)
    expect((await readShare(new URL(url).hash, 'private link')).document).toEqual(doc)
    await expect(readShare(new URL(url).hash)).rejects.toThrow('Passphrase required')
    await expect(readShare(new URL(url).hash, 'wrong')).rejects.toThrow()
    const envelope = unpack(url)
    await expect(readShare(fragment({ ...envelope, ciphertext: 'A'.repeat(400_023) }), 'private link')).rejects.toThrow()
  })
  it('exports public-only identity, never private recovery material', async () => {
    const file = JSON.parse(await decrypt(await exportPublicIdentity('file passphrase'), 'file passphrase'))
    expect(file.privateKeyRecovery).toBe(false)
    expect(file.publicKey.d).toBeUndefined()
    expect(file.privateKey).toBeUndefined()
    expect(file.fingerprint).toBe((await getSigningIdentity()).fingerprint)
  })
})
describe('atomic encrypted storage', () => {
  it('supports multi-invoice backups larger than share limits while enforcing 5MiB', async () => {
    const invoices = Array.from({ length: 3 }, (_, index) => {
      const invoice = document().invoice
      invoice.number = `INV-${index}`
      invoice.business.logo = `data:image/png;base64,${'A'.repeat(400_000)}`
      return invoice
    })
    const data = { version: 1 as const, invoices, settings: structuredClone(defaultSettings) }
    expect(canonicalize(data).length).toBeGreaterThan(MAX_TEXT_BYTES)
    await saveData(data)
    expect(await loadData()).toEqual(data)
    await enableLock('large backup', data)
    lock()
    expect(await loadData('large backup')).toEqual(data)
    await saveData(data)
    const oversized = { ...data, invoices: Array.from({ length: 20 }, (_, index) => ({
      ...invoices[0]!, id: crypto.randomUUID(), number: `BIG-${index}`,
    })) }
    expect(canonicalize(oversized).length).toBeGreaterThan(STORAGE_MAX_BYTES)
    await expect(saveData(oversized)).rejects.toThrow('Backup too large')
    expect(await loadData()).toEqual(data)
    const stored = database.get('backup') as { envelope: Record<string, unknown> }
    database.set('backup', {
      locked: true,
      envelope: { ...stored.envelope, ciphertext: 'A'.repeat(Math.ceil((STORAGE_MAX_BYTES + 16) * 4 / 3) + 1) },
    })
    await expect(loadData('large backup')).rejects.toThrow()
  })
  it('creates a signing identity on initial data load before any share', async () => {
    expect((await loadData()).invoices).toEqual([])
    expect(database.has('signing-identity')).toBe(true)
    expect((await getSigningIdentity()).privateKey.extractable).toBe(false)
  })
  it('replaces plaintext, locks session access and preserves the nonextractable signing key', async () => {
    const data = { version: 1 as const, invoices: [document().invoice], settings: structuredClone(defaultSettings) }
    await saveData(data)
    const identity = await getSigningIdentity()
    await enableLock('storage secret', data)
    expect(await isLockEnabled()).toBe(true)
    expect(await isLocked()).toBe(false)
    expect(JSON.stringify(database.get('backup'))).not.toContain(data.invoices[0]!.id)
    data.invoices[0]!.notes = 'second revision'
    await saveData(data)
    expect(await loadData()).toEqual(data)
    lock()
    expect(await isLocked()).toBe(true)
    await expect(loadData()).rejects.toThrow('Data is locked')
    await expect(saveData(data)).rejects.toThrow('Data is locked')
    await expect(disableLock(data)).rejects.toThrow()
    await expect(loadData('wrong')).rejects.toThrow()
    expect(await isLocked()).toBe(true)
    expect(await loadData('storage secret')).toEqual(data)
    expect((await getSigningIdentity()).privateKey).toBe(identity.privateKey)
    await disableLock(data)
    expect(await isLockEnabled()).toBe(false)
    expect(await loadData()).toEqual(data)
    await deleteAllData()
    expect(database.size).toBe(0)
    expect((await loadData()).invoices).toEqual([])
  })
  it('does not save plaintext when lock races with save', async () => {
    const data = { version: 1 as const, invoices: [], settings: structuredClone(defaultSettings) }
    await enableLock('storage secret', data)
    const saving = saveData(data)
    lock()
    await expect(saving).rejects.toThrow()
    expect((database.get('backup') as { locked: boolean }).locked).toBe(true)
  })
  it('does not let a stale session disable or overwrite another tab’s lock', async () => {
    const data = { version: 1 as const, invoices: [], settings: structuredClone(defaultSettings) }
    await enableLock('old passphrase', data)
    const replacement = await encrypt(canonicalize(data), 'new passphrase')
    database.set('backup', { locked: true, envelope: replacement })
    expect(await isLocked()).toBe(true)
    await expect(saveData(data)).rejects.toThrow('Data is locked')
    await expect(disableLock(data)).rejects.toThrow('Unlock before disabling lock')
    await expect(enableLock('another passphrase', data)).rejects.toThrow('Unlock before changing passphrase')
    expect(await loadData('new passphrase')).toEqual(data)
  })
  it('unregisters service workers and deletes only Bill-Me caches on reset', async () => {
    const unregister = vi.fn(async () => true)
    const removeCache = vi.fn(async () => true)
    vi.stubGlobal('navigator', { serviceWorker: { getRegistrations: vi.fn(async () => [{ unregister }]) } })
    vi.stubGlobal('caches', { keys: vi.fn(async () => ['bill-me-old', 'bill-me-current', 'unrelated-app']), delete: removeCache })
    await loadData()
    await deleteAllData()
    expect(database.size).toBe(0)
    expect(unregister).toHaveBeenCalledOnce()
    expect(removeCache.mock.calls).toEqual([['bill-me-old'], ['bill-me-current']])
  })
})
