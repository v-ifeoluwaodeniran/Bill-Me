import { clear, get, update } from 'idb-keyval'
import { z } from 'zod'
import { backupSchema, defaultSettings } from './model'
import type { Backup } from './model'
import { totals } from './money'
import {
  appStore, canonicalize, decryptWithKey, deriveEncryptionKey, encryptWithKey,
  envelopeSalt, storageEnvelopeSchema, getSigningIdentity, STORAGE_MAX_BYTES,
} from './crypto'
export { STORAGE_MAX_BYTES } from './crypto'

const DATA_KEY = 'backup'
const recordSchema = z.discriminatedUnion('locked', [
  z.object({ locked: z.literal(false), data: backupSchema }).strict(),
  z.object({ locked: z.literal(true), envelope: storageEnvelopeSchema }).strict(),
])
type StoredRecord = z.infer<typeof recordSchema>
let session: { key: CryptoKey; salt: Uint8Array<ArrayBuffer> } | undefined
let generation = 0
let queue = Promise.resolve()
function serial<T>(operation: () => Promise<T>): Promise<T> {
  const next = queue.then(operation)
  queue = next.then(() => undefined, () => undefined)
  return next
}
function validate(data: unknown): Backup {
  const backup = backupSchema.parse(data)
  for (const invoice of backup.invoices) totals(invoice)
  const text = canonicalize(backup)
  if (text.length > STORAGE_MAX_BYTES) throw new Error('Backup too large')
  let size = 0
  for (const char of text) {
    const point = char.codePointAt(0)!
    size += point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4
    if (size > STORAGE_MAX_BYTES) throw new Error('Backup too large')
  }
  return backup
}
async function record(): Promise<StoredRecord | undefined> {
  const value = await get<unknown>(DATA_KEY, appStore)
  return value === undefined ? undefined : recordSchema.parse(value)
}
function sessionMatches(envelope: unknown): boolean {
  const salt = envelopeSalt(envelope, STORAGE_MAX_BYTES)
  return session !== undefined && session.salt.every((value, index) => value === salt[index])
}
export async function loadData(passphrase?: string): Promise<Backup> {
  return serial(async () => {
    await getSigningIdentity()
    const stored = await record()
    if (!stored) return { version: 1, invoices: [], settings: structuredClone(defaultSettings) }
    if (!stored.locked) return validate(stored.data)
    const started = generation
    const salt = envelopeSalt(stored.envelope, STORAGE_MAX_BYTES)
    const key = passphrase === undefined
      ? sessionMatches(stored.envelope) ? session?.key : undefined
      : await deriveEncryptionKey(passphrase, salt)
    if (!key) throw new Error('Data is locked')
    const data = validate(JSON.parse(await decryptWithKey(stored.envelope, key, STORAGE_MAX_BYTES)))
    if (generation !== started) throw new Error('Data was locked')
    session = { key, salt }
    return data
  })
}
export async function saveData(data: Backup): Promise<void> {
  const validated = validate(data)
  return serial(async () => {
    const stored = await record()
    if (!stored?.locked) {
      await update<StoredRecord>(DATA_KEY, current => {
        if (current?.locked) throw new Error('Lock configuration changed')
        return { locked: false, data: validated }
      }, appStore)
      return
    }
    const active = session
    const started = generation
    if (!active || !sessionMatches(stored.envelope)) throw new Error('Data is locked')
    const envelope = await encryptWithKey(canonicalize(validated), active.key, active.salt, STORAGE_MAX_BYTES)
    if (generation !== started) throw new Error('Data was locked')
    await update<StoredRecord>(DATA_KEY, current => {
      if (generation !== started) throw new Error('Data was locked')
      if (!current?.locked || current.envelope.salt !== stored.envelope.salt) throw new Error('Lock configuration changed')
      return { locked: true, envelope }
    }, appStore)
  })
}
export async function enableLock(passphrase: string, data: Backup): Promise<void> {
  const validated = validate(data)
  return serial(async () => {
    const existing = await record()
    if (existing?.locked && !sessionMatches(existing.envelope)) throw new Error('Unlock before changing passphrase')
    const started = generation
    const salt = crypto.getRandomValues(new Uint8Array(16))
    const key = await deriveEncryptionKey(passphrase, salt)
    const envelope = await encryptWithKey(canonicalize(validated), key, salt, STORAGE_MAX_BYTES)
    if (generation !== started) throw new Error('Data was locked')
    await update<StoredRecord>(DATA_KEY, current => {
      if (generation !== started) throw new Error('Data was locked')
      if (current?.locked && (!existing?.locked || current.envelope.salt !== existing.envelope.salt)) throw new Error('Lock configuration changed')
      return { locked: true, envelope }
    }, appStore)
    if (generation === started) session = { key, salt }
  })
}
export async function disableLock(data: Backup): Promise<void> {
  const validated = validate(data)
  return serial(async () => {
    const stored = await record()
    const started = generation
    if (stored?.locked && !sessionMatches(stored.envelope)) throw new Error('Unlock before disabling lock')
    await update<StoredRecord>(DATA_KEY, current => {
      if (generation !== started) throw new Error('Data was locked')
      if (current?.locked && (!stored?.locked || current.envelope.salt !== stored.envelope.salt)) throw new Error('Lock configuration changed')
      return { locked: false, data: validated }
    }, appStore)
    lock()
  })
}
export function lock(): void {
  session = undefined
  generation++
}
export async function isLockEnabled(): Promise<boolean> {
  return (await record())?.locked === true
}
export async function isLocked(): Promise<boolean> {
  const stored = await record()
  return stored?.locked === true && !sessionMatches(stored.envelope)
}
export async function deleteAllData(): Promise<void> {
  lock()
  return serial(async () => {
    lock()
    await clear(appStore)
    const unregister = typeof navigator !== 'undefined' && 'serviceWorker' in navigator
      ? navigator.serviceWorker.getRegistrations().then(registrations => Promise.all(registrations.map(registration => registration.unregister())))
      : Promise.resolve()
    const removeCaches = typeof caches !== 'undefined'
      ? caches.keys().then(names => Promise.all(names.filter(name => name.startsWith('bill-me-')).map(name => caches.delete(name))))
      : Promise.resolve()
    await Promise.all([unregister, removeCaches])
  })
}
