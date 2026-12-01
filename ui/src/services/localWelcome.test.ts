import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LOCAL_WELCOME_SESSION_KEY,
} from './localWelcome'

describe('local welcome session marker', () => {
  beforeEach(() => { vi.resetModules(); sessionStorage.clear() })

  it('persists only in sessionStorage for the current WebView session', async () => {
    const { hasEnteredLocalSpace, markLocalSpaceEntered } = await import('./localWelcome')
    expect(hasEnteredLocalSpace()).toBe(false)
    markLocalSpaceEntered()
    expect(sessionStorage.getItem(LOCAL_WELCOME_SESSION_KEY)).toBe('true')
    expect(hasEnteredLocalSpace()).toBe(true)
    expect(localStorage.getItem(LOCAL_WELCOME_SESSION_KEY)).toBeNull()
  })

  it('remembers explicit entry in this WebView when storage is unavailable', async () => {
    const { hasEnteredLocalSpace, markLocalSpaceEntered } = await import('./localWelcome')
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked')
    })
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked')
    })
    expect(hasEnteredLocalSpace()).toBe(false)
    expect(() => markLocalSpaceEntered()).not.toThrow()
    expect(hasEnteredLocalSpace()).toBe(true)
    get.mockRestore()
    set.mockRestore()
  })
})
