import { safeStorage } from 'electron'
import { readFile, rm, writeFile } from 'node:fs/promises'

// Secrets (API key, GitHub token) are stored encrypted with Electron's safeStorage
// (macOS: a key in the Keychain, Windows: DPAPI, Linux: the secret service); never in plain text.
// Files written by the older synchronous API are read by the async one too.

/** The stored secret, or null if there is none or it cannot be decrypted. */
export async function readSecret(file: string): Promise<string | null> {
  try {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return null
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(await readFile(file))
    // the key was rotated or a better one is available: store it encrypted anew
    if (shouldReEncrypt && result) await writeFile(file, await safeStorage.encryptStringAsync(result), { mode: 0o600 }).catch(() => {})
    return result || null
  } catch {
    return null
  }
}

/** Stores `value` encrypted; an empty value removes the file. */
export async function writeSecret(file: string, value: string, unavailable: string): Promise<void> {
  const v = value.trim()
  if (!v) return rm(file, { force: true })
  if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error(unavailable)
  await writeFile(file, await safeStorage.encryptStringAsync(v), { mode: 0o600 })
}
