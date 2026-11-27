import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto'
import type { Keypair, PeerView } from '../shared/types'

/**
 * Stored configs never contain key material. Secrets are swapped for these
 * references and the real values live in the vault.
 */
export const VAULT_REF = '<vault>'
const pskRef = (i: number): string => `<vault:${i}>`
const PSK_REF_RE = /^<vault:(\d+)>$/

const KEY_RE = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/
const NAME_RE = /^[a-zA-Z0-9_=+.-]{1,32}$/
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i

export interface Secrets {
  privateKey: string
  presharedKeys: string[]
}

export interface Summary {
  addresses: string[]
  dns: string[]
  mtu?: number
  peers: PeerView[]
  fullTunnel: boolean
}

interface Line {
  raw: string
  section: 'interface' | 'peer' | null
  /** Index of the enclosing [Peer], -1 outside of one. */
  peer: number
  key?: string
  value?: string
}

function scan(text: string): Line[] {
  let section: Line['section'] = null
  let peer = -1
  return text.split(/\r?\n/).map((raw) => {
    const body = raw.replace(/#.*$/, '').trim()
    const header = /^\[(\w+)\]$/.exec(body)
    if (header) {
      const kind = header[1].toLowerCase()
      if (kind === 'interface') section = 'interface'
      else if (kind === 'peer') {
        section = 'peer'
        peer++
      } else throw new Error(`Unknown section [${header[1]}]`)
      return { raw, section, peer }
    }
    const eq = body.indexOf('=')
    if (eq < 1) {
      if (body) throw new Error(`Cannot parse line: "${body}"`)
      return { raw, section, peer }
    }
    return {
      raw,
      section,
      peer: section === 'peer' ? peer : -1,
      key: body.slice(0, eq).trim().toLowerCase(),
      value: body.slice(eq + 1).trim()
    }
  })
}

const list = (v: string): string[] =>
  v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

export function isKey(v: string): boolean {
  return KEY_RE.test(v)
}

export function validateName(name: string): void {
  if (!NAME_RE.test(name) || RESERVED.test(name)) {
    throw new Error('Name must be 1–32 characters: letters, digits and _ = + . -')
  }
}

/**
 * Pulls key material out of a config. References to secrets that are already
 * in the vault are resolved against `previous`.
 */
export function extractSecrets(text: string, previous?: Secrets): { redacted: string; secrets: Secrets } {
  let privateKey: string | undefined
  const presharedKeys: string[] = []
  let sawInterface = false

  const out = scan(text).map((line) => {
    if (line.section === 'interface') sawInterface = true
    if (line.section === 'interface' && line.key === 'privatekey') {
      if (privateKey !== undefined) throw new Error('More than one PrivateKey')
      if (line.value === VAULT_REF) {
        if (!previous) throw new Error('PrivateKey is missing')
        privateKey = previous.privateKey
      } else {
        if (!isKey(line.value!)) throw new Error('PrivateKey is not a valid WireGuard key')
        privateKey = line.value!
      }
      return `PrivateKey = ${VAULT_REF}`
    }
    if (line.section === 'peer' && line.key === 'presharedkey') {
      const ref = PSK_REF_RE.exec(line.value!)
      let psk: string | undefined
      if (ref) psk = previous?.presharedKeys[Number(ref[1])]
      else if (isKey(line.value!)) psk = line.value
      if (!psk) throw new Error('PresharedKey is not a valid WireGuard key')
      presharedKeys.push(psk)
      return `PresharedKey = ${pskRef(presharedKeys.length - 1)}`
    }
    if (line.section === 'peer' && line.key === 'publickey' && !isKey(line.value!)) {
      throw new Error('Peer PublicKey is not a valid WireGuard key')
    }
    return line.raw
  })

  if (!sawInterface) throw new Error('Config has no [Interface] section')
  if (privateKey === undefined) throw new Error('PrivateKey is missing')
  return { redacted: out.join('\n').trim() + '\n', secrets: { privateKey, presharedKeys } }
}

/**
 * Rebuilds a runnable config. `endpoints` optionally pins the endpoint of a
 * peer (by index) to an already resolved address.
 */
export function injectSecrets(redacted: string, secrets: Secrets, endpoints?: Map<number, string>): string {
  return scan(redacted)
    .map((line) => {
      if (line.section === 'interface' && line.key === 'privatekey') {
        return `PrivateKey = ${secrets.privateKey}`
      }
      if (line.section === 'peer' && line.key === 'presharedkey') {
        const ref = PSK_REF_RE.exec(line.value!)
        const psk = ref && secrets.presharedKeys[Number(ref[1])]
        if (!psk) throw new Error('Vault is missing a preshared key for this tunnel')
        return `PresharedKey = ${psk}`
      }
      if (line.section === 'peer' && line.key === 'endpoint' && endpoints?.has(line.peer)) {
        return `Endpoint = ${endpoints.get(line.peer)}`
      }
      return line.raw
    })
    .join('\r\n')
}

export function summarize(redacted: string): Summary {
  const s: Summary = { addresses: [], dns: [], peers: [], fullTunnel: false }
  for (const line of scan(redacted)) {
    if (!line.key) {
      if (line.section === 'peer' && !s.peers[line.peer]) {
        s.peers[line.peer] = { publicKey: '', allowedIPs: [], hasPresharedKey: false }
      }
      continue
    }
    const v = line.value!
    if (line.section === 'interface') {
      if (line.key === 'address') s.addresses.push(...list(v))
      else if (line.key === 'dns') s.dns.push(...list(v))
      else if (line.key === 'mtu') s.mtu = Number(v) || undefined
    } else if (line.section === 'peer') {
      const p = s.peers[line.peer]
      if (line.key === 'publickey') p.publicKey = v
      else if (line.key === 'endpoint') p.endpoint = v
      else if (line.key === 'allowedips') p.allowedIPs.push(...list(v))
      else if (line.key === 'persistentkeepalive') p.persistentKeepalive = Number(v) || undefined
      else if (line.key === 'presharedkey') p.hasPresharedKey = true
    }
  }
  s.fullTunnel = s.peers.some((p) => p.allowedIPs.some((ip) => ip === '0.0.0.0/0' || ip === '::/0'))
  return s
}

export function parseEndpoint(endpoint: string): { host: string; port: number } | null {
  const m = /^\[([^\]]+)\]:(\d+)$/.exec(endpoint) ?? /^([^:]+):(\d+)$/.exec(endpoint)
  return m ? { host: m[1], port: Number(m[2]) } : null
}

// X25519 keys travel as raw 32 bytes; Node wants them wrapped in DER.
const PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex')

export function publicKeyFor(privateKey: string): string {
  const key = createPrivateKey({
    key: Buffer.concat([PKCS8_PREFIX, Buffer.from(privateKey, 'base64')]),
    format: 'der',
    type: 'pkcs8'
  })
  return createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64')
}

export function generateKeypair(): Keypair {
  const { privateKey } = generateKeyPairSync('x25519')
  const raw = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32).toString('base64')
  return { privateKey: raw, publicKey: publicKeyFor(raw) }
}
