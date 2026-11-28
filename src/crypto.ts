import { createStore, get, update } from 'idb-keyval'
import LZString from 'lz-string'
import { z } from 'zod'
import { documentSchema } from './model'
import type { Document } from './model'
import { totals } from './money'

export const appStore = createStore('bill-me', 'private-data')
export const IDENTITY_KEY = 'signing-identity'
export const MAX_TEXT_BYTES = 300_000
export const MAX_HASH_LENGTH = 100_000
export const STORAGE_MAX_BYTES = 5 * 1024 * 1024
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const base64url = /^[A-Za-z0-9_-]+$/
const coordinateSchema = z.string().length(43).regex(base64url).refine(value => {
  try { return decode(value).byteLength === 32 } catch { return false }
})
const publicKeySchema = z.object({
  kty: z.literal('EC'), crv: z.literal('P-256'),
  x: coordinateSchema, y: coordinateSchema,
}).strict()
const packageSchema = z.object({
  version: z.literal(1), document: documentSchema,
  publicKey: publicKeySchema.optional(),
  signature: z.string().length(86).regex(base64url).optional(),
}).strict()
const makeEnvelopeSchema = (maxBytes: number) => z.object({
  version: z.literal(1), algorithm: z.literal('AES-256-GCM'),
  iterations: z.literal(600_000), salt: z.string().length(22).regex(base64url),
  iv: z.string().length(16).regex(base64url),
  ciphertext: z.string().min(22).max(Math.ceil((maxBytes + 16) * 4 / 3)).regex(base64url),
}).strict()
export const envelopeSchema = makeEnvelopeSchema(MAX_TEXT_BYTES)
export const storageEnvelopeSchema = makeEnvelopeSchema(STORAGE_MAX_BYTES)
function schemaForLimit(maxBytes: number) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > STORAGE_MAX_BYTES) throw new Error('Invalid payload limit')
  return maxBytes === MAX_TEXT_BYTES ? envelopeSchema : maxBytes === STORAGE_MAX_BYTES ? storageEnvelopeSchema : makeEnvelopeSchema(maxBytes)
}
export type Envelope = z.infer<typeof envelopeSchema>
export type SigningIdentity = { privateKey: CryptoKey; publicKey: JsonWebKey; fingerprint: string }

export function canonicalize(value: unknown): string {
  const seen = new Set<object>()
  function visit(input: unknown): string {
    if (input === null || typeof input === 'boolean' || typeof input === 'string') return JSON.stringify(input)
    if (typeof input === 'number' && Number.isFinite(input)) return JSON.stringify(input)
    if (typeof input !== 'object' || input === null || seen.has(input)) throw new Error('Invalid canonical value')
    seen.add(input)
    let result: string
    if (Array.isArray(input)) {
      result = `[${Array.from(input, visit).join(',')}]`
    } else {
      if (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null) throw new Error('Invalid canonical value')
      const object = input as Record<string, unknown>
      result = `{${Object.keys(object).sort().map(key => `${JSON.stringify(key)}:${visit(object[key])}`).join(',')}}`
    }
    seen.delete(input)
    return result
  }
  return visit(value)
}

function bytes(text: string, maxBytes = MAX_TEXT_BYTES): Uint8Array<ArrayBuffer> {
  if (text.length > maxBytes) throw new Error('Payload too large')
  let size = 0
  for (const char of text) {
    const point = char.codePointAt(0)!
    size += point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4
    if (size > maxBytes) throw new Error('Payload too large')
  }
  const result = encoder.encode(text)
  if (result.byteLength > maxBytes) throw new Error('Payload too large')
  return result
}
function encode(data: Uint8Array<ArrayBuffer>): string {
  const chunks: string[] = []
  for (let offset = 0; offset < data.length; offset += 32768) {
    chunks.push(String.fromCharCode(...data.subarray(offset, offset + 32768)))
  }
  return btoa(chunks.join('')).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
function decode(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - text.length % 4) % 4))
  const result = Uint8Array.from(binary, char => char.charCodeAt(0))
  if (encode(result) !== text) throw new Error('Invalid encoding')
  return result
}
function safeDocument(input: unknown): Document {
  const document = documentSchema.parse(input)
  totals(document.invoice, document.paymentId)
  return document
}
async function digest(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes(text))
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}
export async function contentHash(doc: Document): Promise<string> {
  return digest(canonicalize(safeDocument(doc)))
}
async function fingerprint(publicKey: JsonWebKey): Promise<string> {
  const hex = (await digest(canonicalize(publicKeySchema.parse(publicKey)))).slice(0, 16).toUpperCase()
  return hex.match(/.{4}/g)!.join('-')
}
async function generateIdentity(): Promise<SigningIdentity> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
  const exported = await crypto.subtle.exportKey('jwk', pair.publicKey)
  const publicKey = publicKeySchema.parse({ kty: exported.kty, crv: exported.crv, x: exported.x, y: exported.y })
  return { privateKey: pair.privateKey, publicKey, fingerprint: await fingerprint(publicKey) }
}
export async function getSigningIdentity(): Promise<SigningIdentity> {
  let identity = await get<SigningIdentity>(IDENTITY_KEY, appStore)
  if (!identity) {
    const candidate = await generateIdentity()
    await update<SigningIdentity>(IDENTITY_KEY, current => current ?? candidate, appStore)
    identity = await get<SigningIdentity>(IDENTITY_KEY, appStore)
  }
  if (!identity || identity.privateKey.extractable || identity.privateKey.type !== 'private' ||
      identity.privateKey.algorithm.name !== 'ECDSA' ||
      (identity.privateKey.algorithm as EcKeyAlgorithm).namedCurve !== 'P-256') throw new Error('Invalid signing identity')
  return { ...identity, publicKey: publicKeySchema.parse(identity.publicKey), fingerprint: await fingerprint(identity.publicKey) }
}
export async function rotateSigningIdentity(): Promise<SigningIdentity> {
  const identity = await generateIdentity()
  await update<SigningIdentity>(IDENTITY_KEY, () => identity, appStore)
  return identity
}

