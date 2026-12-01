import type { AiAutonomyView } from './models'

// The demo and a turn from a runtime without an autonomy projection show the
// same fallback. This is not an authorization decision, nor the composer's
// empty placeholder before a conversation is loaded.
export function defaultAiAutonomy(): AiAutonomyView {
  return {
    mode: 'ask',
    effectiveMode: 'ask',
    maxMode: 'full',
    batchLimit: 1,
    revision: 0,
    requiresHumanApproval: [
      'research_signature',
      'animal_transfer_or_death',
      'delete_or_bulk_import',
      'permissions_and_accounts',
      'audit_or_log_cleanup',
      'breeding_scientific_facts',
    ],
  }
}
