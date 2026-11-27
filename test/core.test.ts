import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { extractSecrets, generateKeypair, injectSecrets, publicKeyFor, summarize, validateName } from '../src/main/conf'
import { cidr, complement, formatRange, parseIp } from '../src/main/ipranges'
import { addressSets } from '../src/main/killswitch'
import { Vault } from '../src/main/vault'
import { parseDump } from '../src/main/wireguard'

const pair = generateKeypair()
const peer = generateKeypair()
const psk = generateKeypair().privateKey

const CONF = `[Interface]
PrivateKey = ${pair.privateKey}
Address = 10.0.0.2/32, fd00::2/128
DNS = 1.1.1.1

[Peer]
PublicKey = ${peer.publicKey}
PresharedKey = ${psk}
AllowedIPs = 0.0.0.0/0, ::/0
Endpoint = vpn.example.net:51820 # home
`

describe('conf', () => {
  it('derives the public key the same way wg does', () => {
    // RFC 7748 section 6.1 test vector
    const priv = Buffer.from('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a', 'hex').toString('base64')
    const pub = Buffer.from('8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a', 'hex').toString('base64')
    expect(publicKeyFor(priv)).toBe(pub)
  })

  it('moves every secret out of the stored text and puts it back', () => {
    const { redacted, secrets } = extractSecrets(CONF)
    expect(redacted).not.toContain(pair.privateKey)
    expect(redacted).not.toContain(psk)
    expect(secrets).toEqual({ privateKey: pair.privateKey, presharedKeys: [psk] })
    const rebuilt = injectSecrets(redacted, secrets)
    expect(rebuilt).toContain(`PrivateKey = ${pair.privateKey}`)
    expect(rebuilt).toContain(`PresharedKey = ${psk}`)
  })

  it('keeps vault references on re-save and accepts a replaced key', () => {
    const first = extractSecrets(CONF)
    expect(extractSecrets(first.redacted, first.secrets).secrets).toEqual(first.secrets)
    const other = generateKeypair().privateKey
    const edited = first.redacted.replace('PrivateKey = <vault>', `PrivateKey = ${other}`)
    expect(extractSecrets(edited, first.secrets).secrets.privateKey).toBe(other)
  })

  it('rejects broken configs', () => {
    expect(() => extractSecrets('[Peer]\nPublicKey = x')).toThrow()
    expect(() => extractSecrets('[Interface]\nAddress = 10.0.0.1/32')).toThrow(/PrivateKey/)
    expect(() => extractSecrets('[Interface]\nPrivateKey = nope')).toThrow(/valid/)
    expect(() => extractSecrets('[Interface]\nPrivateKey = <vault>')).toThrow()
    expect(() => validateName('bad name')).toThrow()
    expect(() => validateName('nul')).toThrow()
  })

  it('summarizes and pins endpoints', () => {
    const { redacted, secrets } = extractSecrets(CONF)
    const s = summarize(redacted)
    expect(s.addresses).toEqual(['10.0.0.2/32', 'fd00::2/128'])
    expect(s.fullTunnel).toBe(true)
    expect(s.peers[0]).toMatchObject({ endpoint: 'vpn.example.net:51820', hasPresharedKey: true })
    expect(injectSecrets(redacted, secrets, new Map([[0, '203.0.113.9:51820']]))).toContain('Endpoint = 203.0.113.9:51820')
  })
})

