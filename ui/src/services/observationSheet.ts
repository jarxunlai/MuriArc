import type { Observation, Participation, RecordedObservation } from '@/domain/models'

export const sheetPageSize = 500

export async function loadCurrentValues(
  experimentId: string,
  request: (offset: number, limit: number) => Promise<RecordedObservation[]>,
) {
  const results: RecordedObservation[] = []
  const seen = new Set<string>()
  for (let offset = 0; offset <= 100_000; offset += sheetPageSize) {
    const page = await request(offset, sheetPageSize)
    if (page.length > sheetPageSize) throw new Error('数据页过大，请重新打开实验')
    for (const row of page) {
      const { observation, value } = row
      if (observation.experimentId !== experimentId || value.observationId !== observation.id
        || value.version !== observation.currentValueVersion || seen.has(observation.id)) {
        throw new Error('工作表记录或版本不一致，请重新打开实验')
      }
      seen.add(observation.id)
      results.push(row)
    }
    if (page.length < sheetPageSize) return results
  }
  throw new Error('当前实验工作表过大，请缩小查询范围')
}

/** The first matching observation is the original worksheet cell, even when
 * an older data set contains more than one context for that coordinate. */
export function animalCellIndex(observations: Observation[]) {
  const cells = new Map<string, Observation>()
  const key = (animal: string, event: string, field: string) => JSON.stringify([animal, event, field])
  for (const row of observations) {
    if (row.subjectType !== 'animal') continue
    const id = key(row.subjectId, row.experimentEventId, row.definitionId)
    if (!cells.has(id)) cells.set(id, row)
  }
  return (animal: string, event: string, field: string) => cells.get(key(animal, event, field))
}

export function nextOpenCell(
  participants: Participation[], current: string,
  occupied: (animalId: string) => boolean,
): Participation | undefined {
  const index = participants.findIndex(p => p.animalId === current)
  if (index < 0) return
  return participants.find((p, i) => i > index && p.status === 'enrolled'
    && p.animalId !== current && !occupied(p.animalId))
}
