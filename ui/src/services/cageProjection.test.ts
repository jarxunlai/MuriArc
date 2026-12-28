import { describe, expect, it } from 'vitest'
import { RemoteHttpGateway } from './gateway'

// In-memory responses isolate the gateway's projection work from HTTP and JSON parsing.
function fixture(cages: unknown[], animals: unknown[]) {
  return new RemoteHttpGateway({
    fetch: async (input) => {
      const data = String(input).includes('/cages') ? cages : animals
      return { ok: true, status: 200, json: async () => ({ data }) } as Response
    },
  })
}

describe('cage projection', () => {
  it('preserves display order, handles missing cages and deduplicates strains', async () => {
    const gateway = fixture(
      [{ id: 'A', capacity: 2 }, { id: 'B', capacity: 5 }, { id: 'C', capacity: 2 }],
      [
        { id: '1', current_cage_id: 'A', strain: 'X' },
        { id: '2', current_cage_id: 'C' },
        { id: '3', current_cage_id: 'A', strain: 'Y' },
        { id: '4', current_cage_id: 'A', strain: 'X' },
        { id: '5', current_cage_id: null },
        { id: '6', current_cage_id: 'unavailable' },
      ],
    )
    expect(await gateway.listCages()).toMatchObject([
      { id: 'A', animalIds: ['1', '3', '4'], status: 'attention', summary: 'X · Y' },
      { id: 'B', animalIds: [], status: 'empty', summary: '空笼' },
      { id: 'C', animalIds: ['2'], status: 'normal', summary: '1 只动物' },
    ])
  })

  it('reports warm projection latency on a synthetic registry', async () => {
    const rows = Number(process.env.MURIARC_CAGE_ROWS ?? 100)
    expect(Number.isInteger(rows) && rows >= 2 && rows <= 50000).toBe(true)
    const cages = Array.from({ length: Math.ceil(rows / 2) }, (_, i) => ({
      id: `cage-${i}`, display_id: `C${i}`, section: 'R1', capacity: 4,
    }))
    const animals = Array.from({ length: rows }, (_, i) => ({
      id: `animal-${i}`, current_cage_id: cages[Math.floor(i / 2)]!.id, strain: 'SYN',
    }))
    const gateway = fixture(cages, animals)
    const samples: number[] = []
    for (let index = 0; index < (rows > 100 ? 24 : 5); index++) {
      const start = performance.now()
      const result = await gateway.listCages()
      const elapsed = performance.now() - start
      expect(result.length).toBe(cages.length)
      expect(result.flatMap(cage => cage.animalIds)).toEqual(animals.map(a => a.id))
      if (index >= 3) samples.push(elapsed)
    }
    samples.sort((a, b) => a - b)
    if (rows > 100) process.stdout.write(JSON.stringify({
      rows, samples: samples.length, p50_ms: samples[Math.floor(samples.length / 2)],
      p95_ms: samples[Math.ceil(samples.length * .95) - 1],
    }) + '\n')
  }, 120_000)
})