describe('vault', () => {
  const fastKdf = { N: 2 ** 10, r: 8, p: 1 }
  const file = join(mkdtempSync(join(tmpdir(), 'betterwg-')), 'vault.json')
  const secrets = { privateKey: pair.privateKey, presharedKeys: [psk] }

  it('stores nothing readable and only opens with the right password', async () => {
    const vault = new Vault(file, fastKdf)
    await vault.create('correct horse')
    vault.set('a', secrets)
    const onDisk = readFileSync(file, 'utf8')
    expect(onDisk).not.toContain(pair.privateKey)
    expect(onDisk).not.toContain(psk)

    const reopened = new Vault(file, fastKdf)
    expect(reopened.unlocked).toBe(false)
    expect(() => reopened.get('a')).toThrow(/locked/)
    expect(await reopened.unlock('wrong horse')).toBe(false)
    expect(await reopened.unlock('correct horse')).toBe(true)
    expect(reopened.get('a')).toEqual(secrets)
  })

  it('binds an entry to its tunnel id', async () => {
    const vault = new Vault(file, fastKdf)
    await vault.unlock('correct horse')
    const data = JSON.parse(readFileSync(file, 'utf8'))
    data.entries.b = data.entries.a
    const moved = join(mkdtempSync(join(tmpdir(), 'betterwg-')), 'vault.json')
    require('node:fs').writeFileSync(moved, JSON.stringify(data))
    const tampered = new Vault(moved, fastKdf)
    await tampered.unlock('correct horse')
    expect(() => tampered.get('b')).toThrow()
  })

  it('changes the master password without touching entries', async () => {
    const vault = new Vault(file, fastKdf)
    expect(await vault.changePassword('nope nope', 'new password')).toBe(false)
    expect(await vault.changePassword('correct horse', 'new password')).toBe(true)
    const reopened = new Vault(file, fastKdf)
    expect(await reopened.unlock('correct horse')).toBe(false)
    expect(await reopened.unlock('new password')).toBe(true)
    expect(reopened.get('a')).toEqual(secrets)
  })
})

describe('kill switch address maths', () => {
  it('parses and complements ranges', () => {
    expect(parseIp('fe80::1')?.n).toBe((0xfe80n << 112n) | 1n)
    expect(formatRange(cidr('10.0.0.0/8')!)).toBe('10.0.0.0-10.255.255.255')
    expect(complement(4, [cidr('0.0.0.0/1')!, cidr('203.0.113.9')!]).map(formatRange)).toEqual([
      '128.0.0.0-203.0.113.8',
      '203.0.113.10-255.255.255.255'
    ])
  })

  const inSet = (set: string[], ip: string): boolean => {
    const { v, n } = parseIp(ip)!
    return set.some((entry) => {
      const [a, b = a] = entry.split('-').map((x) => parseIp(x)!)
      return a.v === v && a.n <= n && n <= b.n
    })
  }

  it('blocks the open internet from physical adapters but not the tunnel or the endpoint', () => {
    const { local, remote } = addressSets({
      endpointIps: ['203.0.113.9'],
      tunnelAddresses: ['10.66.0.2/32', 'fd00::2/128'],
      allowLan: true
    })
    // a rule applies when BOTH local and remote match
    const blocked = (from: string, to: string): boolean => inSet(local, from) && inSet(remote, to)

    expect(blocked('192.168.1.20', '1.1.1.1')).toBe(true) // leak over Wi-Fi
    expect(blocked('2a02:908::5', '2606:4700::1111')).toBe(true) // leak over IPv6
    expect(blocked('10.66.0.2', '1.1.1.1')).toBe(false) // inside the tunnel
    expect(blocked('fd00::2', '2606:4700::1111')).toBe(false)
    expect(blocked('192.168.1.20', '203.0.113.9')).toBe(false) // WireGuard handshake
    expect(blocked('192.168.1.20', '192.168.1.1')).toBe(false) // LAN allowed
    expect(blocked('fe80::1', 'ff02::2')).toBe(false) // neighbour discovery

    const strict = addressSets({ endpointIps: ['203.0.113.9'], tunnelAddresses: ['10.66.0.2'], allowLan: false })
    expect(inSet(strict.local, '192.168.1.20') && inSet(strict.remote, '192.168.1.1')).toBe(true)
  })
})

describe('wg dump', () => {
  it('reads interfaces and sums peers without keeping the private key', () => {
    const dump = [
      `zrh\tPRIVATE\t${pair.publicKey}\t51820\toff`,
      `zrh\t${peer.publicKey}\t(none)\t203.0.113.9:51820\t0.0.0.0/0\t1700000000\t1000\t250\t25`,
      `zrh\t${peer.publicKey}\t(none)\t(none)\t10.0.0.0/8\t0\t5\t5\toff`
    ].join('\n')
    const live = parseDump(dump)
    expect(live.get('zrh')).toEqual({
      publicKey: pair.publicKey,
      stats: { rx: 1005, tx: 255, latestHandshake: 1700000000, endpoint: '203.0.113.9:51820' }
    })
    expect(JSON.stringify([...live])).not.toContain('PRIVATE')
  })
})
