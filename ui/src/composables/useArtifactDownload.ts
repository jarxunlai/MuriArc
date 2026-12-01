import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useMessage } from 'naive-ui'
import type { DataArtifact, MuriArcDataGateway } from '@/services/dataGateway'
import { currentAuthSession, currentProjectId } from '@/services/projectContext'

// A completed job and a completed download are different outcomes. Keep only
// the undelivered artifact in this page, never in persistent or shared state.
export function useArtifactDownload(gateway: Pick<MuriArcDataGateway, 'downloadArtifact'>) {
  const message = useMessage()
  const downloading = ref(false)
  const pendingDownload = shallowRef<DataArtifact>()
  let generation = 0
  function invalidate() {
    generation++
    pendingDownload.value = undefined
    downloading.value = false
  }
  watch([() => currentAuthSession.value, () => currentProjectId.value], invalidate, { flush: 'sync' })
  onScopeDispose(invalidate)

  async function deliver(produce: () => Promise<DataArtifact>, success: string): Promise<boolean> {
    if (downloading.value) return false
    const started = generation
    downloading.value = true
    let artifact: DataArtifact | undefined
    try {
      artifact = await produce()
      if (started !== generation) return false
      await gateway.downloadArtifact(artifact)
      if (started !== generation) return false
      pendingDownload.value = undefined
      message.success(success)
    } catch (error) {
      if (started !== generation) return false
      if (!artifact) {
        message.error(error instanceof Error ? error.message : '生成文件失败')
        return false
      }
      pendingDownload.value = artifact
      message.warning(`“${artifact.fileName}”已生成，但下载失败。可重试下载，无需重新生成。`)
    } finally {
      if (started === generation) downloading.value = false
    }
    return true // The file exists, even if the transfer must be retried.
  }

  function createAndDownload(factory: () => Promise<DataArtifact>, success: string) {
    return pendingDownload.value ? Promise.resolve(false) : deliver(factory, success)
  }
  function retryDownload() {
    const existing = pendingDownload.value
    if (existing) return deliver(() => Promise.resolve(existing), '已发起文件下载')
  }
  function dismissDownload() {
    if (!downloading.value) pendingDownload.value = undefined
  }

  return { pendingDownload, downloading, createAndDownload, retryDownload, dismissDownload }
}