export async function deriveEncryptionKey(passphrase: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  if (!passphrase || passphrase.length > 1024 || salt.byteLength !== 16) throw new Error('Invalid passphrase or salt')
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 600_000, hash: 'SHA-256' }, material,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  )
}
export async function encryptWithKey(plaintext: string, key: CryptoKey, salt: Uint8Array<ArrayBuffer>, maxBytes = MAX_TEXT_BYTES): Promise<Envelope> {
  const schema = schemaForLimit(maxBytes)
  const data = bytes(plaintext, maxBytes)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, data)
  return schema.parse({
    version: 1, algorithm: 'AES-256-GCM', iterations: 600_000,
    salt: encode(salt), iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)),
  })
}
export async function decryptWithKey(input: unknown, key: CryptoKey, maxBytes = MAX_TEXT_BYTES): Promise<string> {
  const envelope = schemaForLimit(maxBytes).parse(input)
  const data = decode(envelope.ciphertext)
  if (data.length > maxBytes + 16 || data.length < 16) throw new Error('Payload too large')
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: decode(envelope.iv), tagLength: 128 }, key, data,
  )
  if (plaintext.byteLength > maxBytes) throw new Error('Payload too large')
  return decoder.decode(plaintext)
}
export function envelopeSalt(input: unknown, maxBytes = MAX_TEXT_BYTES): Uint8Array<ArrayBuffer> {
  return decode(schemaForLimit(maxBytes).parse(input).salt)
}
export async function encrypt(plaintext: string, passphrase: string, maxBytes = MAX_TEXT_BYTES): Promise<Envelope> {
  schemaForLimit(maxBytes)
  bytes(plaintext, maxBytes)
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return encryptWithKey(plaintext, await deriveEncryptionKey(passphrase, salt), salt, maxBytes)
}
export async function decrypt(envelope: unknown, passphrase: string, maxBytes = MAX_TEXT_BYTES): Promise<string> {
  const salt = envelopeSalt(envelope, maxBytes)
  return decryptWithKey(envelope, await deriveEncryptionKey(passphrase, salt), maxBytes)
}

// Nonextractable private keys cannot be recovered from this public-only identity file.
export async function exportPublicIdentity(passphrase: string): Promise<Envelope> {
  const { publicKey, fingerprint } = await getSigningIdentity()
  return encrypt(canonicalize({ version: 1, publicKey, fingerprint, privateKeyRecovery: false }), passphrase)
}

type Node = { prefix: number; char: number; first: number; length: number; size: number }
const charBytes = (char: number) => char < 128 ? 1 : char < 2048 ? 2 : 3
const pair = (first: number, second: number) => first >= 0xd800 && first <= 0xdbff && second >= 0xdc00 && second <= 0xdfff

