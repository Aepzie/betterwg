import type { Bridge } from '../../shared/types'
import { createDemoBridge } from './demo'

declare global {
  interface Window {
    betterwg?: Bridge
  }
}

/** The real bridge inside Electron; a simulated one in a plain browser. */
export const bridge: Bridge = window.betterwg ?? createDemoBridge()
