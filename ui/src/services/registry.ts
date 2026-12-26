import type { AnimalAccessContext, MuriArcGateway } from './gateway'

/** One projection per page load. Older native and demo transports keep their
 * existing pair of calls. Never cache registry rows beyond the caller's scope. */
export async function loadRegistry(gateway: MuriArcGateway, context?: AnimalAccessContext) {
  if (gateway.listRegistry) return gateway.listRegistry(context)
  const [cages, animals] = await Promise.all([gateway.listCages(context), gateway.listAnimals(context)])
  return { cages, animals }
}

/** Only suggest a number. Never infer sex, genotype, dates or measurements. */
export function nextDisplayId(current: string, used: ReadonlySet<string>): string {
  const match = /^(.*?)([0-9]+)$/.exec(current.trim())
  if (!match) return ''
  const [, prefix, suffix] = match
  if (suffix.length > 15) return ''
  let number = Number(suffix)
  for (let index = 0; index <= used.size; index++) {
    const candidate = prefix + String(++number).padStart(suffix.length, '0')
    if (candidate.length > 64) return ''
    if (!used.has(candidate)) return candidate
  }
  return ''
}
