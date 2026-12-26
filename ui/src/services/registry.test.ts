import { describe, expect, it, vi } from 'vitest'
import type { MuriArcGateway } from './gateway'
import { loadRegistry, nextDisplayId } from './registry'

describe('consecutive registration', () => {
  it('preserves padding, skips occupied codes and does not infer a scheme from a name', () => {
    expect(nextDisplayId(' AB-009 ', new Set(['AB-010', 'AB-011']))).toBe('AB-012')
    expect(nextDisplayId('M099', new Set(['M100']))).toBe('M101')
    expect(nextDisplayId('0099', new Set())).toBe('0100')
    expect(nextDisplayId('9', new Set())).toBe('10')
    for (const value of ['', 'M-003a', 'M', 'x'.repeat(63) + '9', '1234567890123456']) {
      expect(nextDisplayId(value, new Set())).toBe('')
    }
  })

  it('takes one project snapshot per call and does not retain results across projects', async () => {
    const listRegistry = vi.fn().mockResolvedValue({ animals: [], cages: [] })
    const listAnimals = vi.fn()
    const listCages = vi.fn()
    const gateway = { listRegistry, listCages, listAnimals } as unknown as MuriArcGateway
    await loadRegistry(gateway, { projectId: 'p1' })
    await loadRegistry(gateway, { projectId: 'p2' })
    expect(listRegistry.mock.calls).toEqual([[{ projectId: 'p1' }], [{ projectId: 'p2' }]])
    expect(listAnimals).not.toHaveBeenCalled()
    expect(listCages).not.toHaveBeenCalled()
  })

  it('supports adapters with separate lists and forwards the same scope', async () => {
    const listAnimals = vi.fn().mockResolvedValue([{ id: 'a' }])
    const listCages = vi.fn().mockResolvedValue([{ id: 'c' }])
    const gateway = { listCages, listAnimals } as unknown as MuriArcGateway
    const context = { projectId: 'one' }
    expect(await loadRegistry(gateway, context)).toEqual({ animals: [{ id: 'a' }], cages: [{ id: 'c' }] })
    expect(listAnimals).toHaveBeenCalledWith(context)
    expect(listCages).toHaveBeenCalledWith(context)
  })
})
