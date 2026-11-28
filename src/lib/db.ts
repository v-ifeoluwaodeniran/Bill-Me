const DB_NAME = 'recbill-db'
const DB_VERSION = 1
const STORE_NAME = 'app'

const openDb = async (): Promise<IDBDatabase> => {
  return await new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)

    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME)
      }
    }

    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(new Error('Failed to open IndexedDB'))
  })
}

const withStore = async <T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => Promise<T>,
): Promise<T> => {
  const db = await openDb()

  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, mode)
      const store = tx.objectStore(STORE_NAME)

      operation(store)
        .then((value) => resolve(value))
        .catch((error) => reject(error))

      tx.onerror = () => reject(new Error('IndexedDB transaction failed'))
    })
  } finally {
    db.close()
  }
}

export const appDb = {
  async get<T>(key: string): Promise<T | undefined> {
    return await withStore('readonly', async (store) => {
      return await new Promise<T | undefined>((resolve, reject) => {
        const request = store.get(key)
        request.onsuccess = () => resolve(request.result as T | undefined)
        request.onerror = () => reject(new Error('IndexedDB read failed'))
      })
    })
  },

  async set<T>(key: string, value: T): Promise<void> {
    await withStore('readwrite', async (store) => {
      return await new Promise<void>((resolve, reject) => {
        const request = store.put(value, key)
        request.onsuccess = () => resolve()
        request.onerror = () => reject(new Error('IndexedDB write failed'))
      })
    })
  },

  async clear(): Promise<void> {
    await withStore('readwrite', async (store) => {
      return await new Promise<void>((resolve, reject) => {
        const request = store.clear()
        request.onsuccess = () => resolve()
        request.onerror = () => reject(new Error('IndexedDB clear failed'))
      })
    })
  },
}
