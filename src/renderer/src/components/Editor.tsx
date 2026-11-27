import { useEffect, useState, type FormEvent } from 'react'
import type { TunnelView } from '../../../shared/types'
import { bridge } from '../bridge'
import { Icon } from './Icon'
import { Modal } from './Modal'

const template = (privateKey: string): string => `[Interface]
PrivateKey = ${privateKey}
Address = 10.0.0.2/32
DNS = 1.1.1.1

[Peer]
PublicKey =
AllowedIPs = 0.0.0.0/0, ::/0
Endpoint =
PersistentKeepalive = 25
`

/** Create or edit a tunnel as plain WireGuard config text. */
export function Editor(props: { tunnel?: TunnelView; onClose: () => void; onSaved: (id: string) => void }) {
  const { tunnel, onClose, onSaved } = props
  const [name, setName] = useState(tunnel?.name ?? '')
  const [conf, setConf] = useState('')
  const [publicKey, setPublicKey] = useState(tunnel?.publicKey ?? '')
  const [generated, setGenerated] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (tunnel) void bridge.tunnelConf(tunnel.id).then(setConf)
    else
      void bridge.generateKeypair().then((pair) => {
        setConf(template(pair.privateKey))
        setGenerated(pair.privateKey)
        setPublicKey(pair.publicKey)
      })
  }, [tunnel])

  const regenerate = async (): Promise<void> => {
    const pair = await bridge.generateKeypair()
    setConf((c) =>
      /^\s*PrivateKey\s*=.*$/im.test(c)
        ? c.replace(/^\s*PrivateKey\s*=.*$/im, `PrivateKey = ${pair.privateKey}`)
        : c.replace(/\[Interface\]/i, `[Interface]\nPrivateKey = ${pair.privateKey}`)
    )
    setGenerated(pair.privateKey)
    setPublicKey(pair.publicKey)
  }

  const save = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      onSaved(await bridge.tunnelSave({ id: tunnel?.id, name, conf }))
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  // The shown public key is only right while the text still holds the key it belongs to.
  const keyKnown = tunnel ? conf.includes('PrivateKey = <vault>') && !generated : false
  const showPublic = publicKey && (keyKnown || (generated && conf.includes(generated)))

  return (
    <Modal title={tunnel ? `Edit ${tunnel.name}` : 'New tunnel'} onClose={onClose} wide>
      <form onSubmit={save} className="editor">
        <label className="field">
          <span>Name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="zurich-01"
            maxLength={32}
            spellCheck={false}
            autoFocus={!tunnel}
          />
        </label>
        <label className="field">
          <span>Config</span>
          <textarea value={conf} onChange={(e) => setConf(e.target.value)} spellCheck={false} rows={15} />
        </label>
        <div className="editor-key">
          <div>
            <span className="label">Public key</span>
            <code>{showPublic ? publicKey : 'derived when you save'}</code>
          </div>
          {showPublic && (
            <button type="button" className="btn ghost icon" title="Copy public key" onClick={() => void navigator.clipboard.writeText(publicKey)}>
              <Icon name="copy" />
            </button>
          )}
          <button type="button" className="btn ghost" onClick={() => void regenerate()}>
            <Icon name="key" /> New keypair
          </button>
        </div>
        <p className="hint">
          On save, PrivateKey and PresharedKey are moved into the encrypted vault. <code>&lt;vault&gt;</code> marks a key
          that is already stored; leave it to keep the key, replace it to change the key.
        </p>
        <div className="modal-actions">
          <span className="form-error" role="alert">
            {error}
          </span>
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !name.trim() || !conf.trim()}>
            Save to vault
          </button>
        </div>
      </form>
    </Modal>
  )
}
