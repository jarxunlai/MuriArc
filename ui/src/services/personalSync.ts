import { onScopeDispose, ref, shallowRef, watch } from 'vue'

export const personalMode = import.meta.env.VITE_MURIARC_PERSONAL === 'true'
  && import.meta.env.VITE_MURIARC_GATEWAY === 'remote'
// Identifies this document only. Never persisted or used for authorization.
export const personalWindowId = personalMode ? crypto.randomUUID() : ''
export const syncState = ref<'connecting' | 'live' | 'offline'>('connecting')
type Topic = 'registry' | 'projects' | 'attachments' | 'records' | 'ai' | 'all'
type Notice = { revision: number; source: string | null; topic: Topic }
const change = shallowRef<{ topic: Topic }>()
const topics: Topic[] = ['registry', 'projects', 'attachments', 'records', 'ai']

export function connectPersonalSync(restore: () => Promise<unknown>) {
  let stream: EventSource | undefined
  let last: number | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let retryMs = 700
  function reconnect() {
    if (stopped) return
    stream?.close()
    syncState.value = 'offline'
    retry = setTimeout(async () => {
      try {
        await restore()
        if (!stopped) connect()
      } catch {
        reconnect()
      }
    }, retryMs)
    retryMs = Math.min(8000, retryMs * 2)
  }

  function connect() {
    let initial = true
    const current = new EventSource('/api/v1/personal/changes')
    stream = current
    current.onerror = () => {
      if (stream === current && !stopped) {
        current.close()
        stream = undefined
        reconnect()
      }
    }
    current.onmessage = ({ data }) => {
      if (stream !== current || stopped) return
      let notice: Notice
      try { notice = JSON.parse(data) } catch { return }
      if (!Number.isSafeInteger(notice?.revision) || notice.revision < 0) return
      retryMs = 700
      syncState.value = 'live'
      const previous = last
      last = notice.revision
      const first = initial
      initial = false
      // A reconnect or a coalesced burst may cover several domains, including
      // a remote save followed by one of our own. Read the current projection.
      if (first || previous === undefined || notice.revision !== previous + 1) {
        if (previous !== undefined || notice.revision > 0) change.value = { topic: 'all' }
      } else if (notice.source !== personalWindowId) {
        change.value = { topic: topics.includes(notice.topic) ? notice.topic : 'all' }
      }
    }
  }
  syncState.value = 'connecting'
  connect()
  return () => {
    stopped = true
    clearTimeout(retry)
    stream?.close()
  }
}

// Readers keep their own filters, form state, selection and permission checks.
// Serialize background reads and remember a save that arrives while busy.
export function usePersonalRefresh(
  read: () => Promise<unknown> | void,
  blocked: () => boolean = () => false,
  interested: readonly Topic[] = topics,
) {
  if (!personalMode) return
  let pending = false
  let reading = false
  let disposed = false
  async function run() {
    if (!pending || reading || disposed || blocked()) return
    pending = false
    reading = true
    try {
      await read()
    } catch {
      // A connection or permission change is handled by the gateway. The
      // next notice (including a reconnect) will request a fresh projection.
    } finally {
      reading = false
      if (pending) void run()
    }
  }
  watch(change, event => {
    if (!event || (event.topic !== 'all' && !interested.includes(event.topic))) return
    pending = true
    void run()
  }, { flush: 'sync' })
  watch(blocked, waiting => { if (!waiting) void run() })
  onScopeDispose(() => { disposed = true })
}
