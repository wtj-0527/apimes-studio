type PhoneStorage = {
  keychain: Map<string, string>
  storage: Map<string, string>
  beforeKeychain: (key: string) => Promise<void>
}

/** What `expo-secure-store` does, on a map. */
export const secureStoreOn = (device: PhoneStorage) => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
  getItemAsync: async (key: string) => {
    await device.beforeKeychain(key)
    return device.keychain.get(key) ?? null
  },
  setItemAsync: async (key: string, value: string) => {
    await device.beforeKeychain(key)
    device.keychain.set(key, value)
  },
  deleteItemAsync: async (key: string) => void device.keychain.delete(key)
})

export const asyncStorageOn = ({ storage }: PhoneStorage) => ({
  getItem: async (key: string) => storage.get(key) ?? null,
  setItem: async (key: string, value: string) => void storage.set(key, value),
  removeItem: async (key: string) => void storage.delete(key),
  multiGet: async (keys: string[]) => keys.map((key) => [key, storage.get(key) ?? null]),
  multiRemove: async (keys: string[]) => keys.forEach((key) => storage.delete(key))
})