// Decode the LZ bitstream using prefix references, not growing dictionary strings.
// Each expansion is checked against its UTF-8 budget before allocating its output.
function decompressBounded(input: string): string {
  if (!input || input.length > MAX_HASH_LENGTH || !/^[A-Za-z0-9+$-]+$/.test(input)) throw new Error('Invalid share or share too large')
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$'
  let position = 0
  function read(count: number): number {
    let result = 0
    for (let bit = 0; bit < count; bit++) {
      const index = Math.floor(position / 6)
      if (index >= input.length) throw new Error('Truncated share')
      const value = alphabet.indexOf(input[index]!)
      result += ((value >> (5 - position % 6)) & 1) * 2 ** bit
      position++
    }
    return result
  }
  const nodes: Array<Node | undefined> = [undefined, undefined, undefined]
  function literal(char: number): number {
    nodes.push({ prefix: -1, char, first: char, length: 1, size: charBytes(char) })
    return nodes.length - 1
  }
  function append(prefix: number, char: number): number {
    const node = nodes[prefix]!
    const size = node.size + charBytes(char) - (pair(node.char, char) ? 2 : 0)
    if (size > MAX_TEXT_BYTES || node.length + 1 > MAX_TEXT_BYTES) throw new Error('Share expands beyond limit')
    nodes.push({ prefix, char, first: node.first, length: node.length + 1, size })
    return nodes.length - 1
  }
  const initial = read(2)
  if (initial === 2) return ''
  if (initial !== 0 && initial !== 1) throw new Error('Invalid share')
  let previous = literal(read(initial === 0 ? 8 : 16))
  let size = 0
  let last = -1
  const chunks: string[] = []
  function output(index: number) {
    const node = nodes[index]!
    const nextSize = size + node.size - (pair(last, node.first) ? 2 : 0)
    if (nextSize > MAX_TEXT_BYTES) throw new Error('Share expands beyond limit')
    const chars: string[] = new Array(node.length)
    let cursor = index
    for (let i = node.length - 1; i >= 0; i--) {
      const part = nodes[cursor]!
      chars[i] = String.fromCharCode(part.char)
      cursor = part.prefix
    }
    chunks.push(chars.join(''))
    size = nextSize
    last = node.char
  }
  output(previous)
  let width = 3
  let remaining = 4
  while (true) {
    let code = read(width)
    if (code === 2) return chunks.join('')
    if (code === 0 || code === 1) {
      code = literal(read(code === 0 ? 8 : 16))
      remaining--
    }
    if (!remaining) { remaining = 2 ** width; width++ }
    const nextIndex = nodes.length
    let current = code
    if (!nodes[current]) {
      if (current !== nextIndex) throw new Error('Invalid share')
      current = append(previous, nodes[previous]!.first)
    }
    output(current)
    if (code !== nextIndex) append(previous, nodes[current]!.first)
    remaining--
    previous = current
    if (!remaining) { remaining = 2 ** width; width++ }
  }
}
function sharePayload(hash: string): unknown {
  const fragment = hash.startsWith('#') ? hash.slice(1) : hash
  const payload = fragment.startsWith('d=') ? fragment.slice(2) : fragment
  return JSON.parse(decompressBounded(payload)) as unknown
}
export function isEncryptedShare(hash: string): boolean {
  return envelopeSchema.safeParse(sharePayload(hash)).success
}
export async function createShare(doc: Document, passphrase?: string): Promise<string> {
  const document = safeDocument(doc)
  const identity = await getSigningIdentity()
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.privateKey, bytes(canonicalize(document)))
  const text = canonicalize({ version: 1, document, publicKey: identity.publicKey, signature: encode(new Uint8Array(signature)) })
  bytes(text)
  const payload = passphrase === undefined ? text : canonicalize(await encrypt(text, passphrase))
  bytes(payload)
  const compressed = LZString.compressToEncodedURIComponent(payload)
  if (compressed.length > MAX_HASH_LENGTH) throw new Error('Share too large')
  const url = new URL(location.href)
  url.search = ''
  url.hash = `d=${compressed}`
  return url.href
}
export async function readShare(hash: string, passphrase?: string): Promise<{ document: Document; valid: boolean; fingerprint: string }> {
  let input = sharePayload(hash)
  if (envelopeSchema.safeParse(input).success) {
    if (passphrase === undefined) throw new Error('Passphrase required')
    input = JSON.parse(await decrypt(input, passphrase)) as unknown
  }
  const parsed = packageSchema.parse(input)
  const document = safeDocument(parsed.document)
  if (!parsed.publicKey) return { document, valid: false, fingerprint: '' }
  const mark = await fingerprint(parsed.publicKey)
  if (!parsed.signature) return { document, valid: false, fingerprint: mark }
  try {
    const key = await crypto.subtle.importKey('jwk', parsed.publicKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, key, decode(parsed.signature), bytes(canonicalize(document)),
    )
    return { document, valid, fingerprint: mark }
  } catch {
    return { document, valid: false, fingerprint: mark }
  }
}
