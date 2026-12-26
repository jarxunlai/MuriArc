import { describe, expect, it, vi } from 'vitest'
import type { Participation, RecordedObservation } from '@/domain/models'
import { animalCellIndex, loadCurrentValues, nextOpenCell, sheetPageSize } from './observationSheet'

function row(id: string): RecordedObservation {
  return {
    observation: {
      id, projectId: 'p', experimentId: 'e', experimentEventId: 'day', definitionId: 'weight',
      subjectType: 'animal', subjectId: 'a-' + id, context: {}, currentValueVersion: 2, revision: 2,
    },
    value: {
      id: 'v-' + id, observationId: id, version: 2, value: { type: 'number', value: 0 },
      recordedAt: '2026-08-01T00:00:00Z', revision: 1,
    },
  }
}

describe('experiment sheet', () => {
  it('merges current versions with one request per page, preserving real zeros', async () => {
    const rows = Array.from({ length: sheetPageSize + 2 }, (_, index) => row(String(index)))
    const request = vi.fn(async (offset: number, limit: number) => rows.slice(offset, offset + limit))
    const loaded = await loadCurrentValues('e', request)
    expect(loaded).toEqual(rows)
    expect(request.mock.calls).toEqual([[0, sheetPageSize], [sheetPageSize, sheetPageSize]])
    expect(loaded[0].value.value).toEqual({ type: 'number', value: 0 })
  })

  it('rejects cross-experiment, duplicate, unrelated or stale rows without publishing partial results', async () => {
    const other = row('other')
    other.observation.experimentId = 'other'
    const stale = row('stale')
    stale.value.version = 1
    const unrelated = row('unrelated')
    unrelated.value.observationId = 'other'
    for (const page of [[other], [stale], [unrelated], [row('x'), row('x')]]) {
      await expect(loadCurrentValues('e', async () => page)).rejects.toThrow('不一致')
    }
    const full = Array.from({ length: sheetPageSize }, (_, i) => row(String(i)))
    await expect(loadCurrentValues('e', async offset => offset ? [row('0')] : full)).rejects.toThrow('不一致')
    await expect(loadCurrentValues('e', async () => [...full, row('more')])).rejects.toThrow('过大')
  })

  it('indexes only animal coordinates and respects order and enrollment state', () => {
    const first = row('1').observation
    const cell = animalCellIndex([
      { ...first, subjectType: 'experiment', id: 'ignored' }, first,
      { ...first, id: 'later', context: { site: 'b' } },
    ])
    expect(cell('a-1', 'day', 'weight')?.id).toBe('1')
    expect(cell('a-1', 'other', 'weight')).toBeUndefined()
    expect(cell('a-1', 'day', 'other')).toBeUndefined()
    const subjects = ['enrolled', 'enrolled', 'withdrawn', 'completed', 'enrolled']
      .map((status, index) => ({ status, id: String(index), animalId: 'a-' + index })) as Participation[]
    const occupied = (animalId: string) => Boolean(cell(animalId, 'day', 'weight'))
    expect(nextOpenCell(subjects, 'a-0', occupied)?.animalId).toBe('a-4')
    expect(nextOpenCell(subjects, 'a-4', occupied)).toBeUndefined()
    expect(nextOpenCell(subjects, 'unknown', occupied)).toBeUndefined()
  })
})
