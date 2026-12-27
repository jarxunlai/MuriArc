import { effectScope, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

class Channel {
  static opened: Channel[] = []
  onmessage?: (message: { data: string }) => void
  onerror?: () => void
  close = vi.fn()
  constructor(public url: string) { Channel.opened.push(this) }
  notice(revision: number, topic = 'registry', source = 'other') {
    this.onmessage?.({ data: JSON.stringify({ revision, topic, source }) })
  }
}

beforeEach(() => {
  vi.resetModules()
  vi.stubEnv('VITE_MURIARC_PERSONAL', 'true')
  vi.stubEnv('VITE_MURIARC_GATEWAY', 'remote')
  Channel.opened = []
  vi.stubGlobal('EventSource', Channel)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('Personal changes', () => {
  it('skips its own save, observes remote saves and catches up after coalesced notifications', async () => {
    const { connectPersonalSync, usePersonalRefresh, personalWindowId } = await import('./personalSync')
    const scope = effectScope()
    const read = vi.fn()
    scope.run(() => usePersonalRefresh(read, undefined, ['registry']))
    const stop = connectPersonalSync(vi.fn())
    const events = Channel.opened[0]
    expect(events.url).toBe('/api/v1/personal/changes')
    events.notice(0)
    events.notice(1, 'registry', personalWindowId)
    events.notice(2, 'ai')
    expect(read).not.toHaveBeenCalled()
    events.notice(3)
    await nextTick()
    expect(read).toHaveBeenCalledTimes(1)
    events.notice(5, 'ai', personalWindowId)
    await nextTick()
    expect(read).toHaveBeenCalledTimes(2)
    scope.stop()
    events.notice(6)
    expect(read).toHaveBeenCalledTimes(2)
    stop()
    expect(events.close).toHaveBeenCalledOnce()
  })

  it('defers while editing and consolidates changes during a slow read', async () => {
    const { connectPersonalSync, usePersonalRefresh } = await import('./personalSync')
    const scope = effectScope()
    const editing = ref(true)
    let unblock!: () => void
    const read = vi.fn().mockReturnValueOnce(new Promise<void>(resolve => { unblock = resolve }))
    scope.run(() => usePersonalRefresh(read, () => editing.value))
    const stop = connectPersonalSync(vi.fn())
    const events = Channel.opened[0]
    events.notice(1)
    events.notice(2)
    expect(read).not.toHaveBeenCalled()
    editing.value = false
    await nextTick()
    expect(read).toHaveBeenCalledOnce()
    events.notice(3)
    events.notice(4)
    events.notice(5)
    expect(read).toHaveBeenCalledOnce()
    unblock()
    await nextTick()
    expect(read).toHaveBeenCalledTimes(2)
    scope.stop()
    stop()
  })

  it('recovers after a restart even if the server counter is reset, and cancels retries on teardown', async () => {
    vi.useFakeTimers()
    const { connectPersonalSync, usePersonalRefresh, syncState } = await import('./personalSync')
    const scope = effectScope()
    const read = vi.fn()
    const restore = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined)
    scope.run(() => usePersonalRefresh(read))
    const stop = connectPersonalSync(restore)
    const initial = Channel.opened[0]
    initial.notice(0)
    initial.onerror?.()
    expect(syncState.value).toBe('offline')
    await vi.advanceTimersByTimeAsync(2300)
    expect(restore).toHaveBeenCalledTimes(2)
    const next = Channel.opened[1]
    initial.notice(1)
    expect(read).not.toHaveBeenCalled()
    next.notice(0)
    expect(syncState.value).toBe('live')
    expect(read).toHaveBeenCalledOnce()
    next.onerror?.()
    stop()
    await vi.advanceTimersByTimeAsync(10000)
    expect(restore).toHaveBeenCalledTimes(2)
    scope.stop()
  })

  it('opens one automatic session without sending credentials and never replays a write', async () => {
    const { RemoteHttpGateway } = await import('./gateway')
    const opened = () => Response.json({ data: {
      csrf_token: 'fixture', expires_at: '2099-01-01T00:00:00Z',
      user: { id: 'owner', lab_id: 'test', display_name: 'Personal', authentication: 'session',
        lab_roles: ['lab_admin'], project_roles: [], is_environment_root: true },
    } })
    const redirected = vi.fn()
    const fetch = vi.fn().mockResolvedValueOnce(opened())
      .mockResolvedValueOnce(Response.json({ error: { code: 'unauthorized' } }, { status: 401 }))
      .mockResolvedValueOnce(opened())
    const gateway = new RemoteHttpGateway({ fetch, onUnauthorized: redirected })
    const [one, two] = await Promise.all([gateway.restoreSession(), gateway.restoreSession()])
    expect(one).toBe(two)
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch.mock.calls[0][0]).toBe('/api/v1/auth/personal')
    expect(fetch.mock.calls[0][1].body).toBeUndefined()
    expect(fetch.mock.calls[0][1].headers.get('X-MuriArc-Personal')).toBe('open')
    await expect(gateway.createProject({ name: 'test', description: '' })).rejects.toThrow()
    expect(fetch.mock.calls.map(call => call[0])).toEqual([
      '/api/v1/auth/personal', '/api/v1/projects', '/api/v1/auth/personal',
    ])
    expect(fetch.mock.calls[1][1].headers.has('X-CSRF-Token')).toBe(true)
    expect(fetch.mock.calls[1][1].headers.has('X-MuriArc-Window')).toBe(true)
    expect(redirected).not.toHaveBeenCalled()
  })

  it('keeps the ordinary shared server on its login and session paths', async () => {
    vi.stubEnv('VITE_MURIARC_PERSONAL', '')
    const { RemoteHttpGateway } = await import('./gateway')
    const redirected = vi.fn()
    const fetch = vi.fn().mockResolvedValue(Response.json({}, { status: 401 }))
    const gateway = new RemoteHttpGateway({ fetch, onUnauthorized: redirected })
    await expect(gateway.restoreSession()).rejects.toThrow()
    await expect(gateway.renewPersonalSession()).rejects.toThrow()
    expect(redirected).toHaveBeenCalledOnce()
    expect(fetch.mock.calls.map(call => call[0])).toEqual(['/api/v1/auth/session'])
    expect(Channel.opened).toHaveLength(0)
  })
})
