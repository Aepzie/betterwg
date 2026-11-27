import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { Secrets } from './conf'

/**
 * Encrypted key store.
 *
 *   master password --scrypt--> key-encryption key
 *   key-encryption key --AES-256-GCM--> wraps a random 256-bit data key
 *   data key --AES-256-GCM--> one sealed box per tunnel, bound to its id
 *
 * Changing the master password only re-wraps the data key. Nothing in the
 * file is readable without the password, and a tampered entry fails to open.
 */

interface Box {
  iv: string
  ct: string
  tag: string
}

interface VaultFile {
  v: 1
  kdf: { alg: 'scrypt'; N: number; r: number; p: number; salt: string }
  key: Box
  entries: Record<string, Box>
}

const KDF = { N: 2 ** 17, r: 8, p: 1 }

function derive(password: string, kdf: VaultFile['kdf']): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password.normalize('NFKC'),
      Buffer.from(kdf.salt, 'base64'),
      32,
      { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 256 * kdf.N * kdf.r },
      (err, key) => (err ? reject(err) : resolve(key))
    )
  })
}

function seal(key: Buffer, plain: Buffer, aad: string): Box {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(aad))
  const ct = Buffer.concat([cipher.update(plain), cipher.final()])
  return { iv: iv.toString('base64'), ct: ct.toString('base64'), tag: cipher.getAuthTag().toString('base64') }
}

function open(key: Buffer, box: Box, aad: string): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'))
  decipher.setAAD(Buffer.from(aad))
  decipher.setAuthTag(Buffer.from(box.tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(box.ct, 'base64')), decipher.final()])
}

const entryAad = (id: string): string => `betterwg:tunnel:${id}`
const KEY_AAD = 'betterwg:datakey'

export class Vault {
  private data: VaultFile | null = null
  private dataKey: Buffer | null = null

  constructor(
    private readonly file: string,
    private readonly kdf = KDF
  ) {
    if (existsSync(file)) this.data = JSON.parse(readFileSync(file, 'utf8')) as VaultFile
  }

  get exists(): boolean {
    return this.data !== null
  }

  get unlocked(): boolean {
    return this.dataKey !== null
  }

  async create(password: string): Promise<void> {
    if (this.data) throw new Error('A vault already exists')
    if (password.length < 8) throw new Error('Master password needs at least 8 characters')
    const kdf = { alg: 'scrypt' as const, ...this.kdf, salt: randomBytes(16).toString('base64') }
    const kek = await derive(password, kdf)
    const dataKey = randomBytes(32)
    this.data = { v: 1, kdf, key: seal(kek, dataKey, KEY_AAD), entries: {} }
    this.dataKey = dataKey
    kek.fill(0)
    this.persist()
  }

  async unlock(password: string): Promise<boolean> {
    if (!this.data) throw new Error('No vault yet')
    const kek = await derive(password, this.data.kdf)
    try {
      this.dataKey = open(kek, this.data.key, KEY_AAD)
      return true
    } catch {
      return false
    } finally {
      kek.fill(0)
    }
  }

  lock(): void {
    this.dataKey?.fill(0)
    this.dataKey = null
  }

  async changePassword(current: string, next: string): Promise<boolean> {
    if (!this.data) throw new Error('No vault yet')
    if (next.length < 8) throw new Error('Master password needs at least 8 characters')
    const oldKek = await derive(current, this.data.kdf)
    let dataKey: Buffer
    try {
      dataKey = open(oldKek, this.data.key, KEY_AAD)
    } catch {
      return false
    } finally {
      oldKek.fill(0)
    }
    const kdf = { alg: 'scrypt' as const, ...this.kdf, salt: randomBytes(16).toString('base64') }
    const kek = await derive(next, kdf)
    this.data = { ...this.data, kdf, key: seal(kek, dataKey, KEY_AAD) }
    this.dataKey = dataKey
    kek.fill(0)
    this.persist()
    return true
  }

  get(id: string): Secrets | null {
    const box = this.data?.entries[id]
    if (!box) return null
    const plain = open(this.key(), box, entryAad(id))
    try {
      return JSON.parse(plain.toString('utf8')) as Secrets
    } finally {
      plain.fill(0)
    }
  }

  set(id: string, secrets: Secrets): void {
    this.data!.entries[id] = seal(this.key(), Buffer.from(JSON.stringify(secrets)), entryAad(id))
    this.persist()
  }

  /** Dropping an entry needs no key, so it also works while locked. */
  delete(id: string): void {
    if (!this.data?.entries[id]) return
    delete this.data.entries[id]
    this.persist()
  }

  private key(): Buffer {
    if (!this.dataKey) throw new Error('Vault is locked')
    return this.dataKey
  }

  private persist(): void {
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 })
    renameSync(tmp, this.file)
  }
}
