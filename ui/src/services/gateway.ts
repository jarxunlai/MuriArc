import { loadCurrentValues } from './observationSheet'
import { personalMode, personalWindowId } from './personalSync'
import { invoke } from '@tauri-apps/api/core'
import { shallowRef } from 'vue'
import type {
  AiAutonomyMode,
  AiAutonomyUpdateInput,
  AiAutonomyView,
  AiConversationDetail,
  AiConversationListInput,
  AiConversationSummary,
  AiConversationUpdateInput,
  AiDraftDecisionInput,
  AiDraftDecisionResponse,
  AiDraftStatus,
  AiEntityType,
  AiProviderKind,
  AiProviderPreset,
  AiSettings,
  AiSource,
  AiSourceArchiveInput,
  AiSourceListInput,
  AiSourceUploadInput,
  AiTurnInput,
  AiTurnResponse,
  AiWriteDraft,
  Animal,
  AnimalDraft,
  AnimalDetail,
  AnimalGenotype,
  AnimalSample,
  AuthSession,
  AuthUser,
  BreedingLine,
  BreedingPair,
  Cage,
  Cohort,
  Colony,
  CreatedLitter,
  DataJob,
  Experiment,
  ExperimentEvent,
  ExperimentTemplateSummary,
  GatewayMode,
  GeneAllele,
  GeneLocus,
  GenotypeComponentMode,
  GenotypeDefinition,
  GenotypingBatch,
  GenotypingBatchDetail,
  GenotypingBatchPreviewResult,
  GenotypingBatchReceipt,
  GenotypingBatchStatus,
  GenotypingImportPreview,
  GenotypingRecord,
  GenotypingState,
  Litter,
  LocusPrediction,
  LoginInput,
  ProjectInvitation,
  IssueInvitationInput,
  InvitedRegistrationInput,
  LabRole,
  ManagedUser,
  ManagedUserStatus,
  MatingEvent,
  Observation,
  ObservationDefinition,
  ObservationPolicy,
  ObservationSubjectType,
  ObservationValueData,
  ObservationValueRecord,
  ObservationValueType,
  Participation,
  PedigreeRelation,
  Procedure,
  ProjectRole,
  ProjectAnimalAssignment,
  ProjectSummary,
  RecordedObservation,
  RegisteredAnimalDraft,
  SaveAiSettingsInput,
  StartAiConversationInput,
  StartAiConversationResponse,
  TemplateFieldValueType,
  TimelineEvent,
  WorkspaceSettings,
} from '@/domain/models'
import { defaultAiAutonomy } from '@/domain/aiAutonomy'
import { DemoGateway } from './demoGateway'
import { builtinAiProviderPresets } from './aiProviderPresets'
import {
  activeProjectId,
  clearProjectContext,
  currentAuthSession,
  hasLabRegistryAccess,
} from './projectContext'

export { currentAuthSession } from './projectContext'

export interface CreateCageInput {
  code: string
  room: string
  rack: string
  capacity: number
}

export interface CreateAnimalInput {
  displayId: string
  assignmentProjectId?: string
  identifierScope: 'lab' | 'project'
  projectId?: string
  cageId?: string
  sex: 'male' | 'female' | 'unknown'
  strain: string
  birthDate?: string
  initialGenotypingRecords?: Array<{
    genotypeDefinitionId: string
    state: GenotypingState
    assessedAt?: string
    method?: string
    notes?: string
  }>
}

export interface CreateProjectInput {
  name: string
  description: string
}

export interface CreatePublishedTemplateInput {
  name: string
  description: string
  fieldKey: string
  fieldLabel: string
  fieldValueType: TemplateFieldValueType
  fieldUnit: string
}

export interface CreateExperimentInput {
  projectId: string
  templateVersionId: string
  name: string
  description: string
  startDate?: string
}

export interface CreateCohortInput {
  experimentId: string
  name: string
  description: string
}

export interface EnrollAnimalInput {
  experimentId: string
  animalId: string
  cohortId?: string
}

export interface CreateProcedureInput {
  experimentId: string
  animalId?: string
  name: string
  scheduledAt?: string
  performedAt?: string
  status: Procedure['status']
  details?: Record<string, unknown>
}

export interface CageAvailability {
  id: string
  section: string
  code: string
  occupied: number
  capacity: number
}

export interface AnimalAccessContext {
  projectId?: string
}

export interface CreateAnimalSampleInput {
  animalId: string
  projectId: string
  experimentId?: string
  sampleType: string
  quantity?: number
  unit?: string
  location?: string
  collectedAt?: string
}

export interface CreatePedigreeInput {
  projectId?: string
  animalId: string
  parentId: string
  parentType: 'father' | 'mother' | 'unknown'
}

export interface CreateGeneLocusInput {
  projectId?: string
  symbol: string
  description?: string
}

export interface CreateAlleleInput {
  projectId?: string
  locusId: string
  symbol: string
  description?: string
  isWildType: boolean
}

export interface CreateGenotypeInput {
  projectId?: string
  animalId: string
  locusId: string
  allele1Id?: string
  allele2Id?: string
  assessedAt?: string
}

export interface CreateGenotypeDefinitionInput {
  projectId?: string
  name: string
  description?: string
  components: Array<{
    locusId: string
    allele1Id: string
    allele2Id?: string
    mode: GenotypeComponentMode
    displayOrder: number
  }>
}

export interface CreateGenotypingRecordInput {
  projectId?: string
  animalId: string
  genotypeDefinitionId: string
  state: GenotypingState
  assessedAt?: string
  method?: string
  notes?: string
}

export interface CreateGenotypingBatchInput {
  projectId?: string
  batchNumber: string
  genotypeDefinitionId: string
  assessedAt: string
  method?: string
  notes?: string
}

export interface PreviewGenotypingBatchInput {
  batchId: string
  projectId?: string
  expectedRevision: number
  sourceAttachmentId: string
}

export interface CommitGenotypingBatchInput {
  batchId: string
  projectId?: string
  expectedRevision: number
  previewHash: string
}

export interface CancelGenotypingBatchInput {
  batchId: string
  projectId?: string
  expectedRevision: number
  reason: string
}

export interface GeneticsArchiveInput {
  id: string
  expectedRevision: number
  projectId?: string
}

export interface GeneticsReferenceCounts {
  activeGenotypeDefinitions: number
  genotypeDefinitions: number
  genotypingRecords: number
  breedingLines: number
}

export interface VoidGenotypingRecordInput {
  recordId: string
  expectedRevision: number
  reason: string
  projectId?: string
}

export interface CorrectGenotypingRecordInput {
  recordId: string
  expectedRevision: number
  reason: string
  genotypeDefinitionId: string
  state: GenotypingState
  assessedAt?: string
  method?: string
  notes?: string
  projectId?: string
}

export interface CorrectGenotypingRecordResult {
  voided: GenotypingRecord
  replacement: GenotypingRecord
}

export interface CreateBreedingLineInput {
  name: string
  description?: string
  genotypeDefinitionIds: string[]
}

export interface CreateColonyInput {
  breedingLineId: string
  name: string
  description?: string
}

export interface CreateBreedingPairInput {
  projectId?: string
  colonyId: string
  name: string
  maleAnimalId: string
  femaleAnimalIds: string[]
  startedAt?: string
}

export interface RetireBreedingPairInput {
  id: string
  expectedRevision: number
  endedAt?: string
}

export interface CreateMatingEventInput {
  projectId?: string
  breedingPairId: string
  maleAnimalId: string
  femaleAnimalId: string
  occurredAt?: string
  notes?: string
}

export interface CreateLitterInput {
  matingEventId: string
  bornOn: string
  sizeTotal: number
  drafts: Array<{ temporaryLabel: string; sex: Animal['sex'] }>
  notes?: string
}

export interface RegisterAnimalDraftInput {
  draftId: string
  expectedRevision: number
  identifierScope: 'lab' | 'project'
  projectId?: string
  displayId: string
  strain?: string
  initialCageId?: string
}

export interface BreedingPredictionInput {
  maleGenotypeDefinitionId: string
  femaleGenotypeDefinitionId: string
}

export interface CreateExperimentEventInput {
  experimentId: string
  eventKey: string
  label: string
  occurredAt?: string
  details?: Record<string, unknown>
}

export interface CreateObservationDefinitionInput {
  experimentId: string
  key: string
  label: string
  valueType: ObservationValueType
  unit?: string
  categories?: string[]
  policy: ObservationPolicy
}

export interface ObservationFilter {
  experimentId: string
  experimentEventId?: string
  subjectType?: ObservationSubjectType
  subjectId?: string
}

export interface RecordObservationInput {
  experimentId: string
  experimentEventId: string
  definitionId: string
  subjectType: ObservationSubjectType
  subjectId: string
  context?: Record<string, unknown>
  value: ObservationValueData
  recordedAt?: string
  notes?: string
}

export interface ReviseObservationInput {
  observationId: string
  expectedRevision: number
  value: ObservationValueData
  recordedAt?: string
  notes?: string
}

export type AttachmentTarget = 'project' | 'animal' | 'genotyping_batch' | 'experiment' | 'measurement' | 'sample'

export interface AttachmentMetadata {
  id: string
  projectId?: string
  entityType: AttachmentTarget
  entityId: string
  fileName: string
  mediaType?: string
  sizeBytes: number
  sha256: string
  version: number
  revision: number
  contentHref: string
  previewSupported: boolean
  previewHref?: string
  previewReason?: string
  createdAt: string
}

export interface AttachmentScope {
  entityType: AttachmentTarget
  entityId: string
  projectId?: string
}

export interface UploadAttachmentInput extends AttachmentScope {
  fileName: string
  mediaType?: string
  content: Blob
}

export interface DeleteAttachmentInput {
  id: string
  expectedRevision: number
  reason?: string
}

export interface OperationRecord {
  id: string
  operationCode: string
  operationVersion: number
  title: string
  summary: string
  entityType: string
  entityId: string
  entityNameSnapshot?: string
  entityRevision?: number
  projectId?: string
  actor: { actor_type: string; user_id?: string; display_name: string }
  source: string
  requestId?: string
  reason?: string
  operationParams: Record<string, unknown>
  before?: unknown
  after?: unknown
  occurredAt: string
  batchCount: number
}
export interface AttachmentLinkRecord {
  id: string
  attachment_id: string
  target_type: string
  target_id: string
  project_id: string
}
export interface LibraryRecord {
  attachment: AttachmentMetadata
  links: AttachmentLinkRecord[]
  derivatives: Array<Record<string, unknown>>
  status: string
}
export interface PrivateImageRecord {
  image: {
    id: string
    conversation_id?: string
    project_id?: string
    status: string
    expires_at: string
    meta: { revision: number }
  }
  fileName: string
  mediaType?: string
  sizeBytes: number
  sha256: string
  contentHref?: string
  previewHref?: string
  retentionDays: number
}

export interface AiObservationDataCell {
  definitionId: string
  subjectType: ObservationSubjectType
  subjectId: string
}

export interface AiExtractionEvidence {
  displayOrder: number
  privateImageId: string
  privateAttachmentId: string
  promotedAttachmentId?: string
  originalSha256: string
  sanitizedSha256: string
}

export interface AiExtractionModelTrace {
  profileId: string
  profileVersion: number
  purpose: string
  inputTokens: number
  outputTokens: number
  totalTokens: number
  providerRequestId?: string
  trace?: Record<string, unknown>
}

export interface AiExtractionCandidate {
  itemIndex: number
  confidence: number
  selected: boolean
  sourceLabel?: string
  value: ObservationValueData
  notes?: string
}

export interface AiExtractionRecord {
  id: string
  projectId: string
  experimentId: string
  experimentEventId: string
  currentDataCell?: AiObservationDataCell
  status: string
  candidates: AiExtractionCandidate[]
  evidence: AiExtractionEvidence[]
  modelTrace?: AiExtractionModelTrace
  revision: number
}

export interface CreateAiExtractionInput {
  imageIds: string[]
  projectId: string
  experimentId: string
  experimentEventId: string
  currentDataCell: AiObservationDataCell
  visionModelProfileId?: string
}

export interface ApproveAiExtractionInput {
  expectedRevision: number
  selections: Array<{
    itemIndex: number
    value: ObservationValueData
    notes?: string
  }>
}

export interface RejectAiExtractionInput {
  expectedRevision: number
}

export interface AppliedAiExtraction {
  draft: AiExtractionRecord
  observations: Observation[]
  attachments: Array<{
    id: string
    fileName: string
    sha256: string
    mediaType?: string
  }>
  links: Array<{
    id: string
    attachmentId: string
    targetType: string
    targetId: string
    projectId: string
  }>
}
export interface AiDiagnostics {
  runtimeConfigured: boolean
  labEnabled: boolean
  userEnabled: boolean
  providerPresetsAvailable: boolean
  status: string
  providerConfigured: boolean
  providerEnabled: boolean
  credentialConfigured: boolean
  supportsVision: boolean
  textModelConfigured: boolean
  visionModelConfigured: boolean
  localEndpointCount: number
  cloudEndpointCount: number
}
export interface AiLabSettings {
  enabled: boolean
  customUrlApprovalRequired: boolean
  configuredUserCount: number
  enabledUserCount: number
  visionUserCount: number
  revision: number
  maxAutonomyMode: AiAutonomyMode
}
export interface TechnicalLogPolicy {
  maxRows: number
  minRetentionDays: number
  revision: number
}
export interface TechnicalLogCleanupPreview {
  totalRows: number
  eligibleRows: number
  cutoff: string
  policyRevision: number
}

export interface AiProviderEndpoint {
  id: string
  providerKind: AiProviderKind
  protocol: AiProviderProtocol
  label: string
  baseUrl: string
  enabled: boolean
  builtin: boolean
  revision: number
}

export type AiProviderProtocol =
  | 'openai_chat_completions'
  | 'openai_responses'
  | 'anthropic_messages'

export type AiProviderTransport = 'open_ai_compatible' | 'local_http'

export interface AiModelProfileView {
  id: string
  name: string
  currentVersion: number
  archivedAt?: string | null
  revision: number
  protocol: AiProviderProtocol
  transport: AiProviderTransport
  baseUrl: string
  modelId: string
  supportsVision: boolean
  contextWindowTokens: number
  maxInputTokens: number
  maxOutputTokens: number
  historyTokenBudget: number
  historyTurns: number
  temperature: number
  timeoutMs: number
  hasKey: boolean
  isDefaultConversation: boolean
  isDefaultVision: boolean
  createdAt?: string
  updatedAt?: string
}

export interface SaveAiModelProfileInput {
  name: string
  protocol: AiProviderProtocol
  transport: AiProviderTransport
  baseUrl: string
  modelId: string
  supportsVision: boolean
  contextWindowTokens: number
  maxInputTokens: number
  maxOutputTokens: number
  historyTokenBudget: number
  historyTurns: number
  temperature: number
  timeoutMs: number
  expectedRevision?: number
  /** Omit to preserve the exact-version credential when its identity is unchanged. */
  apiKey?: string
}

export interface ValidateAiModelProfileInput
  extends Omit<SaveAiModelProfileInput, 'name' | 'expectedRevision'> {
  profileId?: string
  currentVersion?: number
}

export interface AiModelValidationResult {
  ok: boolean
  latencyMs: number
  errorCode?: string
}

export interface AiModelDefaultsView {
  defaultConversationProfileId?: string | null
  defaultVisionProfileId?: string | null
  revision: number
}

export interface SaveAiModelDefaultsInput {
  defaultConversationProfileId: string | null
  defaultVisionProfileId: string | null
  expectedRevision: number
}

export interface SaveAiProviderEndpointInput {
  providerKind: AiProviderKind
  protocol: AiProviderProtocol
  label: string
  baseUrl: string
  enabled: boolean
}

export interface ChangePasswordInput {
  currentPassword: string
  newPassword: string
}

export interface UpdateProfileInput {
  displayName: string
}

export interface CreateManagedUserInput {
  email: string
  displayName: string
  temporaryPassword: string
  currentPassword: string
  labRole?: LabRole
  projectRoles: Array<{ projectId: string; role: ProjectRole }>
}

export interface UpdateManagedUserProfileInput {
  expectedRevision: number
  email: string
  displayName: string
  currentPassword: string
}

export interface ResetManagedUserPasswordInput {
  expectedCredentialRevision: number
  temporaryPassword: string
  currentPassword: string
}

export interface SetManagedUserStatusInput {
  expectedRevision: number
  status: ManagedUserStatus
  currentPassword: string
}

export interface GrantLabRoleInput {
  expectedUserRevision: number
  role: LabRole
  currentPassword: string
}

export interface GrantProjectRoleInput {
  expectedUserRevision: number
  projectId: string
  role: ProjectRole
  currentPassword: string
}

export interface UpdateLabRoleInput {
  expectedRevision: number
  role: LabRole
  currentPassword: string
}

export interface UpdateProjectRoleInput {
  expectedRevision: number
  role: ProjectRole
  currentPassword: string
}

export interface RevokeMembershipInput {
  expectedRevision: number
  currentPassword: string
}

export interface LocalStorageStatus {
  activeDataRoot: string
  defaultDataRoot: string
  usesCustomRoot: boolean
  migrationPending: boolean
  pendingTargetRoot?: string
  requiresRestart: boolean
}

export interface LocalStorageSelection {
  selectionToken: string
  targetDataRoot: string
}

export interface StorageMigrationRequestResult {
  scheduled: boolean
  requiresRestart: boolean
  targetDataRoot: string
}

export interface DesktopUpgradeSpace {
  dataFreeBytes: number
  dataRequiredBytes: number
  controlFreeBytes: number
  controlRequiredBytes: number
  sufficient: boolean
}

export interface DesktopUpdateStatus {
  available: boolean
  currentVersion: string
  targetVersion?: string
  migrationClass?: 'm0' | 'm1' | 'm2' | 'm3'
  artifactSizeBytes?: number
  space?: DesktopUpgradeSpace
  requiresRestart: boolean
  requiresVerifiedRecovery: boolean
}

export interface RuntimeCapabilities {
  profile: 'private' | 'cloudflare-public'
  credentialPolicyRevision: number
  passwordMinChars: number
  passwordMaxBytes: number
  attachmentMaxBytes: number
  importMaxBytes: number
  aiSourceMaxBytes: number
  externalApiEnabled: boolean
  mcpEnabled: boolean
  chunkedAttachmentUpload: boolean
  invitationRegistration?: boolean
}

export const currentRuntimeCapabilities = shallowRef<RuntimeCapabilities>({
  profile: 'private',
  credentialPolicyRevision: 1,
  passwordMinChars: 8,
  passwordMaxBytes: 1024,
  attachmentMaxBytes: 100 * 1024 * 1024,
  importMaxBytes: 32 * 1024 * 1024,
  aiSourceMaxBytes: 32 * 1024 * 1024,
  externalApiEnabled: false,
  mcpEnabled: false,
  chunkedAttachmentUpload: false,
})

export interface MuriArcGateway {
  readonly mode: GatewayMode
  readonly displayName: string
  readonly currentSession?: AuthSession
  readonly requiresLocalWelcome?: boolean
  getRuntimeCapabilities?(): Promise<RuntimeCapabilities>
  listRegistry?(context?: AnimalAccessContext): Promise<{ animals: Animal[]; cages: Cage[] }>
  cageAvailability(): Promise<CageAvailability[]>
  listCages(context?: AnimalAccessContext): Promise<Cage[]>
  createCage(input: CreateCageInput): Promise<Cage>
  createAnimal(input: CreateAnimalInput): Promise<Animal>
  listAnimals(context?: AnimalAccessContext): Promise<Animal[]>
  getAnimal(id: string, context?: AnimalAccessContext): Promise<Animal | undefined>
  getAnimalDetail(id: string, context?: AnimalAccessContext): Promise<AnimalDetail>
  searchAnimalSummaries?(term: string, context?: AnimalAccessContext, signal?: AbortSignal): Promise<Animal[]>
  getAnimalRecord?(id: string, cageNames: ReadonlyMap<string, string> | undefined, context?: AnimalAccessContext):
    Promise<{ summary: Animal; detail: AnimalDetail; cageNames: ReadonlyMap<string, string> }>
  createAnimalSample(input: CreateAnimalSampleInput): Promise<AnimalSample>
  createPedigree(input: CreatePedigreeInput): Promise<PedigreeRelation>
  listGeneLoci(projectId?: string, includeArchived?: boolean): Promise<GeneLocus[]>
  geneLocusReferences(id: string, projectId?: string): Promise<GeneticsReferenceCounts>
  archiveGeneLocus(input: GeneticsArchiveInput): Promise<GeneLocus>
  restoreGeneLocus(input: GeneticsArchiveInput): Promise<GeneLocus>
  createGeneLocus(input: CreateGeneLocusInput): Promise<GeneLocus>
  listAlleles(locusId: string, projectId?: string, includeArchived?: boolean): Promise<GeneAllele[]>
  alleleReferences(id: string, projectId?: string): Promise<GeneticsReferenceCounts>
  archiveAllele(input: GeneticsArchiveInput): Promise<GeneAllele>
  restoreAllele(input: GeneticsArchiveInput): Promise<GeneAllele>
  createAllele(input: CreateAlleleInput): Promise<GeneAllele>
  listGenotypes(animalId: string, projectId?: string): Promise<AnimalGenotype[]>
  createGenotype(input: CreateGenotypeInput): Promise<AnimalGenotype>
  listGenotypeDefinitions(projectId?: string, includeArchived?: boolean): Promise<GenotypeDefinition[]>
  genotypeDefinitionReferences(id: string, projectId?: string): Promise<GeneticsReferenceCounts>
  archiveGenotypeDefinition(input: GeneticsArchiveInput): Promise<GenotypeDefinition>
  restoreGenotypeDefinition(input: GeneticsArchiveInput): Promise<GenotypeDefinition>
  createGenotypeDefinition(input: CreateGenotypeDefinitionInput): Promise<GenotypeDefinition>
  listGenotypingRecords(animalId: string, projectId?: string): Promise<GenotypingRecord[]>
  createGenotypingRecord(input: CreateGenotypingRecordInput): Promise<GenotypingRecord>
  voidGenotypingRecord(input: VoidGenotypingRecordInput): Promise<GenotypingRecord>
  correctGenotypingRecord(input: CorrectGenotypingRecordInput): Promise<CorrectGenotypingRecordResult>
  listGenotypingBatches?(projectId?: string, status?: GenotypingBatchStatus): Promise<GenotypingBatch[]>
  getGenotypingBatch?(batchId: string, projectId?: string): Promise<GenotypingBatchDetail>
  getGenotypingBatchForRecord?(recordId: string, projectId?: string): Promise<GenotypingBatch | undefined>
  createGenotypingBatch?(input: CreateGenotypingBatchInput): Promise<GenotypingBatch>
  previewGenotypingBatch?(input: PreviewGenotypingBatchInput): Promise<GenotypingBatchPreviewResult>
  commitGenotypingBatch?(input: CommitGenotypingBatchInput): Promise<GenotypingBatchReceipt>
  cancelGenotypingBatch?(input: CancelGenotypingBatchInput): Promise<GenotypingBatch>
  downloadGenotypingBatchTemplate?(): Promise<Blob>
  listBreedingLines(): Promise<BreedingLine[]>
  createBreedingLine(input: CreateBreedingLineInput): Promise<BreedingLine>
  listColonies(breedingLineId?: string): Promise<Colony[]>
  createColony(input: CreateColonyInput): Promise<Colony>
  listBreedingPairs(colonyId?: string): Promise<BreedingPair[]>
  createBreedingPair(input: CreateBreedingPairInput): Promise<BreedingPair>
  retireBreedingPair(input: RetireBreedingPairInput): Promise<BreedingPair>
  listMatingEvents(breedingPairId: string): Promise<MatingEvent[]>
  createMatingEvent(input: CreateMatingEventInput): Promise<MatingEvent>
  listLitters(breedingPairId: string): Promise<Litter[]>
  createLitter(input: CreateLitterInput): Promise<CreatedLitter>
  listAnimalDrafts(litterId: string): Promise<AnimalDraft[]>
  registerAnimalDraft(input: RegisterAnimalDraftInput): Promise<RegisteredAnimalDraft>
  predictBreeding(input: BreedingPredictionInput): Promise<LocusPrediction[]>
  moveAnimals(animalIds: string[], targetCageId: string): Promise<void>
  createProject(input: CreateProjectInput): Promise<ProjectSummary>
  listProjects(): Promise<ProjectSummary[]>
  listProjectAnimalAssignments?(projectId: string): Promise<ProjectAnimalAssignment[]>
  assignAnimalsToProject?(projectId: string, animalIds: string[], reason?: string): Promise<ProjectAnimalAssignment[]>
  removeAnimalsFromProject?(projectId: string, assignments: Array<{ assignmentId: string; expectedRevision: number }>): Promise<ProjectAnimalAssignment[]>
  listPublishedTemplates(): Promise<ExperimentTemplateSummary[]>
  createPublishedTemplate(input: CreatePublishedTemplateInput): Promise<ExperimentTemplateSummary>
  createExperiment(input: CreateExperimentInput): Promise<Experiment>
  completeExperiment(id: string, expectedRevision: number): Promise<Experiment>
  cancelExperiment(id: string, expectedRevision: number): Promise<Experiment>
  listExperiments(): Promise<Experiment[]>
  listCohorts(experimentId: string): Promise<Cohort[]>
  createCohort(input: CreateCohortInput): Promise<Cohort>
  listParticipations(projectId: string, experimentId: string): Promise<Participation[]>
  enrollAnimal(input: EnrollAnimalInput): Promise<Participation>
  completeParticipation(id: string, expectedRevision: number): Promise<Participation>
  withdrawParticipation(id: string, expectedRevision: number): Promise<Participation>
  listProcedures(experimentId: string): Promise<Procedure[]>
  createProcedure(input: CreateProcedureInput): Promise<Procedure>
  listExperimentEvents(experimentId: string): Promise<ExperimentEvent[]>
  createExperimentEvent(input: CreateExperimentEventInput): Promise<ExperimentEvent>
  listObservationDefinitions(experimentId: string): Promise<ObservationDefinition[]>
  createObservationDefinition(input: CreateObservationDefinitionInput): Promise<ObservationDefinition>
  currentObservations(experimentId: string): Promise<RecordedObservation[]>
  listObservations(filter: ObservationFilter): Promise<Observation[]>
  recordObservation(input: RecordObservationInput): Promise<RecordedObservation>
  listObservationValues(observationId: string): Promise<ObservationValueRecord[]>
  reviseObservation(input: ReviseObservationInput): Promise<RecordedObservation>
  listDataJobs(): Promise<DataJob[]>
  listAttachments?(scope: AttachmentScope): Promise<AttachmentMetadata[]>
  uploadAttachment?(input: UploadAttachmentInput): Promise<AttachmentMetadata>
  downloadAttachment?(id: string): Promise<Blob>
  deleteAttachment?(input: DeleteAttachmentInput): Promise<AttachmentMetadata>
  getWorkspaceSettings?(): Promise<WorkspaceSettings>
  saveWorkspaceSettings?(input: WorkspaceSettings): Promise<WorkspaceSettings>
  getLocalStorageStatus?(): Promise<LocalStorageStatus>
  chooseLocalStorageDirectory?(): Promise<LocalStorageSelection | undefined>
  requestLocalStorageMigration?(selectionToken: string): Promise<StorageMigrationRequestResult>
  requestRestoreDefaultStorage?(): Promise<StorageMigrationRequestResult>
  openLocalStorageDirectory?(): Promise<void>
  checkDesktopUpdate?(): Promise<DesktopUpdateStatus>
  applyDesktopUpdate?(input: {
    version: string
    maintenanceClass: 'm0' | 'm1' | 'm2' | 'm3'
    confirmVerifiedRecovery: boolean
  }): Promise<void>
  getAiSettings?(): Promise<AiSettings>
  saveAiSettings?(input: SaveAiSettingsInput): Promise<AiSettings>
  clearAiApiKey?(): Promise<AiSettings>
  testAiSettings?(): Promise<{ ok: boolean; latencyMs: number; errorCode?: string }>
  listAiModelProfiles?(includeArchived?: boolean): Promise<AiModelProfileView[]>
  getAiModelProfile?(id: string): Promise<AiModelProfileView>
  createAiModelProfile?(input: SaveAiModelProfileInput): Promise<AiModelProfileView>
  updateAiModelProfile?(id: string, input: SaveAiModelProfileInput): Promise<AiModelProfileView>
  validateAiModelProfile?(input: ValidateAiModelProfileInput): Promise<AiModelValidationResult>
  clearAiModelProfileKey?(id: string): Promise<AiModelProfileView>
  archiveAiModelProfile?(id: string, expectedRevision: number): Promise<AiModelProfileView>
  getAiModelDefaults?(): Promise<AiModelDefaultsView>
  saveAiModelDefaults?(input: SaveAiModelDefaultsInput): Promise<AiModelDefaultsView>
  getAiDiagnostics?(): Promise<AiDiagnostics>
  listAiProviderPresets?(): Promise<AiProviderPreset[]>
  getAiLabSettings?(): Promise<AiLabSettings>
  saveAiLabSettings?(input: { enabled: boolean; customUrlApprovalRequired: boolean; maxAutonomyMode: AiAutonomyMode }): Promise<AiLabSettings>
  listAiProviderEndpoints?(): Promise<AiProviderEndpoint[]>
  saveAiProviderEndpoint?(input: SaveAiProviderEndpointInput, id?: string): Promise<AiProviderEndpoint>
  disableAiProviderEndpoint?(id: string): Promise<AiProviderEndpoint>
  listOperations?(query?: URLSearchParams): Promise<OperationRecord[]>
  getTechnicalLogPolicy?(): Promise<TechnicalLogPolicy>
  saveTechnicalLogPolicy?(input: { maxRows: number; minRetentionDays: number; expectedRevision: number }): Promise<TechnicalLogPolicy>
  previewTechnicalLogCleanup?(): Promise<TechnicalLogCleanupPreview>
  cleanupTechnicalLogs?(input: { expectedPolicyRevision: number; expectedEligibleRows: number }): Promise<TechnicalLogCleanupPreview>
  listLibrary?(projectId: string, experimentId?: string): Promise<LibraryRecord[]>
  listPrivateImages?(conversationId?: string, projectId?: string): Promise<PrivateImageRecord[]>
  uploadPrivateImage?(file: File, conversationId?: string): Promise<PrivateImageRecord>
  readPrivateImage?(id: string): Promise<Blob>
  archivePrivateImage?(id: string, projectId: string, expectedRevision: number): Promise<PrivateImageRecord>
  listAiExtractions?(projectId?: string): Promise<AiExtractionRecord[]>
  createAiExtraction?(input: CreateAiExtractionInput): Promise<AiExtractionRecord>
  approveAiExtraction?(id: string, input: ApproveAiExtractionInput): Promise<AppliedAiExtraction>
  rejectAiExtraction?(id: string, input: RejectAiExtractionInput): Promise<AiExtractionRecord>
  startAiConversation(input: StartAiConversationInput): Promise<StartAiConversationResponse>
  aiTurn(input: AiTurnInput): Promise<AiTurnResponse>
  listAiConversations(projectId?: string, limit?: number): Promise<AiConversationSummary[]>
  queryAiConversations?(input?: AiConversationListInput): Promise<AiConversationSummary[]>
  getAiConversation(conversationId: string, limit?: number, beforeSequence?: number): Promise<AiConversationDetail>
  updateAiConversation?(
    conversationId: string,
    input: AiConversationUpdateInput,
  ): Promise<AiConversationSummary>
  uploadAiSource?(input: AiSourceUploadInput): Promise<AiSource>
  listAiSources?(input: AiSourceListInput): Promise<AiSource[]>
  archiveAiSource?(sourceId: string, input: AiSourceArchiveInput): Promise<AiSource>
  deleteAiSource?(sourceId: string): Promise<void>
  getAiAutonomy?(conversationId: string): Promise<AiAutonomyView>
  setAiAutonomy?(conversationId: string, input: AiAutonomyUpdateInput): Promise<AiAutonomyView>
  listAiDrafts(projectId?: string, status?: AiDraftStatus): Promise<AiWriteDraft[]>
  getAiDraft(draftId: string): Promise<AiWriteDraft>
  decideAiDraft(draftId: string, input: AiDraftDecisionInput): Promise<AiDraftDecisionResponse>
  restoreSession?(): Promise<AuthSession>
  renewPersonalSession?(): Promise<AuthSession>
  login?(input: LoginInput): Promise<AuthSession>
  registerInvited?(input: InvitedRegistrationInput): Promise<void>
  listInvitations?(): Promise<ProjectInvitation[]>
  issueInvitation?(input: IssueInvitationInput): Promise<{ invitation: ProjectInvitation; code: string }>
  revokeInvitation?(id: string, input: { expectedRevision: number; currentPassword: string }): Promise<void>
  logout?(): Promise<void>
  changePassword?(input: ChangePasswordInput): Promise<AuthSession>
  updateProfile?(input: UpdateProfileInput): Promise<AuthSession>
  listManagedUsers?(projectId?: string): Promise<ManagedUser[]>
  createManagedUser?(input: CreateManagedUserInput): Promise<ManagedUser>
  updateManagedUserProfile?(userId: string, input: UpdateManagedUserProfileInput): Promise<ManagedUser>
  resetManagedUserPassword?(userId: string, input: ResetManagedUserPasswordInput): Promise<ManagedUser>
  setManagedUserStatus?(userId: string, input: SetManagedUserStatusInput): Promise<ManagedUser>
  grantLabRole?(userId: string, input: GrantLabRoleInput): Promise<ManagedUser>
  grantProjectRole?(userId: string, input: GrantProjectRoleInput): Promise<ManagedUser>
  updateLabRole?(membershipId: string, input: UpdateLabRoleInput): Promise<ManagedUser>
  updateProjectRole?(membershipId: string, input: UpdateProjectRoleInput): Promise<ManagedUser>
  revokeMembership?(membershipId: string, input: RevokeMembershipInput): Promise<ManagedUser>
}

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>
type GatewaySelection = GatewayMode | 'demo'

export class GatewayError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message)
    this.name = 'GatewayError'
  }
}

function gatewayError(error: unknown): Error {
  if (error instanceof Error) return error
  if (typeof error === 'string') return new GatewayError(error)
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>
    if (typeof record.message === 'string') {
      return new GatewayError(
        record.message,
        typeof record.code === 'string' ? record.code : undefined,
      )
    }
    if (record.error && typeof record.error === 'object') {
      const nested = record.error as Record<string, unknown>
      if (typeof nested.message === 'string') {
        return new GatewayError(
          nested.message,
          typeof nested.code === 'string' ? nested.code : undefined,
        )
      }
    }
  }
  return new GatewayError('MuriArc 操作失败')
}

export class LocalTauriGateway implements MuriArcGateway {
  readonly mode = 'local' as const
  readonly displayName = '个人本地库'
  readonly requiresLocalWelcome = true

  constructor(private readonly invokeCommand: Invoke = invoke) {}

  private async call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
    try {
      return await this.invokeCommand<T>(command, args)
    } catch (error) {
      throw gatewayError(error)
    }
  }

  getLocalStorageStatus() {
    return this.call<LocalStorageStatus>('get_local_storage_status')
  }
  async chooseLocalStorageDirectory() {
    const selection = await this.call<LocalStorageSelection | null>(
      'choose_local_storage_directory',
    )
    return selection ?? undefined
  }
  requestLocalStorageMigration(selectionToken: string) {
    return this.call<StorageMigrationRequestResult>('request_local_storage_migration', {
      input: { selectionToken },
    })
  }
  requestRestoreDefaultStorage() {
    return this.call<StorageMigrationRequestResult>('request_restore_default_storage')
  }
  openLocalStorageDirectory() {
    return this.call<void>('open_local_storage_directory')
  }
  checkDesktopUpdate() {
    return this.call<DesktopUpdateStatus>('check_desktop_update')
  }
  applyDesktopUpdate(input: {
    version: string
    maintenanceClass: 'm0' | 'm1' | 'm2' | 'm3'
    confirmVerifiedRecovery: boolean
  }) {
    return this.call<void>('apply_desktop_update', { input })
  }

  cageAvailability() { return this.call<CageAvailability[]>('cage_availability') }
  listCages(_context?: AnimalAccessContext) { return this.call<Cage[]>('list_cages') }
  createCage(input: CreateCageInput) { return this.call<Cage>('create_cage', { input }) }
  createAnimal(input: CreateAnimalInput) { return this.call<Animal>('create_animal', { input }) }
  listAnimals(_context?: AnimalAccessContext) { return this.call<Animal[]>('list_animals') }
  getAnimal(id: string, _context?: AnimalAccessContext) {
    return this.call<Animal | undefined>('get_animal', { id })
  }
  getAnimalDetail(id: string, context?: AnimalAccessContext) {
    return this.call<AnimalDetail>('get_animal_detail', {
      animalId: id,
      projectId: context?.projectId,
    })
  }
  createAnimalSample(input: CreateAnimalSampleInput) {
    return this.call<AnimalSample>('create_animal_sample', { input })
  }
  createPedigree(input: CreatePedigreeInput) {
    return this.call<PedigreeRelation>('create_pedigree_relation', { input })
  }
  listGeneLoci(projectId?: string, includeArchived = false) {
    return this.call<GeneLocus[]>('list_gene_loci', { projectId, includeArchived })
  }
  geneLocusReferences(id: string, _projectId?: string) {
    return this.call<RawGeneticsReferenceCounts>('gene_locus_references', { id })
      .then(mapGeneticsReferenceCounts)
  }
  archiveGeneLocus(input: GeneticsArchiveInput) {
    const { projectId: _projectId, ...localInput } = input
    return this.call<GeneLocus>('archive_gene_locus', { input: localInput })
  }
  restoreGeneLocus(input: GeneticsArchiveInput) {
    const { projectId: _projectId, ...localInput } = input
    return this.call<GeneLocus>('restore_gene_locus', { input: localInput })
  }
  createGeneLocus(input: CreateGeneLocusInput) {
    return this.call<GeneLocus>('create_gene_locus', { input })
  }
  listAlleles(locusId: string, projectId?: string, includeArchived = false) {
    return this.call<GeneAllele[]>('list_alleles', { locusId, projectId, includeArchived })
  }
  alleleReferences(id: string, _projectId?: string) {
    return this.call<RawGeneticsReferenceCounts>('allele_references', { id })
      .then(mapGeneticsReferenceCounts)
  }
  archiveAllele(input: GeneticsArchiveInput) {
    const { projectId: _projectId, ...localInput } = input
    return this.call<GeneAllele>('archive_allele', { input: localInput })
  }
  restoreAllele(input: GeneticsArchiveInput) {
    const { projectId: _projectId, ...localInput } = input
    return this.call<GeneAllele>('restore_allele', { input: localInput })
  }
  createAllele(input: CreateAlleleInput) {
    return this.call<GeneAllele>('create_allele', { input })
  }
  listGenotypes(animalId: string, projectId?: string) {
    return this.call<AnimalGenotype[]>('list_genotypes', { animalId, projectId })
  }
  createGenotype(input: CreateGenotypeInput) {
    return this.call<AnimalGenotype>('create_genotype', { input })
  }
  listGenotypeDefinitions(_projectId?: string, includeArchived = false) {
    return this.call<RawGenotypeDefinition[]>('list_genotype_definitions', { includeArchived })
      .then((items) => items.map(mapGenotypeDefinition))
  }
  genotypeDefinitionReferences(id: string, _projectId?: string) {
    return this.call<RawGeneticsReferenceCounts>('genotype_definition_references', { id })
      .then(mapGeneticsReferenceCounts)
  }
  archiveGenotypeDefinition(input: GeneticsArchiveInput) {
    const { projectId: _projectId, ...localInput } = input
    return this.call<RawGenotypeDefinition>('archive_genotype_definition', { input: localInput })
      .then(mapGenotypeDefinition)
  }
  restoreGenotypeDefinition(input: GeneticsArchiveInput) {
    const { projectId: _projectId, ...localInput } = input
    return this.call<RawGenotypeDefinition>('restore_genotype_definition', { input: localInput })
      .then(mapGenotypeDefinition)
  }
  createGenotypeDefinition(input: CreateGenotypeDefinitionInput) {
    const { projectId: _projectId, ...localInput } = input
    return this.call<RawGenotypeDefinition>('create_genotype_definition', { input: localInput })
      .then(mapGenotypeDefinition)
  }
  listGenotypingRecords(animalId: string, _projectId?: string) {
    return this.call<RawGenotypingRecord[]>('list_genotyping_records', { animalId })
      .then((items) => items.map(mapGenotypingRecord))
  }
  createGenotypingRecord(input: CreateGenotypingRecordInput) {
    return this.call<RawGenotypingRecord>('create_genotyping_record', { input })
      .then(mapGenotypingRecord)
  }
  voidGenotypingRecord(input: VoidGenotypingRecordInput) {
    const { projectId: _projectId, ...localInput } = input
    return this.call<RawGenotypingRecord>('void_genotyping_record', { input: localInput })
      .then(mapGenotypingRecord)
  }
  correctGenotypingRecord(input: CorrectGenotypingRecordInput) {
    const { projectId: _projectId, ...localInput } = input
    return this.call<RawCorrectGenotypingRecordResult>('correct_genotyping_record', {
      input: localInput,
    }).then((result) => ({
      voided: mapGenotypingRecord(result.voided),
      replacement: mapGenotypingRecord(result.replacement),
    }))
  }
  listGenotypingBatches(projectId?: string, status?: GenotypingBatchStatus) {
    return this.call<RawGenotypingBatch[]>('list_genotyping_batches', {
      input: { projectId, status },
    }).then((items) => items.map(mapGenotypingBatch))
  }
  async getGenotypingBatch(batchId: string, _projectId?: string): Promise<GenotypingBatchDetail> {
    const result = await this.call<RawGenotypingBatchDetail>('get_genotyping_batch', { batchId })
    return mapGenotypingBatchDetail(result)
  }
  async getGenotypingBatchForRecord(recordId: string, _projectId?: string) {
    const result = await this.call<RawGenotypingBatch | null>('get_genotyping_batch_for_record', {
      recordId,
    })
    return result ? mapGenotypingBatch(result) : undefined
  }
  createGenotypingBatch(input: CreateGenotypingBatchInput) {
    return this.call<RawGenotypingBatch>('create_genotyping_batch', { input })
      .then(mapGenotypingBatch)
  }
  async previewGenotypingBatch(input: PreviewGenotypingBatchInput) {
    const { projectId: _projectId, ...localInput } = input
    return mapGenotypingBatchPreviewResult(
      await this.call<RawGenotypingBatchPreviewResult>('preview_genotyping_batch', {
        input: localInput,
      }),
    )
  }
  async commitGenotypingBatch(input: CommitGenotypingBatchInput) {
    const { projectId: _projectId, ...localInput } = input
    return mapGenotypingBatchReceipt(
      await this.call<RawGenotypingBatchReceipt>('commit_genotyping_batch', {
        input: localInput,
      }),
    )
  }
  cancelGenotypingBatch(input: CancelGenotypingBatchInput) {
    const { projectId: _projectId, ...localInput } = input
    return this.call<RawGenotypingBatch>('cancel_genotyping_batch', { input: localInput })
      .then(mapGenotypingBatch)
  }
  async downloadGenotypingBatchTemplate(): Promise<Blob> {
    const result = await this.call<{ fileName: string; mediaType: string; bytes: number[] }>(
      'get_genotyping_batch_template',
    )
    const bytes = Uint8Array.from(result.bytes)
    return new Blob([bytes.buffer], { type: result.mediaType })
  }
  listBreedingLines() {
    return this.call<RawBreedingLine[]>('list_breeding_lines')
      .then((items) => items.map(mapBreedingLine))
  }
  createBreedingLine(input: CreateBreedingLineInput) {
    return this.call<RawBreedingLine>('create_breeding_line', { input }).then(mapBreedingLine)
  }
  listColonies(breedingLineId?: string) {
    return this.call<RawColony[]>('list_colonies_v2', { breedingLineId })
      .then((items) => items.map(mapColony))
  }
  createColony(input: CreateColonyInput) {
    return this.call<RawColony>('create_colony_v2', { input }).then(mapColony)
  }
  listBreedingPairs(colonyId?: string) {
    return this.call<RawBreedingPair[]>('list_breeding_pairs', { colonyId })
      .then((items) => items.map(mapBreedingPair))
  }
  createBreedingPair(input: CreateBreedingPairInput) {
    const { projectId: _projectId, ...localInput } = input
    return this.call<RawBreedingPair>('create_breeding_pair', { input: localInput })
      .then(mapBreedingPair)
  }
  retireBreedingPair(input: RetireBreedingPairInput) {
    return this.call<RawBreedingPair>('retire_breeding_pair', { input }).then(mapBreedingPair)
  }
  listMatingEvents(breedingPairId: string) {
    return this.call<RawMatingEvent[]>('list_mating_events', { breedingPairId })
      .then((items) => items.map(mapMatingEvent))
  }
  createMatingEvent(input: CreateMatingEventInput) {
    const { projectId: _projectId, ...localInput } = input
    return this.call<RawMatingEvent>('create_mating_event', { input: localInput })
      .then(mapMatingEvent)
  }
  listLitters(breedingPairId: string) {
    return this.call<RawLitter[]>('list_litters', { breedingPairId })
      .then((items) => items.map(mapLitter))
  }
  async createLitter(input: CreateLitterInput): Promise<CreatedLitter> {
    const created = await this.call<RawCreatedLitter>('create_litter', { input })
    return { litter: mapLitter(created.litter), drafts: created.drafts.map(mapAnimalDraft) }
  }
  listAnimalDrafts(litterId: string) {
    return this.call<RawAnimalDraft[]>('list_animal_drafts', { litterId })
      .then((items) => items.map(mapAnimalDraft))
  }
  async registerAnimalDraft(input: RegisterAnimalDraftInput): Promise<RegisteredAnimalDraft> {
    const registered = await this.call<RawRegisteredAnimalDraft>('register_animal_draft', { input })
    return { draft: mapAnimalDraft(registered.draft), animal: mapAnimal(registered.animal) }
  }
  predictBreeding(input: BreedingPredictionInput) {
    return this.call<RawLocusPrediction[]>('predict_breeding', { input })
      .then((items) => items.map(mapLocusPrediction))
  }
  moveAnimals(animalIds: string[], targetCageId: string) {
    return this.call<void>('move_animals', { input: { animalIds, targetCageId } })
  }
  createProject(input: CreateProjectInput) {
    return this.call<ProjectSummary>('create_project', { input })
  }
  listProjects() { return this.call<ProjectSummary[]>('list_projects') }
  listPublishedTemplates() {
    return this.call<ExperimentTemplateSummary[]>('list_published_templates')
  }
  createPublishedTemplate(input: CreatePublishedTemplateInput) {
    return this.call<ExperimentTemplateSummary>('create_published_template', { input })
  }
  createExperiment(input: CreateExperimentInput) {
    return this.call<Experiment>('create_experiment', { input })
  }
  completeExperiment(id: string, expectedRevision: number) {
    return this.call<Experiment>('complete_experiment', { input: { id, expectedRevision } })
  }
  cancelExperiment(id: string, expectedRevision: number) {
    return this.call<Experiment>('cancel_experiment', { input: { id, expectedRevision } })
  }
  listExperiments() { return this.call<Experiment[]>('list_experiments') }
  listCohorts(experimentId: string) {
    return this.call<Cohort[]>('list_cohorts', { experimentId })
  }
  createCohort(input: CreateCohortInput) {
    return this.call<Cohort>('create_cohort', { input })
  }
  listParticipations(projectId: string, experimentId: string) {
    return this.call<Participation[]>('list_participations', { projectId, experimentId })
  }
  enrollAnimal(input: EnrollAnimalInput) {
    return this.call<Participation>('enroll_animal', { input })
  }
  completeParticipation(id: string, expectedRevision: number) {
    return this.call<Participation>('complete_participation', {
      input: { id, expectedRevision },
    })
  }
  withdrawParticipation(id: string, expectedRevision: number) {
    return this.call<Participation>('withdraw_participation', {
      input: { id, expectedRevision },
    })
  }
  listProcedures(experimentId: string) {
    return this.call<Procedure[]>('list_procedures', { experimentId })
  }
  createProcedure(input: CreateProcedureInput) {
    return this.call<Procedure>('create_procedure', { input })
  }
  listExperimentEvents(experimentId: string) {
    return this.call<RawExperimentEvent[]>('list_experiment_events', { experimentId })
      .then((items) => items.map(mapExperimentEvent))
  }
  createExperimentEvent(input: CreateExperimentEventInput) {
    return this.call<RawExperimentEvent>('create_experiment_event', { input })
      .then(mapExperimentEvent)
  }
  listObservationDefinitions(experimentId: string) {
    return this.call<RawObservationDefinition[]>('list_observation_definitions', { experimentId })
      .then((items) => items.map(mapObservationDefinition))
  }
  createObservationDefinition(input: CreateObservationDefinitionInput) {
    return this.call<RawObservationDefinition>('create_observation_definition', { input })
      .then(mapObservationDefinition)
  }
  currentObservations(experimentId: string) {
    return loadCurrentValues(experimentId, async (offset, limit) => {
      const rows = await this.call<RawRecordedObservation[]>('current_observations', { experimentId, offset, limit })
      return rows.map(mapRecordedObservation)
    })
  }
  listObservations(filter: ObservationFilter) {
    return this.call<RawObservation[]>('list_observations', { ...filter })
      .then((items) => items.map(mapObservation))
  }
  async recordObservation(input: RecordObservationInput): Promise<RecordedObservation> {
    return mapRecordedObservation(
      await this.call<RawRecordedObservation>('record_observation', { input }),
    )
  }
  listObservationValues(observationId: string) {
    return this.call<RawObservationValueRecord[]>('list_observation_values', { observationId })
      .then((items) => items.map(mapObservationValueRecord))
  }
  async reviseObservation(input: ReviseObservationInput): Promise<RecordedObservation> {
    return mapRecordedObservation(
      await this.call<RawRecordedObservation>('revise_observation', { input }),
    )
  }
  listDataJobs() { return this.call<DataJob[]>('list_data_jobs') }
  listAttachments(scope: AttachmentScope) {
    return this.call<AttachmentMetadata[]>('list_attachments', { input: scope })
  }
  async uploadAttachment(input: UploadAttachmentInput): Promise<AttachmentMetadata> {
    const bytes = Array.from(new Uint8Array(await input.content.arrayBuffer()))
    return this.call<AttachmentMetadata>('upload_attachment', {
      input: {
        entityType: input.entityType,
        entityId: input.entityId,
        projectId: input.projectId,
        fileName: input.fileName,
        mediaType: input.mediaType ?? (input.content.type || undefined),
        bytes,
      },
    })
  }
  async downloadAttachment(id: string): Promise<Blob> {
    const result = await this.call<{
      metadata: AttachmentMetadata
      bytes: number[]
    }>('download_attachment', { id })
    const bytes = Uint8Array.from(result.bytes)
    return new Blob([bytes.buffer], {
      type: result.metadata.mediaType ?? 'application/octet-stream',
    })
  }
  deleteAttachment(input: DeleteAttachmentInput): Promise<AttachmentMetadata> {
    return this.call<AttachmentMetadata>('delete_attachment', { input })
  }
  getWorkspaceSettings() { return this.call<WorkspaceSettings>('get_workspace_settings') }
  saveWorkspaceSettings(input: WorkspaceSettings) {
    return this.call<WorkspaceSettings>('save_workspace_settings', { input })
  }
  getAiSettings() { return this.call<AiSettings>('get_ai_settings') }
  saveAiSettings(input: SaveAiSettingsInput) {
    return this.call<AiSettings>('save_ai_settings', { input })
  }
  clearAiApiKey() { return this.call<AiSettings>('clear_ai_api_key') }
  listAiModelProfiles(includeArchived = false) {
    return this.call<AiModelProfileView[]>(
      'list_ai_model_profiles',
      includeArchived ? { includeArchived: true } : undefined,
    )
  }
  getAiModelProfile(id: string) {
    return this.call<AiModelProfileView>('get_ai_model_profile', { id })
  }
  createAiModelProfile(input: SaveAiModelProfileInput) {
    return this.call<AiModelProfileView>('create_ai_model_profile', { input })
  }
  updateAiModelProfile(id: string, input: SaveAiModelProfileInput) {
    return this.call<AiModelProfileView>('update_ai_model_profile', { id, input })
  }
  validateAiModelProfile(input: ValidateAiModelProfileInput) {
    return this.call<AiModelValidationResult>('validate_ai_model_profile', { input })
  }
  clearAiModelProfileKey(id: string) {
    return this.call<AiModelProfileView>('clear_ai_model_profile_key', { id })
  }
  archiveAiModelProfile(id: string, expectedRevision: number) {
    return this.call<AiModelProfileView>('archive_ai_model_profile', {
      id,
      expectedRevision,
    })
  }
  getAiModelDefaults() {
    return this.call<AiModelDefaultsView>('get_ai_model_defaults')
  }
  saveAiModelDefaults(input: SaveAiModelDefaultsInput) {
    return this.call<AiModelDefaultsView>('save_ai_model_defaults', { input })
  }
  async listAiProviderPresets() { return structuredClone(builtinAiProviderPresets) }
  listPrivateImages(conversationId?: string, projectId?: string) {
    return this.call<PrivateImageRecord[]>('list_private_ai_images', {
      conversationId,
      projectId,
    })
  }
  async uploadPrivateImage(file: File, conversationId?: string) {
    const bytes = Array.from(new Uint8Array(await file.arrayBuffer()))
    return this.call<PrivateImageRecord>('upload_private_ai_image', {
      input: {
        fileName: file.name,
        mediaType: file.type || undefined,
        conversationId,
        bytes,
      },
    })
  }
  async readPrivateImage(id: string): Promise<Blob> {
    const result = await this.call<{ mediaType?: string; bytes: number[] }>(
      'read_private_ai_image',
      { id },
    )
    const bytes = Uint8Array.from(result.bytes)
    return new Blob([bytes.buffer], {
      type: result.mediaType ?? 'application/octet-stream',
    })
  }
  archivePrivateImage(id: string, projectId: string, expectedRevision: number) {
    return this.call<PrivateImageRecord>('archive_private_ai_image', {
      id,
      input: { projectId, expectedRevision },
    })
  }
  async listAiExtractions(projectId?: string) {
    const response = await this.call<unknown[]>('list_ai_extractions', { projectId })
    return response.map(mapAiExtraction)
  }
  async createAiExtraction(input: CreateAiExtractionInput) {
    return mapAiExtraction(await this.call<unknown>('create_ai_extraction', { input }))
  }
  async approveAiExtraction(id: string, input: ApproveAiExtractionInput) {
    return mapAppliedAiExtraction(
      await this.call<unknown>('approve_ai_extraction', { id, input }),
    )
  }
  async rejectAiExtraction(id: string, input: RejectAiExtractionInput) {
    return mapAiExtraction(await this.call<unknown>('reject_ai_extraction', { id, input }))
  }
  async startAiConversation(input: StartAiConversationInput) {
    if (input.requestedMode === 'full') {
      await this.call<void>('declare_ai_full_startup')
    }
    const localInput = {
      ...(input.projectId ? { projectId: input.projectId } : {}),
      title: input.title,
      ...(input.modelProfileId ? { modelProfileId: input.modelProfileId } : {}),
      requestedMode: input.requestedMode,
    }
    const response = await this.call<{
      conversation: RawAiConversationSummary
      autonomy: AiAutonomyView
    }>('start_ai_conversation', { input: localInput })
    return {
      conversation: mapAiConversationSummary(response.conversation),
      autonomy: response.autonomy,
    }
  }
  async aiTurn(input: AiTurnInput) {
    return mapAiTurn(await this.call<RawAiTurnResponse>('ai_turn', { input }))
  }
  listAiConversations(projectId?: string, limit = 50) {
    return this.call<RawAiConversationSummary[]>('list_ai_conversations', { projectId, limit })
      .then((items) => items.map(mapAiConversationSummary))
  }
  queryAiConversations(input: AiConversationListInput = {}) {
    return this.call<RawAiConversationSummary[]>('list_ai_conversations', {
      projectId: input.projectId,
      titleQuery: input.titleQuery,
      archive: input.archive ?? 'active',
      ...(input.offset ? { offset: input.offset } : {}),
      limit: input.limit ?? 100,
    }).then((items) => items.map(mapAiConversationSummary))
  }
  async getAiConversation(conversationId: string, limit = 200, beforeSequence?: number) {
    const detail = await this.call<RawAiConversationDetail>('get_ai_conversation', {
      conversationId,
      limit,
      ...(beforeSequence != null ? { beforeSequence } : {}),
    })
    return mapAiConversationDetail(detail)
  }
  updateAiConversation(conversationId: string, input: AiConversationUpdateInput) {
    return this.call<RawAiConversationSummary>('update_ai_conversation', {
      conversationId,
      input,
    }).then(mapAiConversationSummary)
  }
  async uploadAiSource(input: AiSourceUploadInput): Promise<AiSource> {
    const bytes = Array.from(new Uint8Array(await input.file.arrayBuffer()))
    const source = await this.call<RawAiSource>('upload_ai_source', {
      input: {
        fileName: input.file.name,
        mediaType: input.file.type || 'application/octet-stream',
        conversationId: input.conversationId,
        projectId: input.projectId,
        bytes,
      },
    })
    return mapAiSource(source)
  }
  async listAiSources(input: AiSourceListInput): Promise<AiSource[]> {
    const sources = await this.call<RawAiSource[]>('list_ai_sources', {
      input: {
        conversationId: input.conversationId,
        projectId: input.projectId,
        status: input.status,
      },
    })
    return sources.map(mapAiSource)
  }
  async archiveAiSource(sourceId: string, input: AiSourceArchiveInput): Promise<AiSource> {
    const source = await this.call<RawAiSource>('archive_ai_source', {
      sourceId,
      input: {
        projectId: input.projectId,
        expectedRevision: input.expectedRevision,
      },
    })
    return mapAiSource(source)
  }
  async deleteAiSource(sourceId: string): Promise<void> {
    await this.call<unknown>('delete_ai_source', { sourceId })
  }
  getAiAutonomy(conversationId: string) {
    return this.call<AiAutonomyView>('get_ai_autonomy', { conversationId })
  }
  async setAiAutonomy(conversationId: string, input: AiAutonomyUpdateInput) {
    if (input.mode === 'full') {
      await this.call<void>('declare_ai_full_startup')
    }
    return this.call<AiAutonomyView>('set_ai_autonomy', {
      conversationId,
      input: {
        mode: input.mode,
        expectedRevision: input.expectedRevision,
      },
    })
  }
  listAiDrafts(projectId?: string, status?: AiDraftStatus) {
    return this.call<AiWriteDraft[]>('list_ai_drafts', { projectId, status })
  }
  getAiDraft(draftId: string) {
    return this.call<AiWriteDraft>('get_ai_draft', { draftId })
  }
  decideAiDraft(draftId: string, input: AiDraftDecisionInput) {
    const localInput: AiDraftDecisionInput = {
      expectedRevision: input.expectedRevision,
      decision: input.decision,
      ...(input.statement === undefined ? {} : { statement: input.statement }),
    }
    return this.call<AiDraftDecisionResponse>('decide_ai_draft', { draftId, input: localInput })
  }
}

interface ApiCollection<T> { data: T[]; count: number; request_id: string }
interface ApiItem<T> { data: T; request_id: string }

interface RawCage {
  id: string
  section: string
  display_id: string
  location?: string | null
  capacity: number
}

interface RawProjectAnimalAssignment {
  id: string
  project_id: string
  animal_id: string
  assigned_by?: string | null
  reason?: string | null
  meta: {
    created_at: string
    revision: number
  }
}

interface RawAnimal {
  id: string
  display_id: string
  legacy_id?: string | null
  strain?: string | null
  sex: 'male' | 'female' | 'unknown'
  birth_date?: string | null
  current_cage_id?: string | null
  current_status: 'planned' | 'alive' | 'in_experiment' | 'sampled' | 'deceased' | 'euthanized' | 'lost' | 'archived'
}

interface RawAnimalOverview {
  animal: RawAnimal
  genotype: string
  projects: RawProject[]
  latest_weight?: { value: number; unit?: string | null; status?: 'draft' | 'signed'; measured_at: string } | null
}

interface RawDetailExperiment {
  project: RawProject
  experiment: {
    id: string
    name: string
    status: 'draft' | 'active' | 'completed' | 'cancelled' | 'archived'
    starts_at?: string | null
    ends_at?: string | null
    revision: number
  }
  participation: {
    id: string
    status: 'enrolled' | 'completed' | 'withdrawn'
    enrolled_at: string
    exited_at?: string | null
    revision: number
  }
  cohort?: { id: string; name: string } | null
}

interface RawDetailMeasurement {
  id: string
  project_id: string
  experiment_id?: string | null
  key: string
  label: string
  value: AnimalDetail['measurements'][number]['value']
  unit?: string | null
  measured_at: string
  status: 'draft' | 'signed'
  revision: number
}

interface RawDetailSample {
  id: string
  project_id: string
  experiment_id?: string | null
  sample_type: string
  quantity?: number | null
  unit?: string | null
  location?: string | null
  collected_at: string
  revision: number
}

interface RawDetailPedigree {
  id: string
  direction: 'parent' | 'offspring'
  parent_type: 'father' | 'mother' | 'unknown'
  related_animal: {
    id: string
    display_id: string
    sex: Animal['sex']
    strain?: string | null
    current_status: RawAnimal['current_status']
  }
  revision: number
}

interface RawDetailAttachment extends Omit<RawAttachment, 'meta'> {
  created_at: string
  revision: number
}

interface RawAuditSummary {
  id: string
  action: AnimalDetail['audits'][number]['action']
  actor: string
  source: AnimalDetail['audits'][number]['source']
  reason?: string | null
  occurred_at: string
  revision?: number | null
}

interface RawProvenanceSummary {
  id: string
  source: AnimalDetail['provenance'][number]['source']
  actor?: string | null
  recorded_at: string
  request_id?: string | null
}

interface RawAnimalDetail {
  overview?: RawAnimalOverview
  events: RawAnimalEvent[]
  experiments: RawDetailExperiment[]
  measurements: RawDetailMeasurement[]
  pedigree: RawDetailPedigree[]
  samples: RawDetailSample[]
  attachments: RawDetailAttachment[]
  audit_visible: boolean
  audits: RawAuditSummary[]
  provenance: RawProvenanceSummary[]
}

interface RawAnimalEvent {
  id: string
  kind: { type: string; [key: string]: unknown }
  occurred_at: string
  recorded_by?: string | null
  notes?: string | null
}

interface RawGeneLocus {
  id: string
  symbol: string
  description?: string | null
  meta: RawRecordMeta
}

interface RawAllele {
  id: string
  locus_id: string
  symbol: string
  description?: string | null
  is_wild_type: boolean
  meta: RawRecordMeta
}

interface RawGenotype {
  id: string
  animal_id: string
  locus_id: string
  allele_1_id?: string | null
  allele_2_id?: string | null
  assessed_at?: string | null
  meta: { revision: number }
}

interface RawRecordMeta {
  created_at: string
  updated_at: string
  deleted_at?: string | null
  revision: number
}

interface RawGenotypeComponent {
  id: string
  genotype_definition_id: string
  locus_id: string
  allele_1_id: string
  allele_2_id?: string | null
  mode: GenotypeComponentMode
  display_order: number
  meta: RawRecordMeta
}

interface RawGenotypeDefinition {
  id: string
  lab_id: string
  name: string
  description?: string | null
  components: RawGenotypeComponent[]
  meta: RawRecordMeta
}

interface RawGenotypingRecord {
  id: string
  lab_id: string
  project_id?: string | null
  animal_id: string
  genotype_definition_id: string
  state: GenotypingState
  assessed_at?: string | null
  method?: string | null
  notes?: string | null
  supersedes_record_id?: string | null
  voided_at?: string | null
  void_reason?: string | null
  meta: RawRecordMeta
}

interface RawGenotypingBatch {
  id: string
  lab_id: string
  project_id?: string | null
  batch_number: string
  genotype_definition_id: string
  assessed_at: string
  method?: string | null
  notes?: string | null
  status: GenotypingBatchStatus
  created_by?: string | null
  source_attachment_id?: string | null
  preview_hash?: string | null
  preview_row_count?: number | null
  committed_at?: string | null
  cancelled_at?: string | null
  cancel_reason?: string | null
  meta: RawRecordMeta
}

interface RawGenotypingImportPreview {
  total_rows: number
  accepted_rows: Array<{
    source_row: number
    animal_id: string
    display_id: string
    state: GenotypingState
    notes?: string | null
  }>
  issues: Array<{
    row?: number | null
    field?: string | null
    severity: 'warning' | 'error'
    code: string
    message: string
  }>
  preview_hash: string
}

interface RawGenotypingBatchPreviewResult {
  batch: RawGenotypingBatch
  preview: RawGenotypingImportPreview
}

interface RawGenotypingBatchDetail {
  batch: RawGenotypingBatch
  records: RawGenotypingRecord[]
}

interface RawGenotypingBatchReceipt {
  batch: RawGenotypingBatch
  records: RawGenotypingRecord[]
}

interface RawGeneticsReferenceCounts {
  active_genotype_definitions: number
  genotype_definitions: number
  genotyping_records: number
  breeding_lines: number
}

interface RawCorrectGenotypingRecordResult {
  voided: RawGenotypingRecord
  replacement: RawGenotypingRecord
}

interface RawBreedingLine {
  id: string
  lab_id: string
  name: string
  description?: string | null
  genotype_definition_ids: string[]
  meta: RawRecordMeta
}

interface RawColony {
  id: string
  lab_id: string
  breeding_line_id: string
  name: string
  description?: string | null
  meta: RawRecordMeta
}

interface RawBreedingPairMember {
  id: string
  breeding_pair_id: string
  animal_id: string
  role: 'male' | 'female'
  joined_at: string
  left_at?: string | null
  meta: RawRecordMeta
}

interface RawBreedingPair {
  id: string
  lab_id: string
  colony_id: string
  name: string
  status: 'active' | 'retired'
  started_at: string
  ended_at?: string | null
  members: RawBreedingPairMember[]
  meta: RawRecordMeta
}

interface RawMatingEvent {
  id: string
  lab_id: string
  breeding_pair_id: string
  male_animal_id: string
  female_animal_id: string
  occurred_at: string
  notes?: string | null
  meta: RawRecordMeta
}

interface RawLitter {
  id: string
  lab_id: string
  mating_event_id: string
  born_on: string
  size_total: number
  size_alive: number
  notes?: string | null
  meta: RawRecordMeta
}

interface RawAnimalDraft {
  id: string
  lab_id: string
  litter_id: string
  temporary_label: string
  sex: Animal['sex']
  birth_date: string
  status: AnimalDraft['status']
  registered_animal_id?: string | null
  meta: RawRecordMeta
}

interface RawCreatedLitter {
  litter: RawLitter
  drafts: RawAnimalDraft[]
}

interface RawRegisteredAnimalDraft {
  draft: RawAnimalDraft
  animal: RawAnimal
}

interface RawMendelianOutcome {
  paternal_allele_id?: string | null
  maternal_allele_id?: string | null
  probability: number
}

interface RawLocusPrediction {
  locus_id: string
  outcomes: RawMendelianOutcome[]
}

interface RawExperimentEvent {
  id: string
  lab_id: string
  project_id: string
  experiment_id: string
  event_key: string
  label: string
  occurred_at: string
  details: Record<string, unknown>
  meta: RawRecordMeta
}

interface RawObservationDefinition {
  id: string
  lab_id: string
  project_id: string
  experiment_id: string
  key: string
  label: string
  value_type: ObservationValueType
  unit?: string | null
  categories: string[]
  policy: ObservationPolicy
  meta: RawRecordMeta
}

interface RawObservation {
  id: string
  lab_id: string
  project_id: string
  experiment_id: string
  experiment_event_id: string
  definition_id: string
  subject_type: ObservationSubjectType
  subject_id: string
  context: Record<string, unknown>
  current_value_version: number
  meta: RawRecordMeta
}

interface RawObservationValueRecord {
  id: string
  observation_id: string
  version: number
  value: ObservationValueData
  recorded_at: string
  recorded_by?: string | null
  notes?: string | null
  meta: RawRecordMeta
}

interface RawRecordedObservation {
  observation: RawObservation
  value: RawObservationValueRecord
}

interface RawProject { id: string; name: string }
interface RawTemplate {
  id: string
  name: string
  version: number
  status: 'draft' | 'published' | 'retired'
  meta: { revision: number }
}
interface RawCohort {
  id: string
  experiment_id: string
  name: string
  description?: string | null
}
interface RawParticipation {
  id: string
  experiment_id: string
  animal_id: string
  cohort_id?: string | null
  status: Participation['status']
  enrolled_at: string
  exited_at?: string | null
  genotype_snapshot?: Array<{
    genotyping_record_id: string
    genotype_definition_id: string
    state: GenotypingState
    assessed_at?: string | null
  }>
  meta: { revision: number }
}
interface RawProcedure {
  id: string
  experiment_id: string
  animal_id?: string | null
  name: string
  scheduled_at?: string | null
  performed_at?: string | null
  status: Procedure['status']
  details: Record<string, unknown>
}
interface RawExperiment {
  id: string
  project_id: string
  name: string
  status: 'draft' | 'active' | 'completed' | 'cancelled' | 'archived'
  starts_at?: string | null
  animal_count?: number
  completed_steps?: number
  total_steps?: number
  planned_steps?: number
  groups?: { name: string; count: number }[]
  meta: { revision: number }
}
interface RawJob {
  id: string
  project_id?: string | null
  kind: 'import' | 'export' | 'snapshot' | 'bulk_operation'
  status: 'queued' | 'parsing' | 'validating' | 'awaiting_confirmation' | 'writing' | 'completed' | 'failed' | 'cancelled'
  progress_current: number
  progress_total?: number | null
  result_available: boolean
  error_report_available: boolean
  cancellation_requested: boolean
  revision: number
  created_at: string
  updated_at: string
}

interface RawAttachment {
  id: string
  project_id?: string | null
  entity_type: AttachmentTarget
  entity_id: string
  file_name: string
  media_type?: string | null
  size_bytes: number
  sha256: string
  version: number
  content_href: string
  preview_supported: boolean
  preview_href?: string | null
  preview_reason?: string | null
  meta: { created_at: string; revision?: number }
}

interface RawAuthUser {
  id: string
  lab_id: string
  email?: string | null
  display_name: string
  lab_roles: AuthUser['labRoles']
  project_roles: Array<{ project_id: string; role: AuthUser['projectRoles'][number]['role'] }>
  ai_scopes?: AuthUser['aiScopes']
  authentication: AuthUser['authentication']
  must_change_password?: boolean
  is_environment_root?: boolean
}

interface RawLoginResponse {
  user: RawAuthUser
  csrf_token: string
  expires_at: string
}

interface RawCsrfResponse {
  csrf_token: string
  expires_at: string
}

interface RawRuntimeCapabilities {
  profile: RuntimeCapabilities['profile']
  credential_policy_revision: number
  password_min_chars: number
  password_max_bytes: number
  attachment_max_bytes: number
  import_max_bytes: number
  ai_source_max_bytes: number
  external_api_enabled: boolean
  mcp_enabled: boolean
  chunked_attachment_upload: boolean
  invitation_registration?: boolean
}

interface RawAiCitation {
  entity_type: string
  entity_id: string
  revision?: number | null
}

interface RawAiToolRun {
  tool_run_id: string
  provider_call_id: string
  tool: string
  arguments: unknown
  outcome: 'read' | 'write_draft'
  citations: RawAiCitation[]
  draft_id?: string | null
}

interface RawAiTurnResponse {
  conversationId: string
  content: string
  citations: RawAiCitation[]
  toolRuns: RawAiToolRun[]
  drafts: AiWriteDraft[]
  trace: {
    providerId: string
    model: string
    usage: {
      provider_calls: number
      tool_calls: number
      input_tokens: number
      output_tokens: number
      total_tokens: number
    }
    context?: {
      estimatedInputTokens: number
      retainedHistoryTurns?: number
      maxInputTokens?: number
      packedInputTokens?: number
      unpackedInputTokens?: number
      inputTokenCountIsEstimate: boolean
      contextTrimmed: boolean
      trimmedHistoryTurns: number
      trimReasons?: string[]
    }
    modelCalls?: Array<{
      purpose: 'final_answer' | 'vision_and_final' | 'vision_observation' | 'history_summary'
      modelProfileId: string
      modelProfileVersion: number
      providerId: string
      model: string
      usage: {
        provider_calls: number
        tool_calls: number
        input_tokens: number
        output_tokens: number
        total_tokens: number
      }
    }>
    imageEvidence?: Array<{
      imageId: string
      sanitizedSha256: string
    }>
  }
  incompleteReason?:
    | 'iteration_limit_exceeded'
    | 'tool_call_limit_exceeded'
    | 'total_timeout_exceeded'
    | 'provider_failure'
    | 'tool_execution_failure'
    | 'context_budget_exceeded'
    | null
  autonomy?: AiAutonomyView
}

interface RawAiConversationSourceRef {
  sourceId?: string
  source_id?: string
  sourceRevision?: number
  source_revision?: number
  fileName?: string
  file_name?: string
  mediaType?: string | null
  media_type?: string | null
  sizeBytes?: number
  size_bytes?: number
}

interface RawAiConversationMessage {
  id: string
  sequence: number
  role: 'user' | 'assistant'
  content: string
  sourceRefs?: RawAiConversationSourceRef[]
  source_refs?: RawAiConversationSourceRef[]
  response?: RawAiTurnResponse | null
  createdAt: string
}

interface RawAiConversationSummary {
  id: string
  projectId?: string | null
  project_id?: string | null
  title: string
  pinnedAt?: string | null
  pinned_at?: string | null
  archivedAt?: string | null
  archived_at?: string | null
  modelProfileId?: string | null
  model_profile_id?: string | null
  modelProfileVersion?: number | null
  model_profile_version?: number | null
  modelProfileName?: string | null
  model_profile_name?: string | null
  modelId?: string | null
  model_id?: string | null
  readOnly?: boolean
  read_only?: boolean
  readOnlyReason?: 'legacy_model_unknown' | 'model_archived' | 'model_unavailable' | null
  read_only_reason?: 'legacy_model_unknown' | 'model_archived' | 'model_unavailable' | null
  createdAt: string
  created_at?: string
  updatedAt: string
  updated_at?: string
  revision: number
}

interface RawAiConversationDetail {
  conversation: RawAiConversationSummary
  messages: RawAiConversationMessage[]
}

interface RawAiSource {
  id: string
  conversationId?: string | null
  conversation_id?: string | null
  projectId?: string | null
  project_id?: string | null
  fileName: string
  file_name?: string
  mediaType: string
  media_type?: string
  sizeBytes: number
  size_bytes?: number
  status: string
  revision: number
  createdAt: string
  created_at?: string
  expiresAt?: string
  expires_at?: string
}

export class HttpGatewayError extends GatewayError {
  constructor(readonly status: number, message: string, code?: string) {
    super(message, code)
    this.name = 'HttpGatewayError'
  }
}

export interface RemoteHttpGatewayOptions {
  baseUrl?: string
  fetch?: typeof globalThis.fetch
  onUnauthorized?: () => void
}

interface RemoteRequestOptions {
  recovered?: boolean
  csrf?: boolean
  accept?: string
  contentType?: string | null
}

export class RemoteHttpGateway implements MuriArcGateway {
  readonly mode = 'remote' as const
  readonly displayName = personalMode ? '本机个人空间' : '共享实验室'
  private readonly baseUrl: string
  private readonly fetchRequest: typeof globalThis.fetch
  private readonly onUnauthorized: () => void
  private csrfToken?: string
  private session?: AuthSession
  private restoringSession?: Promise<AuthSession>
  private runtimeCapabilities?: RuntimeCapabilities

  get currentSession(): AuthSession | undefined {
    return this.session
  }

  constructor(options: RemoteHttpGatewayOptions = {}) {
    this.baseUrl = (options.baseUrl ?? import.meta.env.VITE_MURIARC_API_BASE ?? '/api/v1').replace(/\/$/, '')
    this.fetchRequest = options.fetch ?? globalThis.fetch.bind(globalThis)
    this.onUnauthorized = options.onUnauthorized ?? redirectToRemoteLogin
  }

  async getRuntimeCapabilities(): Promise<RuntimeCapabilities> {
    if (this.runtimeCapabilities) return this.runtimeCapabilities
    const response = await this.request<ApiItem<RawRuntimeCapabilities>>(
      '/runtime/capabilities',
      {},
      { csrf: false },
    )
    const raw = response.data
    const capabilities: RuntimeCapabilities = {
      profile: raw.profile,
      credentialPolicyRevision: raw.credential_policy_revision,
      passwordMinChars: raw.password_min_chars,
      passwordMaxBytes: raw.password_max_bytes,
      attachmentMaxBytes: raw.attachment_max_bytes,
      importMaxBytes: raw.import_max_bytes,
      aiSourceMaxBytes: raw.ai_source_max_bytes,
      externalApiEnabled: raw.external_api_enabled,
      mcpEnabled: raw.mcp_enabled,
      chunkedAttachmentUpload: raw.chunked_attachment_upload,
      invitationRegistration: raw.invitation_registration === true,
    }
    if (!Number.isSafeInteger(capabilities.passwordMinChars)
      || capabilities.passwordMinChars < 8
      || !Number.isSafeInteger(capabilities.attachmentMaxBytes)
      || capabilities.attachmentMaxBytes <= 0) {
      throw new HttpGatewayError(503, 'Server 返回了无效的运行时能力声明', 'invalid_runtime_capabilities')
    }
    this.runtimeCapabilities = capabilities
    currentRuntimeCapabilities.value = capabilities
    return capabilities
  }

  private async send(
    path: string,
    init: RequestInit = {},
    options: RemoteRequestOptions = {},
  ): Promise<Response> {
    const headers = new Headers(init.headers)
    headers.set('Accept', options.accept ?? 'application/json')
    if (init.body && options.contentType !== null) {
      headers.set('Content-Type', options.contentType ?? 'application/json')
    }
    const method = (init.method ?? 'GET').toUpperCase()
    const requiresCsrf = options.csrf ?? !['GET', 'HEAD', 'OPTIONS'].includes(method)
    if (requiresCsrf) {
      if (personalMode && this.session?.expiresAt && Date.parse(this.session.expiresAt) <= Date.now() + 1000) {
        await this.renewPersonalSession()
      }
      if (personalMode) headers.set('X-MuriArc-Window', personalWindowId)
      if (!this.csrfToken) {
        throw new HttpGatewayError(
          403,
          '当前会话缺少 CSRF 凭据，请刷新会话后重试',
          'csrf_unavailable',
        )
      }
      headers.set('X-CSRF-Token', this.csrfToken)
    }

    let response: Response
    try {
      response = await this.fetchRequest(`${this.baseUrl}${path}`, {
        ...init,
        credentials: 'include',
        headers,
      })
    } catch (error) {
      throw new Error(`无法连接 MuriArc Server：${gatewayError(error).message}`)
    }

    if (!response.ok) {
      const payload = await response.json().catch(() => undefined) as { error?: { code?: string; message?: string } } | undefined
      if (personalMode && !options.recovered && path !== '/auth/personal'
        && (response.status === 401 || payload?.error?.code === 'csrf_failed')) {
        // Restore the local session without jumping away from an in-progress form.
        // A rejected write is never automatically resubmitted.
        await this.renewPersonalSession()
        if (method === 'GET') return this.send(path, init, { ...options, recovered: true })
      } else if (response.status === 401 && !personalMode) {
        this.clearSession()
        this.onUnauthorized()
      } else if (payload?.error?.code === 'password_change_required') {
        if (this.session) {
          this.session = {
            ...this.session,
            user: { ...this.session.user, mustChangePassword: true },
          }
          currentAuthSession.value = this.session
        }
        redirectToPasswordChange()
      }
      throw new HttpGatewayError(response.status, payload?.error?.message ?? `Server 请求失败（${response.status}）`, payload?.error?.code)
    }
    return response
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
    options: RemoteRequestOptions = {},
  ): Promise<T> {
    const response = await this.send(path, init, options)
    return await response.json().catch(() => undefined) as T
  }

  private clearSession() {
    this.session = undefined
    clearProjectContext()
    this.csrfToken = undefined
    this.restoringSession = undefined
  }

  private updateSessionUser(raw: RawAuthUser): AuthSession {
    if (!this.session) {
      throw new HttpGatewayError(401, '当前登录会话已失效', 'session_unavailable')
    }
    this.session = { ...this.session, user: mapAuthUser(raw) }
    currentAuthSession.value = this.session
    return this.session
  }

  async restoreSession(): Promise<AuthSession> {
    if (this.session && (!personalMode || Date.parse(this.session.expiresAt ?? '') > Date.now())) return this.session
    if (this.restoringSession) return this.restoringSession
    if (personalMode) return this.renewPersonalSession()
    this.restoringSession = this.request<ApiItem<RawAuthUser>>('/auth/session')
      .then(async (response) => {
        const csrf = await this.request<ApiItem<RawCsrfResponse>>('/auth/csrf')
        this.csrfToken = csrf.data.csrf_token
        this.session = {
          user: mapAuthUser(response.data),
          csrfAvailable: true,
          expiresAt: csrf.data.expires_at,
        }
        currentAuthSession.value = this.session
        return this.session
      })
      .finally(() => {
        this.restoringSession = undefined
      })
    return this.restoringSession
  }

  async renewPersonalSession(): Promise<AuthSession> {
    if (!personalMode) throw new Error('个人空间仅在本机个人版中可用')
    if (this.restoringSession) return this.restoringSession
    const open = async () => {
      const response = await this.request<ApiItem<RawLoginResponse>>(
        '/auth/personal',
        { method: 'POST', headers: { 'X-MuriArc-Personal': 'open' } },
        { csrf: false },
      )
      return this.acceptSession(response.data)
    }
    // Tabs in one browser share a cookie. Serialize the very first session creation.
    this.restoringSession = (navigator.locks
      ? navigator.locks.request('muriarc-personal-session', open) : open())
      .finally(() => { this.restoringSession = undefined })
    return this.restoringSession
  }

  async registerInvited(input: InvitedRegistrationInput): Promise<void> {
    await this.send('/auth/register', { method: 'POST', body: JSON.stringify(input) }, { csrf: false })
  }

  async listInvitations(): Promise<ProjectInvitation[]> {
    return (await this.request<ApiCollection<ProjectInvitation>>('/admin/invitations')).data
  }

  async issueInvitation(input: IssueInvitationInput): Promise<{ invitation: ProjectInvitation; code: string }> {
    const result = await this.request<ApiItem<{ invitation: ProjectInvitation; code: string }>>(
      '/admin/invitations', { method: 'POST', body: JSON.stringify(input) },
    )
    return result.data
  }

  async revokeInvitation(id: string, input: { expectedRevision: number; currentPassword: string }): Promise<void> {
    await this.send(`/admin/invitations/${encodeURIComponent(id)}/revoke`, {
      method: 'POST', body: JSON.stringify(input),
    })
  }

  async login(input: LoginInput): Promise<AuthSession> {
    this.clearSession()
    const response = await this.request<ApiItem<RawLoginResponse>>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: input.email, password: input.password }),
    }, { csrf: false })
    return this.acceptSession(response.data)
  }

  private acceptSession(data: RawLoginResponse): AuthSession {
    this.csrfToken = data.csrf_token
    this.session = {
      user: mapAuthUser(data.user),
      csrfAvailable: true,
      expiresAt: data.expires_at,
    }
    currentAuthSession.value = this.session
    return this.session
  }

  async logout(): Promise<void> {
    await this.request<void>('/auth/logout', { method: 'POST' })
    this.clearSession()
  }

  async changePassword(input: ChangePasswordInput): Promise<AuthSession> {
    const response = await this.request<ApiItem<RawAuthUser>>('/auth/password/change', {
      method: 'POST',
      body: JSON.stringify(input),
    })
    return this.updateSessionUser(response.data)
  }

  async updateProfile(input: UpdateProfileInput): Promise<AuthSession> {
    const response = await this.request<ApiItem<RawAuthUser>>('/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(input),
    })
    return this.updateSessionUser(response.data)
  }

  async listManagedUsers(projectId?: string): Promise<ManagedUser[]> {
    const suffix = projectId ? `?project_id=${encodeURIComponent(projectId)}` : ''
    const response = await this.request<ApiCollection<ManagedUser>>(`/admin/users${suffix}`)
    return response.data
  }

  async getTechnicalLogPolicy(): Promise<TechnicalLogPolicy> {
    return (await this.request<ApiItem<TechnicalLogPolicy>>('/admin/technical-logs/policy')).data
  }

  async saveTechnicalLogPolicy(
    input: { maxRows: number; minRetentionDays: number; expectedRevision: number },
  ): Promise<TechnicalLogPolicy> {
    return (await this.request<ApiItem<TechnicalLogPolicy>>('/admin/technical-logs/policy', {
      method: 'PUT', body: JSON.stringify(input),
    })).data
  }

  async previewTechnicalLogCleanup(): Promise<TechnicalLogCleanupPreview> {
    return (await this.request<ApiItem<TechnicalLogCleanupPreview>>(
      '/admin/technical-logs/cleanup/preview',
    )).data
  }

  async cleanupTechnicalLogs(
    input: { expectedPolicyRevision: number; expectedEligibleRows: number },
  ): Promise<TechnicalLogCleanupPreview> {
    return (await this.request<ApiItem<TechnicalLogCleanupPreview>>(
      '/admin/technical-logs/cleanup',
      { method: 'POST', body: JSON.stringify(input) },
    )).data
  }

  async createManagedUser(input: CreateManagedUserInput): Promise<ManagedUser> {
    const response = await this.request<ApiItem<ManagedUser>>('/admin/users', {
      method: 'POST',
      body: JSON.stringify(input),
    })
    return response.data
  }

  async updateManagedUserProfile(
    userId: string,
    input: UpdateManagedUserProfileInput,
  ): Promise<ManagedUser> {
    const response = await this.request<ApiItem<ManagedUser>>(
      `/admin/users/${encodeURIComponent(userId)}/profile`,
      { method: 'PATCH', body: JSON.stringify(input) },
    )
    return response.data
  }

  async resetManagedUserPassword(
    userId: string,
    input: ResetManagedUserPasswordInput,
  ): Promise<ManagedUser> {
    const response = await this.request<ApiItem<ManagedUser>>(
      `/admin/users/${encodeURIComponent(userId)}/password-reset`,
      { method: 'POST', body: JSON.stringify(input) },
    )
    return response.data
  }

  async setManagedUserStatus(
    userId: string,
    input: SetManagedUserStatusInput,
  ): Promise<ManagedUser> {
    const response = await this.request<ApiItem<ManagedUser>>(
      `/admin/users/${encodeURIComponent(userId)}/status`,
      { method: 'PATCH', body: JSON.stringify(input) },
    )
    return response.data
  }

  async grantLabRole(userId: string, input: GrantLabRoleInput): Promise<ManagedUser> {
    const response = await this.request<ApiItem<ManagedUser>>(
      `/admin/users/${encodeURIComponent(userId)}/lab-membership`,
      { method: 'POST', body: JSON.stringify(input) },
    )
    return response.data
  }

  async grantProjectRole(userId: string, input: GrantProjectRoleInput): Promise<ManagedUser> {
    const response = await this.request<ApiItem<ManagedUser>>(
      `/admin/users/${encodeURIComponent(userId)}/project-memberships`,
      { method: 'POST', body: JSON.stringify(input) },
    )
    return response.data
  }

  async updateLabRole(
    membershipId: string,
    input: UpdateLabRoleInput,
  ): Promise<ManagedUser> {
    const response = await this.request<ApiItem<ManagedUser>>(
      `/admin/memberships/${encodeURIComponent(membershipId)}/lab-role`,
      { method: 'PATCH', body: JSON.stringify(input) },
    )
    return response.data
  }

  async updateProjectRole(
    membershipId: string,
    input: UpdateProjectRoleInput,
  ): Promise<ManagedUser> {
    const response = await this.request<ApiItem<ManagedUser>>(
      `/admin/memberships/${encodeURIComponent(membershipId)}/project-role`,
      { method: 'PATCH', body: JSON.stringify(input) },
    )
    return response.data
  }

  async revokeMembership(
    membershipId: string,
    input: RevokeMembershipInput,
  ): Promise<ManagedUser> {
    const response = await this.request<ApiItem<ManagedUser>>(
      `/admin/memberships/${encodeURIComponent(membershipId)}`,
      { method: 'DELETE', body: JSON.stringify(input) },
    )
    return response.data
  }

  async cageAvailability(): Promise<CageAvailability[]> {
    return (await this.request<ApiCollection<CageAvailability>>('/cages/availability')).data
  }

  async listCages(context?: AnimalAccessContext): Promise<Cage[]> {
    const projectId = activeProjectId(context?.projectId)
    const query = projectId
      ? `?project_id=${encodeURIComponent(projectId)}`
      : ''
    const [cages, animals] = await Promise.all([
      this.request<ApiCollection<RawCage>>(`/cages${query}`),
      this.request<ApiCollection<RawAnimal>>(`/animals${query}`),
    ])
    return mapCages(cages.data, animals.data)
  }

  async listProjectAnimalAssignments(projectId: string): Promise<ProjectAnimalAssignment[]> {
    const response = await this.request<ApiCollection<RawProjectAnimalAssignment>>(
      `/projects/${encodeURIComponent(projectId)}/animal-assignments`,
    )
    return response.data.map(mapProjectAnimalAssignment)
  }

  async assignAnimalsToProject(
    projectId: string,
    animalIds: string[],
    reason?: string,
  ): Promise<ProjectAnimalAssignment[]> {
    const response = await this.request<ApiItem<RawProjectAnimalAssignment[]>>(
      `/projects/${encodeURIComponent(projectId)}/animal-assignments`,
      {
        method: 'POST',
        body: JSON.stringify({ animal_ids: animalIds, reason: reason || null }),
      },
    )
    return response.data.map(mapProjectAnimalAssignment)
  }

  async removeAnimalsFromProject(
    projectId: string,
    assignments: Array<{ assignmentId: string; expectedRevision: number }>,
  ): Promise<ProjectAnimalAssignment[]> {
    const response = await this.request<ApiItem<RawProjectAnimalAssignment[]>>(
      `/projects/${encodeURIComponent(projectId)}/animal-assignments`,
      {
        method: 'DELETE',
        body: JSON.stringify({
          assignments: assignments.map((assignment) => ({
            assignment_id: assignment.assignmentId,
            expected_revision: assignment.expectedRevision,
          })),
        }),
      },
    )
    return response.data.map(mapProjectAnimalAssignment)
  }

  async createCage(input: CreateCageInput): Promise<Cage> {
    const response = await this.request<ApiItem<RawCage>>('/cages', {
      method: 'POST',
      body: JSON.stringify({
        section: input.room,
        display_id: input.code,
        location: input.rack,
        capacity: input.capacity,
      }),
    })
    return mapCages([response.data], [])[0]
  }

  async createAnimal(input: CreateAnimalInput): Promise<Animal> {
    const response = await this.request<ApiItem<RawAnimal>>('/animals', {
      method: 'POST',
      body: JSON.stringify({
        display_id: input.displayId,
        sex: input.sex,
        project_id: input.identifierScope === 'project'
          ? activeProjectId(input.projectId)
          : null,
        strain: input.strain || null,
        birth_date: input.birthDate || null,
        legacy_id: null,
        initial_cage_id: input.cageId || undefined,
        assignment_project_id: input.assignmentProjectId || undefined,
        initial_genotyping_records: (input.initialGenotypingRecords ?? []).map((record) => ({
          genotype_definition_id: record.genotypeDefinitionId,
          state: record.state,
          assessed_at: record.assessedAt ?? null,
          method: record.method ?? null,
          notes: record.notes ?? null,
        })),
      }),
    })
    return mapAnimal(response.data)
  }

  async listRegistry(context?: AnimalAccessContext) {
    const projectId = activeProjectId(context?.projectId)
    const query = projectId ? `?project_id=${encodeURIComponent(projectId)}` : ''
    const [cages, rows] = await Promise.all([
      this.request<ApiCollection<RawCage>>(`/cages${query}`),
      this.animalOverviews(projectId),
    ])
    return {
      cages: mapCages(cages.data, rows.map((row) => row.animal)),
      animals: rows.map(mapAnimalOverview),
    }
  }

  async listAnimals(context?: AnimalAccessContext): Promise<Animal[]> {
    return (await this.animalOverviews(activeProjectId(context?.projectId))).map(mapAnimalOverview)
  }

  // Bind the project once. A mid-request project change must not mix pages.
  private async animalOverviews(projectId?: string): Promise<RawAnimalOverview[]> {
    const rows: RawAnimalOverview[] = []
    const pageSize = 500
    const maximum = 10_000
    for (let offset = 0; offset <= maximum; offset += pageSize) {
      const limit = offset === maximum ? 1 : pageSize
      const query = new URLSearchParams({ limit: String(limit), offset: String(offset) })
      if (projectId) query.set('project_id', projectId)
      const response = await this.request<ApiCollection<RawAnimalOverview>>(
        `/animal-overviews?${query}`,
      )
      if (rows.length + response.data.length > maximum) break
      rows.push(...response.data)
      if (response.data.length < limit) return rows
    }
    throw new Error('动物列表超过 10000 条，请选择范围更小的项目')
  }

  async getAnimal(id: string, context?: AnimalAccessContext): Promise<Animal | undefined> {
    try {
      const pathId = encodeURIComponent(id)
      const projectId = activeProjectId(context?.projectId)
      const query = projectId
        ? `?project_id=${encodeURIComponent(projectId)}`
        : ''
      const cagesRequest = !currentAuthSession.value || hasLabRegistryAccess() || projectId
        ? this.request<ApiCollection<RawCage>>(`/cages${query}`)
        : Promise.resolve({ data: [], count: 0, request_id: '' })
      const [response, events, cages] = await Promise.all([
        this.request<ApiItem<RawAnimal>>(`/animals/${pathId}${query}`),
        this.request<ApiCollection<RawAnimalEvent>>(`/animals/${pathId}/events${query}`),
        cagesRequest,
      ])
      const overviewQuery = new URLSearchParams({ animal_id: id, limit: '1' })
      if (projectId) overviewQuery.set('project_id', projectId)
      const overviews = await this.request<ApiCollection<RawAnimalOverview>>(
        `/animal-overviews?${overviewQuery}`,
      )
      const overview = overviews.data.find((candidate) => candidate.animal.id === id)
      const animal = overview ? mapAnimalOverview(overview) : mapAnimal(response.data)
      const cageNames = new Map(cages.data.map((cage) => [cage.id, cage.display_id]))
      animal.timeline = events.data.slice().reverse().map((event) => mapTimelineEvent(event, cageNames))
      return animal
    } catch (error) {
      if (error instanceof HttpGatewayError && error.status === 404) return undefined
      throw error
    }
  }

  private async readAnimalRecord(id: string, projectId?: string) {
    const query = new URLSearchParams({ limit: '500' })
    if (projectId) query.set('project_id', projectId)
    const response = await this.request<ApiItem<RawAnimalDetail>>(
      `/animals/${encodeURIComponent(id)}/detail?${query}`,
    )
    return response.data
  }

  async searchAnimalSummaries(term: string, context?: AnimalAccessContext, signal?: AbortSignal) {
    const text = term.trim()
    if (!text || new TextEncoder().encode(text).length > 256) return []
    const projectId = activeProjectId(context?.projectId)
    const query = new URLSearchParams({ q: text, limit: '8', offset: '0' })
    if (projectId) query.set('project_id', projectId)
    const result = await this.request<ApiCollection<RawAnimalOverview>>('/animal-overviews?' + query, { signal })
    if (projectId && result.data.some(row => row.projects.length !== 1 || row.projects[0].id !== projectId)) {
      throw new Error('查询结果与当前项目不一致，请刷新后重试')
    }
    return result.data.slice(0, 8).map(mapAnimalOverview)
  }

  async getAnimalRecord(id: string, knownCages: ReadonlyMap<string, string> | undefined, context?: AnimalAccessContext) {
    const projectId = activeProjectId(context?.projectId)
    const query = projectId ? '?project_id=' + encodeURIComponent(projectId) : ''
    // A shared record link has no cached directory. Do not enumerate every
    // animal (or every occupied cage's members) just to label its timeline.
    const [record, cageNames] = await Promise.all([
      this.readAnimalRecord(id, projectId),
      knownCages ?? this.request<ApiCollection<RawCage>>('/cages' + query)
        .then(result => new Map(result.data.map(cage => [cage.id, cage.display_id]))),
    ])
    const overview = record.overview
    if (!overview || overview.animal.id !== id || (projectId && (
      overview.projects.length !== 1 || overview.projects[0].id !== projectId
    ))) throw new Error('返回的动物与当前项目不一致，请刷新后重试')
    const detail = mapAnimalDetail(record, cageNames)
    return { summary: { ...mapAnimalOverview(overview), timeline: detail.timeline }, detail, cageNames }
  }

  async getAnimalDetail(id: string, context?: AnimalAccessContext): Promise<AnimalDetail> {
    const projectId = activeProjectId(context?.projectId)
    const cagesRequest = !currentAuthSession.value || hasLabRegistryAccess()
      ? this.request<ApiCollection<RawCage>>('/cages')
      : Promise.resolve({ data: [], count: 0, request_id: '' })
    const [detail, cages] = await Promise.all([
      this.readAnimalRecord(id, projectId), cagesRequest,
    ])
    return mapAnimalDetail(
      detail,
      new Map(cages.data.map((cage) => [cage.id, cage.display_id])),
    )
  }

  async listGeneLoci(projectId?: string, includeArchived = false): Promise<GeneLocus[]> {
    const query = new URLSearchParams({ limit: '500' })
    const scope = activeProjectId(projectId)
    if (scope) query.set('project_id', scope)
    if (includeArchived) query.set('include_archived', 'true')
    const response = await this.request<ApiCollection<RawGeneLocus>>(`/gene-loci?${query}`)
    return response.data.map(mapGeneLocus)
  }

  async geneLocusReferences(id: string, projectId?: string): Promise<GeneticsReferenceCounts> {
    const query = new URLSearchParams()
    const scope = activeProjectId(projectId)
    if (scope) query.set('project_id', scope)
    const response = await this.request<ApiItem<RawGeneticsReferenceCounts>>(
      `/gene-loci/${encodeURIComponent(id)}/references?${query}`,
    )
    return mapGeneticsReferenceCounts(response.data)
  }

  async archiveGeneLocus(input: GeneticsArchiveInput): Promise<GeneLocus> {
    return this.setGeneLocusArchived(input, 'archive')
  }

  async restoreGeneLocus(input: GeneticsArchiveInput): Promise<GeneLocus> {
    return this.setGeneLocusArchived(input, 'restore')
  }

  private async setGeneLocusArchived(
    input: GeneticsArchiveInput,
    action: 'archive' | 'restore',
  ): Promise<GeneLocus> {
    const response = await this.request<ApiItem<RawGeneLocus>>(
      `/gene-loci/${encodeURIComponent(input.id)}/${action}`,
      {
        method: 'POST',
        body: JSON.stringify({
          project_id: activeProjectId(input.projectId) ?? null,
          expected_revision: input.expectedRevision,
        }),
      },
    )
    return mapGeneLocus(response.data)
  }

  async createGeneLocus(input: CreateGeneLocusInput): Promise<GeneLocus> {
    const response = await this.request<ApiItem<RawGeneLocus>>('/gene-loci', {
      method: 'POST',
      body: JSON.stringify({
        project_id: activeProjectId(input.projectId) ?? null,
        symbol: input.symbol,
        description: input.description ?? null,
      }),
    })
    return mapGeneLocus(response.data)
  }

  async listAlleles(
    locusId: string,
    projectId?: string,
    includeArchived = false,
  ): Promise<GeneAllele[]> {
    const query = new URLSearchParams({ locus_id: locusId, limit: '500' })
    const scope = activeProjectId(projectId)
    if (scope) query.set('project_id', scope)
    if (includeArchived) query.set('include_archived', 'true')
    const response = await this.request<ApiCollection<RawAllele>>(`/alleles?${query}`)
    return response.data.map(mapAllele)
  }

  async alleleReferences(id: string, projectId?: string): Promise<GeneticsReferenceCounts> {
    const query = new URLSearchParams()
    const scope = activeProjectId(projectId)
    if (scope) query.set('project_id', scope)
    const response = await this.request<ApiItem<RawGeneticsReferenceCounts>>(
      `/alleles/${encodeURIComponent(id)}/references?${query}`,
    )
    return mapGeneticsReferenceCounts(response.data)
  }

  async archiveAllele(input: GeneticsArchiveInput): Promise<GeneAllele> {
    return this.setAlleleArchived(input, 'archive')
  }

  async restoreAllele(input: GeneticsArchiveInput): Promise<GeneAllele> {
    return this.setAlleleArchived(input, 'restore')
  }

  private async setAlleleArchived(
    input: GeneticsArchiveInput,
    action: 'archive' | 'restore',
  ): Promise<GeneAllele> {
    const response = await this.request<ApiItem<RawAllele>>(
      `/alleles/${encodeURIComponent(input.id)}/${action}`,
      {
        method: 'POST',
        body: JSON.stringify({
          project_id: activeProjectId(input.projectId) ?? null,
          expected_revision: input.expectedRevision,
        }),
      },
    )
    return mapAllele(response.data)
  }

  async createAllele(input: CreateAlleleInput): Promise<GeneAllele> {
    const response = await this.request<ApiItem<RawAllele>>('/alleles', {
      method: 'POST',
      body: JSON.stringify({
        project_id: activeProjectId(input.projectId) ?? null,
        locus_id: input.locusId,
        symbol: input.symbol,
        description: input.description ?? null,
        is_wild_type: input.isWildType,
      }),
    })
    return mapAllele(response.data)
  }

  async listGenotypes(animalId: string, projectId?: string): Promise<AnimalGenotype[]> {
    const query = new URLSearchParams({ animal_id: animalId, limit: '500' })
    const scope = activeProjectId(projectId)
    if (scope) query.set('project_id', scope)
    const response = await this.request<ApiCollection<RawGenotype>>(`/genotypes?${query}`)
    return response.data.map(mapGenotype)
  }

  async createGenotype(input: CreateGenotypeInput): Promise<AnimalGenotype> {
    const response = await this.request<ApiItem<RawGenotype>>('/genotypes', {
      method: 'POST',
      body: JSON.stringify({
        project_id: activeProjectId(input.projectId) ?? null,
        animal_id: input.animalId,
        locus_id: input.locusId,
        allele_1_id: input.allele1Id ?? null,
        allele_2_id: input.allele2Id ?? null,
        assessed_at: input.assessedAt ?? null,
      }),
    })
    return mapGenotype(response.data)
  }

  async listGenotypeDefinitions(
    projectId?: string,
    includeArchived = false,
  ): Promise<GenotypeDefinition[]> {
    const query = new URLSearchParams({ limit: '500' })
    const scope = activeProjectId(projectId)
    if (scope) query.set('project_id', scope)
    if (includeArchived) query.set('include_archived', 'true')
    const response = await this.request<ApiCollection<RawGenotypeDefinition>>(
      `/genotype-definitions?${query}`,
    )
    return response.data.map(mapGenotypeDefinition)
  }

  async genotypeDefinitionReferences(
    id: string,
    projectId?: string,
  ): Promise<GeneticsReferenceCounts> {
    const query = new URLSearchParams()
    const scope = activeProjectId(projectId)
    if (scope) query.set('project_id', scope)
    const response = await this.request<ApiItem<RawGeneticsReferenceCounts>>(
      `/genotype-definitions/${encodeURIComponent(id)}/references?${query}`,
    )
    return mapGeneticsReferenceCounts(response.data)
  }

  async archiveGenotypeDefinition(input: GeneticsArchiveInput): Promise<GenotypeDefinition> {
    return this.setGenotypeDefinitionArchived(input, 'archive')
  }

  async restoreGenotypeDefinition(input: GeneticsArchiveInput): Promise<GenotypeDefinition> {
    return this.setGenotypeDefinitionArchived(input, 'restore')
  }

  private async setGenotypeDefinitionArchived(
    input: GeneticsArchiveInput,
    action: 'archive' | 'restore',
  ): Promise<GenotypeDefinition> {
    const response = await this.request<ApiItem<RawGenotypeDefinition>>(
      `/genotype-definitions/${encodeURIComponent(input.id)}/${action}`,
      {
        method: 'POST',
        body: JSON.stringify({
          project_id: activeProjectId(input.projectId) ?? null,
          expected_revision: input.expectedRevision,
        }),
      },
    )
    return mapGenotypeDefinition(response.data)
  }

  async createGenotypeDefinition(
    input: CreateGenotypeDefinitionInput,
  ): Promise<GenotypeDefinition> {
    const response = await this.request<ApiItem<RawGenotypeDefinition>>('/genotype-definitions', {
      method: 'POST',
      body: JSON.stringify({
        project_id: activeProjectId(input.projectId) ?? null,
        name: input.name,
        description: input.description ?? null,
        components: input.components.map((component) => ({
          locus_id: component.locusId,
          allele_1_id: component.allele1Id,
          allele_2_id: component.allele2Id ?? null,
          mode: component.mode,
          display_order: component.displayOrder,
        })),
      }),
    })
    return mapGenotypeDefinition(response.data)
  }

  async listGenotypingRecords(
    animalId: string,
    projectId?: string,
  ): Promise<GenotypingRecord[]> {
    const query = new URLSearchParams({ animal_id: animalId, limit: '500' })
    const scope = activeProjectId(projectId)
    if (scope) query.set('project_id', scope)
    const response = await this.request<ApiCollection<RawGenotypingRecord>>(
      `/genotyping-records?${query}`,
    )
    return response.data.map(mapGenotypingRecord)
  }

  async createGenotypingRecord(input: CreateGenotypingRecordInput): Promise<GenotypingRecord> {
    const response = await this.request<ApiItem<RawGenotypingRecord>>('/genotyping-records', {
      method: 'POST',
      body: JSON.stringify({
        project_id: activeProjectId(input.projectId) ?? null,
        animal_id: input.animalId,
        genotype_definition_id: input.genotypeDefinitionId,
        state: input.state,
        assessed_at: input.assessedAt ?? null,
        method: input.method ?? null,
        notes: input.notes ?? null,
      }),
    })
    return mapGenotypingRecord(response.data)
  }

  async voidGenotypingRecord(input: VoidGenotypingRecordInput): Promise<GenotypingRecord> {
    const response = await this.request<ApiItem<RawGenotypingRecord>>(
      `/genotyping-records/${encodeURIComponent(input.recordId)}/void`,
      {
        method: 'POST',
        body: JSON.stringify({
          project_id: activeProjectId(input.projectId) ?? null,
          expected_revision: input.expectedRevision,
          reason: input.reason,
        }),
      },
    )
    return mapGenotypingRecord(response.data)
  }

  async correctGenotypingRecord(
    input: CorrectGenotypingRecordInput,
  ): Promise<CorrectGenotypingRecordResult> {
    const response = await this.request<ApiItem<RawCorrectGenotypingRecordResult>>(
      `/genotyping-records/${encodeURIComponent(input.recordId)}/correct`,
      {
        method: 'POST',
        body: JSON.stringify({
          project_id: activeProjectId(input.projectId) ?? null,
          expected_revision: input.expectedRevision,
          reason: input.reason,
          genotype_definition_id: input.genotypeDefinitionId,
          state: input.state,
          assessed_at: input.assessedAt ?? null,
          method: input.method ?? null,
          notes: input.notes ?? null,
        }),
      },
    )
    return {
      voided: mapGenotypingRecord(response.data.voided),
      replacement: mapGenotypingRecord(response.data.replacement),
    }
  }

  async listGenotypingBatches(
    projectId?: string,
    status?: GenotypingBatchStatus,
  ): Promise<GenotypingBatch[]> {
    const query = new URLSearchParams({ limit: '100' })
    const scope = activeProjectId(projectId)
    if (scope) query.set('project_id', scope)
    if (status) query.set('status', status)
    const response = await this.request<ApiCollection<RawGenotypingBatch>>(
      `/genotyping-batches?${query}`,
    )
    return response.data.map(mapGenotypingBatch)
  }

  async getGenotypingBatch(batchId: string, projectId?: string): Promise<GenotypingBatchDetail> {
    const query = new URLSearchParams()
    const scope = activeProjectId(projectId)
    if (scope) query.set('project_id', scope)
    const response = await this.request<ApiItem<RawGenotypingBatchDetail>>(
      `/genotyping-batches/${encodeURIComponent(batchId)}?${query}`,
    )
    return mapGenotypingBatchDetail(response.data)
  }

  async getGenotypingBatchForRecord(recordId: string, projectId?: string) {
    const query = new URLSearchParams()
    const scope = activeProjectId(projectId)
    if (scope) query.set('project_id', scope)
    const response = await this.request<ApiItem<RawGenotypingBatch | null>>(
      `/genotyping-records/${encodeURIComponent(recordId)}/batch?${query}`,
    )
    return response.data ? mapGenotypingBatch(response.data) : undefined
  }

  async createGenotypingBatch(input: CreateGenotypingBatchInput): Promise<GenotypingBatch> {
    const response = await this.request<ApiItem<RawGenotypingBatch>>('/genotyping-batches', {
      method: 'POST',
      body: JSON.stringify({
        project_id: activeProjectId(input.projectId) ?? null,
        batch_number: input.batchNumber,
        genotype_definition_id: input.genotypeDefinitionId,
        assessed_at: input.assessedAt,
        method: input.method ?? null,
        notes: input.notes ?? null,
      }),
    })
    return mapGenotypingBatch(response.data)
  }

  async previewGenotypingBatch(input: PreviewGenotypingBatchInput) {
    const response = await this.request<ApiItem<RawGenotypingBatchPreviewResult>>(
      `/genotyping-batches/${encodeURIComponent(input.batchId)}/preview`,
      {
        method: 'POST',
        body: JSON.stringify({
          project_id: activeProjectId(input.projectId) ?? null,
          expected_revision: input.expectedRevision,
          source_attachment_id: input.sourceAttachmentId,
        }),
      },
    )
    return mapGenotypingBatchPreviewResult(response.data)
  }

  async commitGenotypingBatch(input: CommitGenotypingBatchInput) {
    const response = await this.request<ApiItem<RawGenotypingBatchReceipt>>(
      `/genotyping-batches/${encodeURIComponent(input.batchId)}/commit`,
      {
        method: 'POST',
        body: JSON.stringify({
          project_id: activeProjectId(input.projectId) ?? null,
          expected_revision: input.expectedRevision,
          preview_hash: input.previewHash,
        }),
      },
    )
    return mapGenotypingBatchReceipt(response.data)
  }

  async cancelGenotypingBatch(input: CancelGenotypingBatchInput) {
    const response = await this.request<ApiItem<RawGenotypingBatch>>(
      `/genotyping-batches/${encodeURIComponent(input.batchId)}/cancel`,
      {
        method: 'POST',
        body: JSON.stringify({
          project_id: activeProjectId(input.projectId) ?? null,
          expected_revision: input.expectedRevision,
          reason: input.reason,
        }),
      },
    )
    return mapGenotypingBatch(response.data)
  }

  async downloadGenotypingBatchTemplate(): Promise<Blob> {
    const response = await this.send(
      '/genotyping-batches/template.csv',
      {},
      { accept: 'text/csv' },
    )
    return response.blob()
  }

  async listBreedingLines(): Promise<BreedingLine[]> {
    const response = await this.request<ApiCollection<RawBreedingLine>>('/breeding-lines?limit=500')
    return response.data.map(mapBreedingLine)
  }

  async createBreedingLine(input: CreateBreedingLineInput): Promise<BreedingLine> {
    const response = await this.request<ApiItem<RawBreedingLine>>('/breeding-lines', {
      method: 'POST',
      body: JSON.stringify({
        name: input.name,
        description: input.description ?? null,
        genotype_definition_ids: input.genotypeDefinitionIds,
      }),
    })
    return mapBreedingLine(response.data)
  }

  async listColonies(breedingLineId?: string): Promise<Colony[]> {
    const query = new URLSearchParams({ limit: '500' })
    if (breedingLineId) query.set('breeding_line_id', breedingLineId)
    const response = await this.request<ApiCollection<RawColony>>(`/colonies?${query}`)
    return response.data.map(mapColony)
  }

  async createColony(input: CreateColonyInput): Promise<Colony> {
    const response = await this.request<ApiItem<RawColony>>('/colonies', {
      method: 'POST',
      body: JSON.stringify({
        breeding_line_id: input.breedingLineId,
        name: input.name,
        description: input.description ?? null,
      }),
    })
    return mapColony(response.data)
  }

  async listBreedingPairs(colonyId?: string): Promise<BreedingPair[]> {
    const query = new URLSearchParams({ limit: '500' })
    if (colonyId) query.set('colony_id', colonyId)
    const response = await this.request<ApiCollection<RawBreedingPair>>(`/breeding-pairs?${query}`)
    return response.data.map(mapBreedingPair)
  }

  async createBreedingPair(input: CreateBreedingPairInput): Promise<BreedingPair> {
    const response = await this.request<ApiItem<RawBreedingPair>>('/breeding-pairs', {
      method: 'POST',
      body: JSON.stringify({
        project_id: activeProjectId(input.projectId) ?? null,
        colony_id: input.colonyId,
        name: input.name,
        male_animal_id: input.maleAnimalId,
        female_animal_ids: input.femaleAnimalIds,
        started_at: input.startedAt ?? null,
      }),
    })
    return mapBreedingPair(response.data)
  }

  async retireBreedingPair(input: RetireBreedingPairInput): Promise<BreedingPair> {
    const response = await this.request<ApiItem<RawBreedingPair>>(
      `/breeding-pairs/${encodeURIComponent(input.id)}/retire`,
      {
        method: 'POST',
        body: JSON.stringify({
          expected_revision: input.expectedRevision,
          ended_at: input.endedAt ?? null,
        }),
      },
    )
    return mapBreedingPair(response.data)
  }

  async listMatingEvents(breedingPairId: string): Promise<MatingEvent[]> {
    const query = new URLSearchParams({ breeding_pair_id: breedingPairId, limit: '500' })
    const response = await this.request<ApiCollection<RawMatingEvent>>(`/mating-events?${query}`)
    return response.data.map(mapMatingEvent)
  }

  async createMatingEvent(input: CreateMatingEventInput): Promise<MatingEvent> {
    const response = await this.request<ApiItem<RawMatingEvent>>('/mating-events', {
      method: 'POST',
      body: JSON.stringify({
        project_id: activeProjectId(input.projectId) ?? null,
        breeding_pair_id: input.breedingPairId,
        male_animal_id: input.maleAnimalId,
        female_animal_id: input.femaleAnimalId,
        occurred_at: input.occurredAt ?? null,
        notes: input.notes ?? null,
      }),
    })
    return mapMatingEvent(response.data)
  }

  async listLitters(breedingPairId: string): Promise<Litter[]> {
    const query = new URLSearchParams({ breeding_pair_id: breedingPairId, limit: '500' })
    const response = await this.request<ApiCollection<RawLitter>>(`/litters?${query}`)
    return response.data.map(mapLitter)
  }

  async createLitter(input: CreateLitterInput): Promise<CreatedLitter> {
    const response = await this.request<ApiItem<RawCreatedLitter>>('/litters', {
      method: 'POST',
      body: JSON.stringify({
        mating_event_id: input.matingEventId,
        born_on: input.bornOn,
        size_total: input.sizeTotal,
        drafts: input.drafts.map((draft) => ({
          temporary_label: draft.temporaryLabel,
          sex: draft.sex,
        })),
        notes: input.notes ?? null,
      }),
    })
    return {
      litter: mapLitter(response.data.litter),
      drafts: response.data.drafts.map(mapAnimalDraft),
    }
  }

  async listAnimalDrafts(litterId: string): Promise<AnimalDraft[]> {
    const query = new URLSearchParams({ litter_id: litterId, limit: '500' })
    const response = await this.request<ApiCollection<RawAnimalDraft>>(`/animal-drafts?${query}`)
    return response.data.map(mapAnimalDraft)
  }

  async registerAnimalDraft(input: RegisterAnimalDraftInput): Promise<RegisteredAnimalDraft> {
    const response = await this.request<ApiItem<RawRegisteredAnimalDraft>>(
      `/animal-drafts/${encodeURIComponent(input.draftId)}/register`,
      {
        method: 'POST',
        body: JSON.stringify({
          expected_revision: input.expectedRevision,
          identifier_scope: input.identifierScope,
          project_id: activeProjectId(input.projectId) ?? null,
          display_id: input.displayId,
          strain: input.strain ?? null,
          initial_cage_id: input.initialCageId ?? null,
        }),
      },
    )
    return {
      draft: mapAnimalDraft(response.data.draft),
      animal: mapAnimal(response.data.animal),
    }
  }

  async predictBreeding(input: BreedingPredictionInput): Promise<LocusPrediction[]> {
    const response = await this.request<ApiItem<RawLocusPrediction[]>>('/breeding-predictions', {
      method: 'POST',
      body: JSON.stringify({
        male_genotype_definition_id: input.maleGenotypeDefinitionId,
        female_genotype_definition_id: input.femaleGenotypeDefinitionId,
      }),
    })
    return response.data.map(mapLocusPrediction)
  }

  async createAnimalSample(input: CreateAnimalSampleInput): Promise<AnimalSample> {
    const response = await this.request<ApiItem<RawDetailSample & { meta: { revision: number } }>>(
      '/samples',
      {
        method: 'POST',
        body: JSON.stringify({
          project_id: activeProjectId(input.projectId),
          experiment_id: input.experimentId ?? null,
          animal_id: input.animalId,
          sample_type: input.sampleType,
          quantity: input.quantity ?? null,
          unit: input.unit ?? null,
          location: input.location ?? null,
          collected_at: input.collectedAt ?? null,
        }),
      },
    )
    return mapDetailSample({ ...response.data, revision: response.data.meta.revision })
  }

  async createPedigree(input: CreatePedigreeInput): Promise<PedigreeRelation> {
    const projectId = activeProjectId(input.projectId)
    const response = await this.request<ApiItem<{
      id: string
      animal_id: string
      parent_id: string
      parent_type: CreatePedigreeInput['parentType']
      meta: { revision: number }
    }>>('/pedigrees', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId ?? null,
        animal_id: input.animalId,
        parent_id: input.parentId,
        parent_type: input.parentType,
      }),
    })
    const detail = await this.getAnimalDetail(
      input.animalId,
      projectId ? { projectId } : undefined,
    )
    const relation = detail.pedigree.find((item) => item.id === response.data.id)
    if (!relation) throw new Error('谱系关系已写入，但刷新详情失败')
    return relation
  }

  async moveAnimals(animalIds: string[], targetCageId: string): Promise<void> {
    await this.request<ApiItem<unknown>>('/animals/transfer', {
      method: 'POST',
      body: JSON.stringify({ animal_ids: animalIds, target_cage_id: targetCageId }),
    })
  }

  async createProject(input: CreateProjectInput): Promise<ProjectSummary> {
    const response = await this.request<ApiItem<RawProject>>('/projects', {
      method: 'POST',
      body: JSON.stringify({ name: input.name, description: input.description || null }),
    })
    return { id: response.data.id, name: response.data.name }
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const response = await this.request<ApiCollection<RawProject>>('/projects')
    return response.data.map(({ id, name }) => ({ id, name }))
  }

  async listPublishedTemplates(): Promise<ExperimentTemplateSummary[]> {
    const projectId = activeProjectId()
    const suffix = projectId ? `?project_id=${encodeURIComponent(projectId)}` : ''
    const response = await this.request<ApiCollection<RawTemplate>>(
      `/experiment-template-versions${suffix}`,
    )
    return response.data
      .filter((template) => template.status === 'published')
      .map(mapTemplate)
  }

  async createPublishedTemplate(
    input: CreatePublishedTemplateInput,
  ): Promise<ExperimentTemplateSummary> {
    const key = `web.${crypto.randomUUID()}`
    const projectId = activeProjectId()
    const draft = await this.request<ApiItem<RawTemplate>>('/experiment-template-versions', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId ?? null,
        template_key: key,
        version: 1,
        name: input.name,
        description: input.description || null,
        fields: [{
          key: input.fieldKey,
          label: input.fieldLabel,
          value_type: input.fieldValueType,
          unit: input.fieldValueType === 'number' && input.fieldUnit ? input.fieldUnit : null,
          required: false,
          categories: [],
          minimum: null,
          maximum: null,
          display_order: 0,
          ai_writable: false,
        }],
      }),
    })
    const published = await this.request<ApiItem<RawTemplate>>(
      `/experiment-template-versions/${encodeURIComponent(draft.data.id)}/publish`,
      {
        method: 'POST',
        body: JSON.stringify({
          project_id: projectId ?? null,
          expected_revision: draft.data.meta.revision,
        }),
      },
    )
    return mapTemplate(published.data)
  }

  async createExperiment(input: CreateExperimentInput): Promise<Experiment> {
    const [project, response] = await Promise.all([
      this.request<ApiItem<RawProject>>(`/projects/${encodeURIComponent(input.projectId)}`),
      this.request<ApiItem<RawExperiment>>('/experiments', {
        method: 'POST',
        body: JSON.stringify({
          project_id: input.projectId,
          name: input.name,
          description: input.description || null,
          template_version_id: input.templateVersionId,
          starts_at: input.startDate ? `${input.startDate}T00:00:00Z` : null,
        }),
      }),
    ])
    return mapExperiment(response.data, project.data.name)
  }

  async completeExperiment(id: string, expectedRevision: number): Promise<Experiment> {
    const current = (await this.request<ApiItem<RawExperiment>>(
      `/experiments/${encodeURIComponent(id)}`,
    )).data
    const project = (await this.request<ApiItem<RawProject>>(
      `/projects/${encodeURIComponent(current.project_id)}`,
    )).data
    const response = await this.request<ApiItem<RawExperiment>>(
      `/experiments/${encodeURIComponent(id)}/complete`,
      { method: 'POST', body: JSON.stringify({ expected_revision: expectedRevision }) },
    )
    return mapExperiment(response.data, project.name)
  }

  async cancelExperiment(id: string, expectedRevision: number): Promise<Experiment> {
    const current = (await this.request<ApiItem<RawExperiment>>(
      `/experiments/${encodeURIComponent(id)}`,
    )).data
    const project = (await this.request<ApiItem<RawProject>>(
      `/projects/${encodeURIComponent(current.project_id)}`,
    )).data
    const response = await this.request<ApiItem<RawExperiment>>(
      `/experiments/${encodeURIComponent(id)}/cancel`,
      { method: 'POST', body: JSON.stringify({ expected_revision: expectedRevision }) },
    )
    return mapExperiment(response.data, project.name)
  }

  async listExperiments(): Promise<Experiment[]> {
    const selectedProjectId = activeProjectId()
    const projects = await this.request<ApiCollection<RawProject>>('/projects')
    const visibleProjects = selectedProjectId
      ? projects.data.filter((project) => project.id === selectedProjectId)
      : projects.data
    const rows = await Promise.all(visibleProjects.map(async (project) => ({
      project,
      experiments: (await this.request<ApiCollection<RawExperiment>>(`/experiments?project_id=${encodeURIComponent(project.id)}`)).data,
    })))
    return rows.flatMap(({ project, experiments }) => experiments.map((experiment) => mapExperiment(experiment, project.name)))
  }

  async listCohorts(experimentId: string): Promise<Cohort[]> {
    const response = await this.request<ApiCollection<RawCohort>>(
      `/cohorts?experiment_id=${encodeURIComponent(experimentId)}`,
    )
    return response.data.map(mapCohort)
  }

  async createCohort(input: CreateCohortInput): Promise<Cohort> {
    const response = await this.request<ApiItem<RawCohort>>('/cohorts', {
      method: 'POST',
      body: JSON.stringify({
        experiment_id: input.experimentId,
        name: input.name,
        description: input.description || null,
      }),
    })
    return mapCohort(response.data)
  }

  async listParticipations(projectId: string, experimentId: string): Promise<Participation[]> {
    const query = new URLSearchParams({ project_id: projectId, experiment_id: experimentId })
    const response = await this.request<ApiCollection<RawParticipation>>(`/participations?${query}`)
    return response.data.map(mapParticipation)
  }

  async enrollAnimal(input: EnrollAnimalInput): Promise<Participation> {
    const response = await this.request<ApiItem<RawParticipation>>('/participations', {
      method: 'POST',
      body: JSON.stringify({
        experiment_id: input.experimentId,
        animal_id: input.animalId,
        cohort_id: input.cohortId || null,
      }),
    })
    return mapParticipation(response.data)
  }

  async completeParticipation(
    id: string,
    expectedRevision: number,
  ): Promise<Participation> {
    const response = await this.request<ApiItem<RawParticipation>>(
      `/participations/${encodeURIComponent(id)}/complete`,
      { method: 'POST', body: JSON.stringify({ expected_revision: expectedRevision }) },
    )
    return mapParticipation(response.data)
  }

  async withdrawParticipation(
    id: string,
    expectedRevision: number,
  ): Promise<Participation> {
    const response = await this.request<ApiItem<RawParticipation>>(
      `/participations/${encodeURIComponent(id)}/withdraw`,
      { method: 'POST', body: JSON.stringify({ expected_revision: expectedRevision }) },
    )
    return mapParticipation(response.data)
  }

  async listProcedures(experimentId: string): Promise<Procedure[]> {
    const response = await this.request<ApiCollection<RawProcedure>>(
      `/procedures?experiment_id=${encodeURIComponent(experimentId)}`,
    )
    return response.data.map(mapProcedure)
  }

  async createProcedure(input: CreateProcedureInput): Promise<Procedure> {
    const response = await this.request<ApiItem<RawProcedure>>('/procedures', {
      method: 'POST',
      body: JSON.stringify({
        experiment_id: input.experimentId,
        animal_id: input.animalId || null,
        name: input.name,
        scheduled_at: input.scheduledAt || null,
        performed_at: input.performedAt || null,
        status: input.status,
        details: input.details ?? {},
      }),
    })
    return mapProcedure(response.data)
  }

  async listExperimentEvents(experimentId: string): Promise<ExperimentEvent[]> {
    const query = new URLSearchParams({ experiment_id: experimentId, limit: '500' })
    const response = await this.request<ApiCollection<RawExperimentEvent>>(
      `/experiment-events?${query}`,
    )
    return response.data.map(mapExperimentEvent)
  }

  async createExperimentEvent(input: CreateExperimentEventInput): Promise<ExperimentEvent> {
    const response = await this.request<ApiItem<RawExperimentEvent>>('/experiment-events', {
      method: 'POST',
      body: JSON.stringify({
        experiment_id: input.experimentId,
        event_key: input.eventKey,
        label: input.label,
        occurred_at: input.occurredAt ?? null,
        details: input.details ?? {},
      }),
    })
    return mapExperimentEvent(response.data)
  }

  async listObservationDefinitions(experimentId: string): Promise<ObservationDefinition[]> {
    const query = new URLSearchParams({ experiment_id: experimentId, limit: '500' })
    const response = await this.request<ApiCollection<RawObservationDefinition>>(
      `/observation-definitions?${query}`,
    )
    return response.data.map(mapObservationDefinition)
  }

  async createObservationDefinition(
    input: CreateObservationDefinitionInput,
  ): Promise<ObservationDefinition> {
    const response = await this.request<ApiItem<RawObservationDefinition>>(
      '/observation-definitions',
      {
        method: 'POST',
        body: JSON.stringify({
          experiment_id: input.experimentId,
          key: input.key,
          label: input.label,
          value_type: input.valueType,
          unit: input.unit ?? null,
          categories: input.categories ?? [],
          policy: input.policy,
        }),
      },
    )
    return mapObservationDefinition(response.data)
  }

  currentObservations(experimentId: string) {
    return loadCurrentValues(experimentId, async (offset, limit) => {
      const query = new URLSearchParams({ experiment_id: experimentId, offset: String(offset), limit: String(limit) })
      const response = await this.request<ApiCollection<RawRecordedObservation>>(`/observations/current?${query}`)
      return response.data.map(mapRecordedObservation)
    })
  }

  async listObservations(filter: ObservationFilter): Promise<Observation[]> {
    const query = new URLSearchParams({ experiment_id: filter.experimentId, limit: '500' })
    if (filter.experimentEventId) query.set('experiment_event_id', filter.experimentEventId)
    if (filter.subjectType) query.set('subject_type', filter.subjectType)
    if (filter.subjectId) query.set('subject_id', filter.subjectId)
    const response = await this.request<ApiCollection<RawObservation>>(`/observations?${query}`)
    return response.data.map(mapObservation)
  }

  async recordObservation(input: RecordObservationInput): Promise<RecordedObservation> {
    const response = await this.request<ApiItem<RawRecordedObservation>>('/observations', {
      method: 'POST',
      body: JSON.stringify({
        experiment_id: input.experimentId,
        experiment_event_id: input.experimentEventId,
        definition_id: input.definitionId,
        subject_type: input.subjectType,
        subject_id: input.subjectId,
        context: input.context ?? {},
        value: input.value,
        recorded_at: input.recordedAt ?? null,
        notes: input.notes ?? null,
      }),
    })
    return mapRecordedObservation(response.data)
  }

  async listObservationValues(observationId: string): Promise<ObservationValueRecord[]> {
    const response = await this.request<ApiCollection<RawObservationValueRecord>>(
      `/observations/${encodeURIComponent(observationId)}/values`,
    )
    return response.data.map(mapObservationValueRecord)
  }

  async reviseObservation(input: ReviseObservationInput): Promise<RecordedObservation> {
    const response = await this.request<ApiItem<RawRecordedObservation>>(
      `/observations/${encodeURIComponent(input.observationId)}/revisions`,
      {
        method: 'POST',
        body: JSON.stringify({
          expected_revision: input.expectedRevision,
          value: input.value,
          recorded_at: input.recordedAt ?? null,
          notes: input.notes ?? null,
        }),
      },
    )
    return mapRecordedObservation(response.data)
  }

  async listDataJobs(): Promise<DataJob[]> {
    const response = await this.request<ApiCollection<RawJob>>('/jobs')
    return response.data.map(mapJob)
  }

  async listAttachments(scope: AttachmentScope): Promise<AttachmentMetadata[]> {
    const query = attachmentScopeQuery({
      ...scope,
      projectId: activeProjectId(scope.projectId),
    })
    const response = await this.request<ApiCollection<RawAttachment>>(`/attachments?${query}`)
    return response.data.map(mapAttachment)
  }

  async uploadAttachment(input: UploadAttachmentInput): Promise<AttachmentMetadata> {
    const limit = currentRuntimeCapabilities.value.attachmentMaxBytes
    if (input.content.size > limit) {
      throw new GatewayError(
        `附件超过 ${Math.floor(limit / 1024 / 1024)} MiB 运行时限制`,
        'attachment_too_large',
      )
    }
    const query = attachmentScopeQuery({
      ...input,
      projectId: activeProjectId(input.projectId),
    })
    query.set('file_name', input.fileName)
    if (input.mediaType) query.set('media_type', input.mediaType)
    const response = await this.request<ApiItem<RawAttachment>>(
      `/attachments/upload?${query}`,
      { method: 'POST', body: input.content },
      { contentType: input.mediaType || input.content.type || 'application/octet-stream' },
    )
    return mapAttachment(response.data)
  }

  async downloadAttachment(id: string): Promise<Blob> {
    const response = await this.send(
      `/attachments/${encodeURIComponent(id)}/content`,
      {},
      { accept: 'application/octet-stream' },
    )
    return response.blob()
  }

  async deleteAttachment(input: DeleteAttachmentInput): Promise<AttachmentMetadata> {
    const response = await this.request<ApiItem<RawAttachment>>(
      `/attachments/${encodeURIComponent(input.id)}`,
      {
        method: 'DELETE',
        body: JSON.stringify({
          expected_revision: input.expectedRevision,
          reason: input.reason ?? null,
        }),
      },
    )
    return mapAttachment(response.data)
  }

  async listOperations(query = new URLSearchParams()): Promise<OperationRecord[]> {
    const scopedQuery = new URLSearchParams(query)
    const projectId = activeProjectId()
    if (projectId && !scopedQuery.has('project_id')) scopedQuery.set('project_id', projectId)
    if (!scopedQuery.has('limit')) scopedQuery.set('limit', '200')
    const response = await this.request<ApiCollection<OperationRecord>>('/operations?' + scopedQuery.toString())
    return response.data
  }

  async listLibrary(projectId: string, experimentId?: string): Promise<LibraryRecord[]> {
    const query = new URLSearchParams({ project_id: projectId, limit: '500' })
    if (experimentId) query.set('experiment_id', experimentId)
    const response = await this.request<ApiCollection<{
      attachment: { id: string; project_id?: string | null; entity_type: AttachmentTarget; entity_id: string; file_name: string; media_type?: string | null; size_bytes: number; sha256: string; version: number; meta: { created_at: string; revision?: number } }
      links: AttachmentLinkRecord[]
      derivatives: Array<Record<string, unknown>>
      previewSupported: boolean
      previewHref?: string
      previewReason?: string
      status: string
    }>>('/library?' + query.toString())
    return response.data.map((entry) => ({
      attachment: {
        id: entry.attachment.id, projectId: entry.attachment.project_id ?? undefined,
        entityType: entry.attachment.entity_type, entityId: entry.attachment.entity_id,
        fileName: entry.attachment.file_name, mediaType: entry.attachment.media_type ?? undefined,
        sizeBytes: entry.attachment.size_bytes, sha256: entry.attachment.sha256,
        version: entry.attachment.version, revision: entry.attachment.meta.revision ?? entry.attachment.version,
        contentHref: '/api/v1/attachments/' + entry.attachment.id + '/content',
        previewSupported: entry.previewSupported, previewHref: entry.previewHref,
        previewReason: entry.previewReason, createdAt: entry.attachment.meta.created_at,
      },
      links: entry.links, derivatives: entry.derivatives, status: entry.status,
    }))
  }

  async listPrivateImages(
    conversationId?: string,
    projectId?: string,
  ): Promise<PrivateImageRecord[]> {
    const query = new URLSearchParams()
    if (conversationId) query.set('conversation_id', conversationId)
    if (projectId) query.set('project_id', projectId)
    const suffix = query.size ? `?${query.toString()}` : ''
    return (await this.request<ApiCollection<PrivateImageRecord>>(`/ai/images${suffix}`)).data
  }
  async uploadPrivateImage(file: File, conversationId?: string): Promise<PrivateImageRecord> {
    const query = new URLSearchParams({ file_name: file.name, media_type: file.type || 'application/octet-stream' })
    if (conversationId) query.set('conversation_id', conversationId)
    return (await this.request<ApiItem<PrivateImageRecord>>('/ai/images/upload?' + query.toString(),
      { method: 'POST', body: file }, { contentType: file.type || 'application/octet-stream' })).data
  }
  async readPrivateImage(id: string): Promise<Blob> {
    const response = await this.send(
      `/ai/images/${encodeURIComponent(id)}/content`,
      {},
      { accept: 'application/octet-stream' },
    )
    return response.blob()
  }
  async archivePrivateImage(id: string, projectId: string, expectedRevision: number) {
    return (await this.request<ApiItem<PrivateImageRecord>>('/ai/images/' + encodeURIComponent(id) + '/archive',
      { method: 'POST', body: JSON.stringify({ project_id: projectId, expected_revision: expectedRevision }) })).data
  }
  async listAiExtractions(projectId?: string): Promise<AiExtractionRecord[]> {
    const suffix = projectId ? '?project_id=' + encodeURIComponent(projectId) : ''
    const response = await this.request<ApiCollection<unknown>>('/ai/extractions' + suffix)
    return response.data.map(mapAiExtraction)
  }
  async createAiExtraction(input: CreateAiExtractionInput): Promise<AiExtractionRecord> {
    const response = await this.request<ApiItem<unknown>>('/ai/extractions', {
      method: 'POST',
      body: JSON.stringify(input),
    })
    return mapAiExtraction(response.data)
  }
  async approveAiExtraction(id: string, input: ApproveAiExtractionInput) {
    const response = await this.request<ApiItem<unknown>>(
      `/ai/extractions/${encodeURIComponent(id)}/approve`,
      { method: 'POST', body: JSON.stringify(input) },
    )
    return mapAppliedAiExtraction(response.data)
  }
  async rejectAiExtraction(id: string, input: RejectAiExtractionInput) {
    const response = await this.request<ApiItem<unknown>>(
      `/ai/extractions/${encodeURIComponent(id)}/reject`,
      { method: 'POST', body: JSON.stringify(input) },
    )
    return mapAiExtraction(response.data)
  }
  async testAiSettings() {
    return (await this.request<ApiItem<{ ok: boolean; latencyMs: number; errorCode?: string }>>('/ai/settings/test', { method: 'POST' })).data
  }
  async getAiDiagnostics(): Promise<AiDiagnostics> {
    return (await this.request<ApiItem<AiDiagnostics>>('/ai/diagnostics')).data
  }
  async listAiProviderPresets(): Promise<AiProviderPreset[]> {
    return (await this.request<ApiCollection<AiProviderPreset>>('/ai/provider-presets')).data
  }
  async getAiLabSettings(): Promise<AiLabSettings> {
    return (await this.request<ApiItem<AiLabSettings>>('/admin/ai')).data
  }
  async saveAiLabSettings(input: { enabled: boolean; customUrlApprovalRequired: boolean; maxAutonomyMode: AiAutonomyMode }) {
    return (await this.request<ApiItem<AiLabSettings>>('/admin/ai',
      { method: 'PUT', body: JSON.stringify(input) })).data
  }
  async listAiProviderEndpoints(): Promise<AiProviderEndpoint[]> {
    return (await this.request<ApiCollection<AiProviderEndpoint>>('/admin/ai/endpoints')).data
  }
  async saveAiProviderEndpoint(input: SaveAiProviderEndpointInput, id?: string) {
    const path = id ? `/admin/ai/endpoints/${encodeURIComponent(id)}` : '/admin/ai/endpoints'
    return (await this.request<ApiItem<AiProviderEndpoint>>(path,
      { method: id ? 'PUT' : 'POST', body: JSON.stringify(input) })).data
  }
  async disableAiProviderEndpoint(id: string) {
    return (await this.request<ApiItem<AiProviderEndpoint>>(`/admin/ai/endpoints/${encodeURIComponent(id)}/disable`,
      { method: 'POST' })).data
  }

  async getAiSettings(): Promise<AiSettings> {
    const response = await this.request<ApiItem<AiSettings & { revision: number }>>('/ai/settings')
    return response.data
  }

  async saveAiSettings(input: SaveAiSettingsInput): Promise<AiSettings> {
    const response = await this.request<ApiItem<AiSettings & { revision: number }>>('/ai/settings', {
      method: 'PUT',
      body: JSON.stringify(input),
    })
    return response.data
  }

  async clearAiApiKey(): Promise<AiSettings> {
    const response = await this.request<ApiItem<AiSettings & { revision: number }>>('/ai/settings', {
      method: 'DELETE',
    })
    return response.data
  }

  async listAiModelProfiles(includeArchived = false): Promise<AiModelProfileView[]> {
    const suffix = includeArchived ? '?includeArchived=true' : ''
    return (await this.request<ApiCollection<AiModelProfileView>>(`/ai/models${suffix}`)).data
  }

  async getAiModelProfile(id: string): Promise<AiModelProfileView> {
    return (await this.request<ApiItem<AiModelProfileView>>(
      `/ai/models/${encodeURIComponent(id)}`,
    )).data
  }

  async createAiModelProfile(input: SaveAiModelProfileInput): Promise<AiModelProfileView> {
    return (await this.request<ApiItem<AiModelProfileView>>('/ai/models', {
      method: 'POST',
      body: JSON.stringify(input),
    })).data
  }

  async updateAiModelProfile(
    id: string,
    input: SaveAiModelProfileInput,
  ): Promise<AiModelProfileView> {
    return (await this.request<ApiItem<AiModelProfileView>>(
      `/ai/models/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(input) },
    )).data
  }

  async validateAiModelProfile(
    input: ValidateAiModelProfileInput,
  ): Promise<AiModelValidationResult> {
    return (await this.request<ApiItem<AiModelValidationResult>>('/ai/models/validate', {
      method: 'POST',
      body: JSON.stringify(input),
    })).data
  }

  async clearAiModelProfileKey(id: string): Promise<AiModelProfileView> {
    return (await this.request<ApiItem<AiModelProfileView>>(
      `/ai/models/${encodeURIComponent(id)}/key`,
      { method: 'DELETE' },
    )).data
  }

  async archiveAiModelProfile(
    id: string,
    expectedRevision: number,
  ): Promise<AiModelProfileView> {
    return (await this.request<ApiItem<AiModelProfileView>>(
      `/ai/models/${encodeURIComponent(id)}/archive`,
      { method: 'POST', body: JSON.stringify({ expectedRevision }) },
    )).data
  }

  async getAiModelDefaults(): Promise<AiModelDefaultsView> {
    return (await this.request<ApiItem<AiModelDefaultsView>>('/ai/models/defaults')).data
  }

  async saveAiModelDefaults(
    input: SaveAiModelDefaultsInput,
  ): Promise<AiModelDefaultsView> {
    return (await this.request<ApiItem<AiModelDefaultsView>>('/ai/models/defaults', {
      method: 'PUT',
      body: JSON.stringify(input),
    })).data
  }

  async startAiConversation(
    input: StartAiConversationInput,
  ): Promise<StartAiConversationResponse> {
    const response = await this.request<ApiItem<{
      conversation: RawAiConversationSummary
      autonomy: AiAutonomyView
    }>>('/ai/conversations', {
      method: 'POST',
      body: JSON.stringify({
        projectId: input.projectId,
        title: input.title,
        modelProfileId: input.modelProfileId,
        requestedMode: input.requestedMode,
        ...(input.requestedMode === 'full' && input.currentPassword
          ? { currentPassword: input.currentPassword }
          : {}),
      }),
    })
    return {
      conversation: mapAiConversationSummary(response.data.conversation),
      autonomy: response.data.autonomy,
    }
  }

  async aiTurn(input: AiTurnInput): Promise<AiTurnResponse> {
    const response = await this.request<ApiItem<RawAiTurnResponse>>('/ai/turns', {
      method: 'POST',
      // AI workspace scope is explicit. An absent projectId means a
      // lab-registry, read-only conversation and must never inherit the
      // unrelated top-bar project context.
      body: JSON.stringify(input),
    })
    return mapAiTurn(response.data)
  }

  async listAiConversations(projectId?: string, limit = 50): Promise<AiConversationSummary[]> {
    const query = new URLSearchParams({ limit: String(limit) })
    if (projectId) query.set('project_id', projectId)
    const response = await this.request<ApiCollection<RawAiConversationSummary>>(
      `/ai/conversations?${query.toString()}`,
    )
    return response.data.map(mapAiConversationSummary)
  }

  async queryAiConversations(input: AiConversationListInput = {}): Promise<AiConversationSummary[]> {
    const query = new URLSearchParams({
      archive: input.archive ?? 'active',
      limit: String(input.limit ?? 100),
    })
    if (input.projectId) query.set('project_id', input.projectId)
    if (input.titleQuery?.trim()) query.set('q', input.titleQuery.trim())
    if (input.offset) query.set('offset', String(input.offset))
    const response = await this.request<ApiCollection<RawAiConversationSummary>>(
      `/ai/conversations?${query.toString()}`,
    )
    return response.data.map(mapAiConversationSummary)
  }

  async getAiConversation(conversationId: string, limit = 200, beforeSequence?: number): Promise<AiConversationDetail> {
    const query = new URLSearchParams({ limit: String(limit) })
    if (beforeSequence != null) query.set('before_sequence', String(beforeSequence))
    const response = await this.request<ApiItem<RawAiConversationDetail>>(
      `/ai/conversations/${encodeURIComponent(conversationId)}?${query.toString()}`,
    )
    return mapAiConversationDetail(response.data)
  }

  async updateAiConversation(
    conversationId: string,
    input: AiConversationUpdateInput,
  ): Promise<AiConversationSummary> {
    const response = await this.request<ApiItem<RawAiConversationSummary>>(
      `/ai/conversations/${encodeURIComponent(conversationId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          action: input.action,
          expected_revision: input.expectedRevision,
          ...(input.title === undefined ? {} : { title: input.title }),
        }),
      },
    )
    return mapAiConversationSummary(response.data)
  }

  async uploadAiSource(input: AiSourceUploadInput): Promise<AiSource> {
    const query = new URLSearchParams({
      file_name: input.file.name,
      media_type: input.file.type || 'application/octet-stream',
    })
    query.set('conversation_id', input.conversationId)
    if (input.projectId) query.set('project_id', input.projectId)
    const response = await this.request<ApiItem<RawAiSource>>(
      `/ai/sources/upload?${query.toString()}`,
      { method: 'POST', body: input.file },
      { contentType: input.file.type || 'application/octet-stream' },
    )
    return mapAiSource(response.data)
  }

  async listAiSources(input: AiSourceListInput): Promise<AiSource[]> {
    const query = new URLSearchParams({ conversation_id: input.conversationId })
    if (input.projectId) query.set('project_id', input.projectId)
    if (input.status) query.set('status', input.status)
    const response = await this.request<ApiCollection<RawAiSource>>(
      `/ai/sources?${query.toString()}`,
    )
    return response.data.map(mapAiSource)
  }

  async archiveAiSource(sourceId: string, input: AiSourceArchiveInput): Promise<AiSource> {
    const response = await this.request<ApiItem<RawAiSource>>(
      `/ai/sources/${encodeURIComponent(sourceId)}/archive`,
      {
        method: 'POST',
        body: JSON.stringify({
          project_id: input.projectId,
          expected_revision: input.expectedRevision,
        }),
      },
    )
    return mapAiSource(response.data)
  }

  async deleteAiSource(sourceId: string): Promise<void> {
    await this.request<void>(
      `/ai/sources/${encodeURIComponent(sourceId)}`,
      { method: 'DELETE' },
    )
  }

  async getAiAutonomy(conversationId: string): Promise<AiAutonomyView> {
    const response = await this.request<ApiItem<AiAutonomyView>>(
      `/ai/conversations/${encodeURIComponent(conversationId)}/autonomy`,
    )
    return response.data
  }

  async setAiAutonomy(
    conversationId: string,
    input: AiAutonomyUpdateInput,
  ): Promise<AiAutonomyView> {
    const response = await this.request<ApiItem<AiAutonomyView>>(
      `/ai/conversations/${encodeURIComponent(conversationId)}/autonomy`,
      {
        method: 'PUT',
        body: JSON.stringify({
          mode: input.mode,
          expectedRevision: input.expectedRevision,
          ...(input.currentPassword ? { currentPassword: input.currentPassword } : {}),
        }),
      },
    )
    return response.data
  }

  async listAiDrafts(projectId?: string, status?: AiDraftStatus): Promise<AiWriteDraft[]> {
    const query = new URLSearchParams()
    if (projectId) query.set('project_id', projectId)
    if (status) query.set('status', status)
    const suffix = query.size ? `?${query.toString()}` : ''
    const response = await this.request<ApiCollection<AiWriteDraft>>(`/ai/approvals${suffix}`)
    return response.data
  }

  async getAiDraft(draftId: string): Promise<AiWriteDraft> {
    const response = await this.request<ApiItem<AiWriteDraft>>(`/ai/approvals/${encodeURIComponent(draftId)}`)
    return response.data
  }

  async decideAiDraft(draftId: string, input: AiDraftDecisionInput): Promise<AiDraftDecisionResponse> {
    const response = await this.request<ApiItem<AiDraftDecisionResponse>>(
      `/ai/approvals/${encodeURIComponent(draftId)}/decision`,
      { method: 'POST', body: JSON.stringify(input) },
    )
    return response.data
  }
}

const aiEntityLabels: Record<AiEntityType, string> = {
  lab: '实验室', user: '用户', project: '科研项目', membership: '成员关系', cage: '笼位',
  animal: '动物', animal_event: '动物事件', gene_locus: '基因位点', allele: '等位基因',
  genotype: '旧版基因型', genotype_definition: '基因型定义', genotyping_record: '基因检测',
  breeding_line: '繁育品系', colony: '繁育群体', breeding_pair: '繁育配对',
  breeding_pair_member: '配对成员', mating_event: '交配事件', litter: '窝次',
  animal_draft: '待登记动物', pedigree: '谱系', experiment_event: '实验事件',
  observation_definition: '观察定义', observation: '观察记录',
  observation_value: '观察值', experiment_template_version: '实验模板',
  experiment: '实验', cohort: '实验组', participation: '实验参与', procedure: '实验步骤',
  measurement: '测量', sample: '样本', attachment: '附件',
  project_animal_assignment: '项目动物关系', ai_conversation: 'AI 会话',
  ai_conversation_source: 'AI 会话来源', tool_run: '工具执行', approval: '审批',
  job: '数据任务',
}

function aiEntityRoute(entityType: string, entityId: string): string | undefined {
  const encoded = encodeURIComponent(entityId)
  if (entityType === 'animal') return `/animals?animal=${encoded}`
  if (entityType === 'cage') return `/cages?focus=${encoded}`
  // Only emit routes whose target views consume the exact focus query. A
  // generic section URL would look actionable while silently losing context.
  return undefined
}

function mapAiCitation(raw: RawAiCitation) {
  const entityLabel = aiEntityLabels[raw.entity_type as AiEntityType]
    ?? `未知实体（${raw.entity_type}）`
  return {
    entityType: raw.entity_type,
    entityId: raw.entity_id,
    revision: raw.revision ?? undefined,
    label: `${entityLabel} ${raw.entity_id.slice(0, 8)}`,
    route: aiEntityRoute(raw.entity_type, raw.entity_id),
  }
}

function mapAiTurn(raw: RawAiTurnResponse): AiTurnResponse {
  return {
    conversationId: raw.conversationId,
    content: raw.content,
    citations: raw.citations.map(mapAiCitation),
    toolRuns: raw.toolRuns.map((run) => ({
      toolRunId: run.tool_run_id,
      providerCallId: run.provider_call_id,
      tool: run.tool,
      arguments: run.arguments,
      outcome: run.outcome,
      citations: run.citations.map(mapAiCitation),
      draftId: run.draft_id ?? undefined,
    })),
    drafts: raw.drafts,
    trace: {
      providerId: raw.trace.providerId,
      model: raw.trace.model,
      usage: {
        providerCalls: raw.trace.usage.provider_calls,
        toolCalls: raw.trace.usage.tool_calls,
        inputTokens: raw.trace.usage.input_tokens,
        outputTokens: raw.trace.usage.output_tokens,
        totalTokens: raw.trace.usage.total_tokens,
      },
      context: {
        estimatedInputTokens: raw.trace.context?.estimatedInputTokens ?? 0,
        retainedHistoryTurns: raw.trace.context?.retainedHistoryTurns,
        maxInputTokens: raw.trace.context?.maxInputTokens,
        packedInputTokens: raw.trace.context?.packedInputTokens,
        unpackedInputTokens: raw.trace.context?.unpackedInputTokens,
        inputTokenCountIsEstimate: raw.trace.context?.inputTokenCountIsEstimate ?? false,
        contextTrimmed: raw.trace.context?.contextTrimmed ?? false,
        trimmedHistoryTurns: raw.trace.context?.trimmedHistoryTurns ?? 0,
        trimReasons: raw.trace.context?.trimReasons ?? [],
      },
      stages: raw.trace.modelCalls?.map((call) => ({
        profileId: call.modelProfileId,
        profileVersion: call.modelProfileVersion,
        purpose: call.purpose,
        modelId: call.model,
        inputTokens: call.usage.input_tokens,
        outputTokens: call.usage.output_tokens,
        totalTokens: call.usage.total_tokens,
      })) ?? [],
      imageEvidence: raw.trace.imageEvidence?.map((evidence, displayOrder) => ({
        imageId: evidence.imageId,
        sha256: evidence.sanitizedSha256,
        displayOrder,
      })) ?? [],
    },
    incompleteReason: raw.incompleteReason ?? undefined,
    autonomy: raw.autonomy ?? defaultAiAutonomy(),
  }
}

function mapAiConversationDetail(raw: RawAiConversationDetail): AiConversationDetail {
  return {
    conversation: mapAiConversationSummary(raw.conversation),
    messages: raw.messages.map((message) => ({
      id: message.id,
      sequence: message.sequence,
      role: message.role,
      content: message.content,
      sourceRefs: (message.sourceRefs ?? message.source_refs ?? []).map((source) => ({
        sourceId: source.sourceId ?? source.source_id ?? '',
        sourceRevision: source.sourceRevision ?? source.source_revision ?? 0,
        fileName: source.fileName ?? source.file_name ?? '',
        mediaType: source.mediaType ?? source.media_type ?? undefined,
        sizeBytes: source.sizeBytes ?? source.size_bytes ?? 0,
      })),
      response: message.response ? mapAiTurn(message.response) : undefined,
      createdAt: message.createdAt,
    })),
  }
}

function mapAiConversationSummary(raw: RawAiConversationSummary): AiConversationSummary {
  return {
    id: raw.id,
    projectId: raw.projectId ?? raw.project_id ?? undefined,
    title: raw.title,
    pinnedAt: raw.pinnedAt ?? raw.pinned_at ?? undefined,
    archivedAt: raw.archivedAt ?? raw.archived_at ?? undefined,
    modelProfileId: raw.modelProfileId ?? raw.model_profile_id ?? undefined,
    modelProfileVersion: raw.modelProfileVersion ?? raw.model_profile_version ?? undefined,
    modelProfileName: raw.modelProfileName ?? raw.model_profile_name ?? undefined,
    modelId: raw.modelId ?? raw.model_id ?? undefined,
    readOnly: raw.readOnly ?? raw.read_only ?? false,
    readOnlyReason: raw.readOnlyReason ?? raw.read_only_reason ?? undefined,
    createdAt: raw.createdAt ?? raw.created_at ?? '',
    updatedAt: raw.updatedAt ?? raw.updated_at ?? '',
    revision: raw.revision,
  }
}

function mapAiSourceStatus(status: string): AiSource['status'] {
  if (status === 'staged'
    || status === 'ready'
    || status === 'archived'
    || status === 'failed'
    || status === 'expired') {
    return status
  }
  throw new GatewayError('服务端返回了无法识别的 AI 来源状态', 'invalid_ai_source_status')
}

function mapAiSource(raw: RawAiSource): AiSource {
  return {
    id: raw.id,
    conversationId: raw.conversationId ?? raw.conversation_id ?? undefined,
    projectId: raw.projectId ?? raw.project_id ?? undefined,
    fileName: raw.fileName ?? raw.file_name ?? '未命名文件',
    mediaType: raw.mediaType ?? raw.media_type ?? 'application/octet-stream',
    sizeBytes: raw.sizeBytes ?? raw.size_bytes ?? 0,
    status: mapAiSourceStatus(raw.status),
    revision: raw.revision,
    createdAt: raw.createdAt ?? raw.created_at ?? '',
    expiresAt: raw.expiresAt ?? raw.expires_at ?? '',
  }
}

function mapAuthUser(raw: RawAuthUser): AuthUser {
  return {
    id: raw.id,
    labId: raw.lab_id,
    email: raw.email ?? undefined,
    displayName: raw.display_name,
    labRoles: raw.lab_roles,
    projectRoles: raw.project_roles.map((grant) => ({
      projectId: grant.project_id,
      role: grant.role,
    })),
    aiScopes: raw.ai_scopes,
    authentication: raw.authentication,
    mustChangePassword: raw.must_change_password ?? false,
    isEnvironmentRoot: raw.is_environment_root ?? false,
  }
}

function redirectToPasswordChange() {
  if (typeof window === 'undefined') return
  const current = window.location.hash.slice(1) || '/'
  if (current.startsWith('/change-password')) return
  const redirect = current.startsWith('/') && !current.startsWith('//') ? current : '/'
  window.location.hash = `/change-password?redirect=${encodeURIComponent(redirect)}`
}

function redirectToRemoteLogin() {
  if (typeof window === 'undefined') return
  const current = window.location.hash.slice(1) || '/'
  if (current.startsWith('/login')) return
  const redirect = current.startsWith('/') && !current.startsWith('//') ? current : '/'
  window.location.hash = `/login?redirect=${encodeURIComponent(redirect)}`
}

function mapAnimalStatus(status: RawAnimal['current_status']): Animal['status'] {
  if (status === 'in_experiment' || status === 'sampled') return 'experiment'
  if (status === 'deceased' || status === 'euthanized' || status === 'lost' || status === 'archived') return 'archived'
  return 'active'
}

function mapAnimalOverview(raw: RawAnimalOverview): Animal {
  const animal = mapAnimal(raw.animal)
  animal.genotype = raw.genotype
  animal.projectRefs = raw.projects.map(({ id, name }) => ({ id, name }))
  animal.projectNames = animal.projectRefs.map((project) => project.name)
  animal.weight = raw.latest_weight?.value
  animal.weightUnit = raw.latest_weight?.unit
  animal.weightStatus = raw.latest_weight?.status
  return animal
}

function mapDetailSample(raw: RawDetailSample): AnimalSample {
  return {
    id: raw.id,
    projectId: raw.project_id,
    experimentId: raw.experiment_id ?? undefined,
    sampleType: raw.sample_type,
    quantity: raw.quantity ?? undefined,
    unit: raw.unit ?? undefined,
    location: raw.location ?? undefined,
    collectedAt: raw.collected_at,
    revision: raw.revision,
  }
}

function mapAnimalDetail(
  raw: RawAnimalDetail,
  cageNames: ReadonlyMap<string, string>,
): AnimalDetail {
  return {
    timeline: raw.events.map((event) => mapTimelineEvent(event, cageNames)),
    experiments: raw.experiments.map((record) => ({
      projectId: record.project.id,
      projectName: record.project.name,
      experimentId: record.experiment.id,
      experimentName: record.experiment.name,
      experimentStatus: record.experiment.status,
      cohortId: record.cohort?.id,
      cohortName: record.cohort?.name,
      participationId: record.participation.id,
      participationStatus: record.participation.status,
      enrolledAt: record.participation.enrolled_at,
      exitedAt: record.participation.exited_at ?? undefined,
      revision: record.participation.revision,
    })),
    measurements: raw.measurements.map((measurement) => ({
      id: measurement.id,
      projectId: measurement.project_id,
      experimentId: measurement.experiment_id ?? undefined,
      key: measurement.key,
      label: measurement.label,
      value: measurement.value,
      unit: measurement.unit ?? undefined,
      measuredAt: measurement.measured_at,
      status: measurement.status,
      revision: measurement.revision,
    })),
    pedigree: raw.pedigree.map((relation) => ({
      id: relation.id,
      direction: relation.direction,
      parentType: relation.parent_type,
      relatedAnimal: {
        id: relation.related_animal.id,
        code: relation.related_animal.display_id,
        sex: relation.related_animal.sex,
        strain: relation.related_animal.strain ?? undefined,
        status: mapAnimalStatus(relation.related_animal.current_status),
      },
      revision: relation.revision,
    })),
    samples: raw.samples.map(mapDetailSample),
    attachments: raw.attachments.map((attachment) => ({
      id: attachment.id,
      projectId: attachment.project_id ?? undefined,
      entityType: attachment.entity_type,
      entityId: attachment.entity_id,
      fileName: attachment.file_name,
      mediaType: attachment.media_type ?? undefined,
      sizeBytes: attachment.size_bytes,
      sha256: attachment.sha256,
      version: attachment.version,
      contentHref: attachment.content_href,
      createdAt: attachment.created_at,
    })),
    auditVisible: raw.audit_visible,
    audits: raw.audits.map((audit) => ({
      id: audit.id,
      action: audit.action,
      actor: audit.actor,
      source: audit.source,
      reason: audit.reason ?? undefined,
      occurredAt: audit.occurred_at,
      revision: audit.revision ?? undefined,
    })),
    provenance: raw.provenance.map((entry) => ({
      id: entry.id,
      source: entry.source,
      actor: entry.actor ?? undefined,
      recordedAt: entry.recorded_at,
      requestId: entry.request_id ?? undefined,
    })),
  }
}

function mapGeneLocus(raw: RawGeneLocus): GeneLocus {
  return {
    id: raw.id,
    symbol: raw.symbol,
    description: raw.description ?? undefined,
    archivedAt: raw.meta.deleted_at ?? undefined,
    revision: raw.meta.revision,
  }
}

function mapAllele(raw: RawAllele): GeneAllele {
  return {
    id: raw.id,
    locusId: raw.locus_id,
    symbol: raw.symbol,
    description: raw.description ?? undefined,
    isWildType: raw.is_wild_type,
    archivedAt: raw.meta.deleted_at ?? undefined,
    revision: raw.meta.revision,
  }
}

function mapGenotype(raw: RawGenotype): AnimalGenotype {
  return {
    id: raw.id,
    animalId: raw.animal_id,
    locusId: raw.locus_id,
    allele1Id: raw.allele_1_id ?? undefined,
    allele2Id: raw.allele_2_id ?? undefined,
    assessedAt: raw.assessed_at ?? undefined,
    revision: raw.meta.revision,
  }
}

function mapGenotypeDefinition(raw: RawGenotypeDefinition): GenotypeDefinition {
  return {
    id: raw.id,
    name: raw.name,
    description: raw.description ?? undefined,
    components: raw.components
      .slice()
      .sort((left, right) => left.display_order - right.display_order)
      .map((component) => ({
        id: component.id,
        genotypeDefinitionId: component.genotype_definition_id,
        locusId: component.locus_id,
        allele1Id: component.allele_1_id,
        allele2Id: component.allele_2_id ?? undefined,
        mode: component.mode,
        displayOrder: component.display_order,
        revision: component.meta.revision,
      })),
    revision: raw.meta.revision,
    createdAt: raw.meta.created_at,
    updatedAt: raw.meta.updated_at,
    archivedAt: raw.meta.deleted_at ?? undefined,
  }
}

function mapGenotypingRecord(raw: RawGenotypingRecord): GenotypingRecord {
  return {
    id: raw.id,
    projectId: raw.project_id ?? undefined,
    animalId: raw.animal_id,
    genotypeDefinitionId: raw.genotype_definition_id,
    state: raw.state,
    assessedAt: raw.assessed_at ?? undefined,
    method: raw.method ?? undefined,
    notes: raw.notes ?? undefined,
    supersedesRecordId: raw.supersedes_record_id ?? undefined,
    voidedAt: raw.voided_at ?? undefined,
    voidReason: raw.void_reason ?? undefined,
    revision: raw.meta.revision,
    createdAt: raw.meta.created_at,
    updatedAt: raw.meta.updated_at,
  }
}

function mapGenotypingBatch(raw: RawGenotypingBatch): GenotypingBatch {
  return {
    id: raw.id,
    projectId: raw.project_id ?? undefined,
    batchNumber: raw.batch_number,
    genotypeDefinitionId: raw.genotype_definition_id,
    assessedAt: raw.assessed_at,
    method: raw.method ?? undefined,
    notes: raw.notes ?? undefined,
    status: raw.status,
    createdBy: raw.created_by ?? undefined,
    sourceAttachmentId: raw.source_attachment_id ?? undefined,
    previewHash: raw.preview_hash ?? undefined,
    previewRowCount: raw.preview_row_count ?? undefined,
    committedAt: raw.committed_at ?? undefined,
    cancelledAt: raw.cancelled_at ?? undefined,
    cancelReason: raw.cancel_reason ?? undefined,
    revision: raw.meta.revision,
    createdAt: raw.meta.created_at,
    updatedAt: raw.meta.updated_at,
  }
}

function mapGenotypingImportPreview(raw: RawGenotypingImportPreview): GenotypingImportPreview {
  return {
    totalRows: raw.total_rows,
    acceptedRows: raw.accepted_rows.map((row) => ({
      sourceRow: row.source_row,
      animalId: row.animal_id,
      displayId: row.display_id,
      state: row.state,
      notes: row.notes ?? undefined,
    })),
    issues: raw.issues.map((issue) => ({
      row: issue.row ?? undefined,
      field: issue.field ?? undefined,
      severity: issue.severity,
      code: issue.code,
      message: issue.message,
    })),
    previewHash: raw.preview_hash,
  }
}

function mapGenotypingBatchPreviewResult(
  raw: RawGenotypingBatchPreviewResult,
): GenotypingBatchPreviewResult {
  return { batch: mapGenotypingBatch(raw.batch), preview: mapGenotypingImportPreview(raw.preview) }
}

function mapGenotypingBatchDetail(raw: RawGenotypingBatchDetail): GenotypingBatchDetail {
  return { batch: mapGenotypingBatch(raw.batch), records: raw.records.map(mapGenotypingRecord) }
}

function mapGenotypingBatchReceipt(raw: RawGenotypingBatchReceipt): GenotypingBatchReceipt {
  return { batch: mapGenotypingBatch(raw.batch), records: raw.records.map(mapGenotypingRecord) }
}

function mapGeneticsReferenceCounts(raw: RawGeneticsReferenceCounts): GeneticsReferenceCounts {
  return {
    activeGenotypeDefinitions: raw.active_genotype_definitions,
    genotypeDefinitions: raw.genotype_definitions,
    genotypingRecords: raw.genotyping_records,
    breedingLines: raw.breeding_lines,
  }
}

function mapBreedingLine(raw: RawBreedingLine): BreedingLine {
  return {
    id: raw.id,
    name: raw.name,
    description: raw.description ?? undefined,
    genotypeDefinitionIds: raw.genotype_definition_ids,
    revision: raw.meta.revision,
    createdAt: raw.meta.created_at,
  }
}

function mapColony(raw: RawColony): Colony {
  return {
    id: raw.id,
    breedingLineId: raw.breeding_line_id,
    name: raw.name,
    description: raw.description ?? undefined,
    revision: raw.meta.revision,
    createdAt: raw.meta.created_at,
  }
}

function mapBreedingPair(raw: RawBreedingPair): BreedingPair {
  return {
    id: raw.id,
    colonyId: raw.colony_id,
    name: raw.name,
    status: raw.status,
    startedAt: raw.started_at,
    endedAt: raw.ended_at ?? undefined,
    members: raw.members.map((member) => ({
      id: member.id,
      breedingPairId: member.breeding_pair_id,
      animalId: member.animal_id,
      role: member.role,
      joinedAt: member.joined_at,
      leftAt: member.left_at ?? undefined,
      revision: member.meta.revision,
    })),
    revision: raw.meta.revision,
    createdAt: raw.meta.created_at,
  }
}

function mapMatingEvent(raw: RawMatingEvent): MatingEvent {
  return {
    id: raw.id,
    breedingPairId: raw.breeding_pair_id,
    maleAnimalId: raw.male_animal_id,
    femaleAnimalId: raw.female_animal_id,
    occurredAt: raw.occurred_at,
    notes: raw.notes ?? undefined,
    revision: raw.meta.revision,
  }
}

function mapLitter(raw: RawLitter): Litter {
  return {
    id: raw.id,
    matingEventId: raw.mating_event_id,
    bornOn: raw.born_on,
    sizeTotal: raw.size_total,
    sizeAlive: raw.size_alive,
    notes: raw.notes ?? undefined,
    revision: raw.meta.revision,
  }
}

function mapAnimalDraft(raw: RawAnimalDraft): AnimalDraft {
  return {
    id: raw.id,
    litterId: raw.litter_id,
    temporaryLabel: raw.temporary_label,
    sex: raw.sex,
    birthDate: raw.birth_date,
    status: raw.status,
    registeredAnimalId: raw.registered_animal_id ?? undefined,
    revision: raw.meta.revision,
  }
}

function mapLocusPrediction(raw: RawLocusPrediction): LocusPrediction {
  return {
    locusId: raw.locus_id,
    outcomes: raw.outcomes.map((outcome) => ({
      paternalAlleleId: outcome.paternal_allele_id ?? undefined,
      maternalAlleleId: outcome.maternal_allele_id ?? undefined,
      probability: outcome.probability,
    })),
  }
}

function mapExperimentEvent(raw: RawExperimentEvent): ExperimentEvent {
  return {
    id: raw.id,
    projectId: raw.project_id,
    experimentId: raw.experiment_id,
    eventKey: raw.event_key,
    label: raw.label,
    occurredAt: raw.occurred_at,
    details: raw.details,
    revision: raw.meta.revision,
  }
}

function mapObservationDefinition(raw: RawObservationDefinition): ObservationDefinition {
  return {
    id: raw.id,
    projectId: raw.project_id,
    experimentId: raw.experiment_id,
    key: raw.key,
    label: raw.label,
    valueType: raw.value_type,
    unit: raw.unit ?? undefined,
    categories: raw.categories,
    policy: raw.policy,
    revision: raw.meta.revision,
  }
}

function mapObservation(raw: RawObservation): Observation {
  return {
    id: raw.id,
    projectId: raw.project_id,
    experimentId: raw.experiment_id,
    experimentEventId: raw.experiment_event_id,
    definitionId: raw.definition_id,
    subjectType: raw.subject_type,
    subjectId: raw.subject_id,
    context: raw.context,
    currentValueVersion: raw.current_value_version,
    revision: raw.meta.revision,
  }
}

function mapObservationValueRecord(raw: RawObservationValueRecord): ObservationValueRecord {
  return {
    id: raw.id,
    observationId: raw.observation_id,
    version: raw.version,
    value: raw.value,
    recordedAt: raw.recorded_at,
    recordedBy: raw.recorded_by ?? undefined,
    notes: raw.notes ?? undefined,
    revision: raw.meta.revision,
  }
}

function mapRecordedObservation(raw: RawRecordedObservation): RecordedObservation {
  return {
    observation: mapObservation(raw.observation),
    value: mapObservationValueRecord(raw.value),
  }
}

function mapAnimal(raw: RawAnimal): Animal {
  return {
    id: raw.id,
    code: raw.display_id,
    legacyCode: raw.legacy_id ?? undefined,
    sex: raw.sex,
    strain: raw.strain ?? '未设置',
    genotype: '待确认',
    birthDate: raw.birth_date ?? '',
    status: mapAnimalStatus(raw.current_status),
    cageId: raw.current_cage_id ?? null,
    projectNames: [],
    timeline: [],
  }
}

function mapTimelineEvent(raw: RawAnimalEvent, cages: ReadonlyMap<string, string>): TimelineEvent {
  const kind = raw.kind
  let type: TimelineEvent['type'] = 'note'
  let title = '记录'
  let detail = '动物记录已更新'
  switch (kind.type) {
    case 'born':
      type = 'birth'; title = '出生登记'; detail = `出生日期 ${String(kind.birth_date ?? '')}`; break
    case 'transferred': {
      type = 'transfer'; title = '转笼'
      const from = typeof kind.from_cage_id === 'string' ? (cages.get(kind.from_cage_id) ?? kind.from_cage_id) : '未分配'
      const to = typeof kind.to_cage_id === 'string' ? (cages.get(kind.to_cage_id) ?? kind.to_cage_id) : '未分配'
      detail = `${from} → ${to}`
      break
    }
    case 'genotyped': type = 'genotype'; title = '基因型记录'; detail = '已更新基因型'; break
    case 'experiment_enrolled':
    case 'procedure_performed': type = 'experiment'; title = '实验记录'; detail = '已关联实验过程'; break
    case 'experiment_participation_ended':
      type = 'experiment'
      title = kind.status === 'completed' ? '实验参与完成' : '退出实验'
      detail = kind.status === 'completed' ? '动物已完成本次实验参与' : '动物已退出本次实验'
      break
    case 'measurement_recorded': type = 'measurement'; title = '记录测量'; detail = '已关联测量数据'; break
    case 'sample_collected': type = 'sampling'; title = '采集样本'; detail = '已关联采样记录'; break
    case 'status_changed': title = '状态变更'; detail = `${String(kind.from ?? '')} → ${String(kind.to ?? '')}`; break
    case 'registered': title = '登记动物'; detail = '创建动物档案'; break
    case 'note': title = '备注'; detail = String(kind.body ?? ''); break
  }
  return {
    id: raw.id,
    at: raw.occurred_at,
    type,
    title,
    detail: raw.notes ?? detail,
    operator: raw.recorded_by ? '实验室用户' : 'MuriArc',
  }
}

function mapCages(cages: RawCage[], animals: RawAnimal[]): Cage[] {
  // Project membership has already been applied to both inputs. Never infer
  // residents from global state or reuse an index across requests.
  const byId = new Map<string, Cage>()
  const mixedStrains = new Map<string, Set<string>>()
  const result = cages.map((raw): Cage => {
    const cage: Cage = {
      id: raw.id,
      code: raw.display_id,
      room: raw.section,
      rack: raw.location ?? '未设置',
      capacity: raw.capacity,
      animalIds: [],
      status: 'empty',
      summary: '',
    }
    byId.set(cage.id, cage)
    return cage
  })
  for (const animal of animals) {
    if (!animal.current_cage_id) continue
    const cage = byId.get(animal.current_cage_id)
    if (!cage) continue
    cage.animalIds.push(animal.id)
    if (!animal.strain || animal.strain === cage.summary) continue
    if (!cage.summary) {
      cage.summary = animal.strain
    } else {
      let strains = mixedStrains.get(cage.id)
      if (!strains) {
        strains = new Set([cage.summary])
        mixedStrains.set(cage.id, strains)
      }
      strains.add(animal.strain)
    }
  }
  for (const cage of result) {
    const count = cage.animalIds.length
    cage.status = !count ? 'empty' : count > cage.capacity ? 'attention' : 'normal'
    const strains = mixedStrains.get(cage.id)
    if (strains) cage.summary = [...strains].join(' · ')
    if (!cage.summary) cage.summary = count ? `${count} 只动物` : '空笼'
  }
  return result
}

function mapProjectAnimalAssignment(
  raw: RawProjectAnimalAssignment,
): ProjectAnimalAssignment {
  return {
    id: raw.id,
    projectId: raw.project_id,
    animalId: raw.animal_id,
    assignedBy: raw.assigned_by ?? undefined,
    reason: raw.reason ?? undefined,
    assignedAt: raw.meta.created_at,
    revision: raw.meta.revision,
  }
}

function mapTemplate(raw: RawTemplate): ExperimentTemplateSummary {
  return { id: raw.id, name: raw.name, version: raw.version }
}

function mapCohort(raw: RawCohort): Cohort {
  return {
    id: raw.id,
    experimentId: raw.experiment_id,
    name: raw.name,
    description: raw.description ?? undefined,
  }
}

function mapParticipation(raw: RawParticipation): Participation {
  return {
    id: raw.id,
    experimentId: raw.experiment_id,
    animalId: raw.animal_id,
    cohortId: raw.cohort_id ?? undefined,
    status: raw.status,
    enrolledAt: raw.enrolled_at,
    exitedAt: raw.exited_at ?? undefined,
    genotypeSnapshot: (raw.genotype_snapshot ?? []).map((entry) => ({
      genotypingRecordId: entry.genotyping_record_id,
      genotypeDefinitionId: entry.genotype_definition_id,
      state: entry.state,
      assessedAt: entry.assessed_at ?? undefined,
    })),
    revision: raw.meta.revision,
  }
}

function mapProcedure(raw: RawProcedure): Procedure {
  return {
    id: raw.id,
    experimentId: raw.experiment_id,
    animalId: raw.animal_id ?? undefined,
    name: raw.name,
    scheduledAt: raw.scheduled_at ?? undefined,
    performedAt: raw.performed_at ?? undefined,
    status: raw.status,
    details: raw.details,
  }
}

function mapExperiment(raw: RawExperiment, project: string): Experiment {
  const status: Experiment['status'] = raw.status === 'active'
    ? 'active'
    : raw.status === 'completed'
      ? 'completed'
      : raw.status === 'cancelled' || raw.status === 'archived'
        ? 'cancelled'
        : 'draft'
  return {
    id: raw.id,
    projectId: raw.project_id,
    code: `EXP-${raw.id.slice(0, 8).toUpperCase()}`,
    name: raw.name,
    project,
    status,
    startDate: raw.starts_at?.slice(0, 10) ?? '',
    animalCount: raw.animal_count ?? 0,
    completedSteps: raw.completed_steps ?? 0,
    plannedSteps: raw.planned_steps ?? 0,
    totalSteps: raw.total_steps ?? 0,
    groups: (raw.groups ?? []).map((group, index) => ({
      ...group, color: ['#7398bd', '#009ca6', '#ef9f27', '#8d9c65'][index % 4],
    })),
    revision: raw.meta.revision,
  }
}

function mapJob(raw: RawJob): DataJob {
  const progress = raw.progress_total && raw.progress_total > 0
    ? Math.round(raw.progress_current / raw.progress_total * 100)
    : raw.status === 'completed' ? 100 : 0
  const kind = raw.kind === 'bulk_operation' ? 'import' : raw.kind
  const kindName = kind === 'import' ? '导入任务' : kind === 'export' ? '导出任务' : '快照任务'
  return {
    id: raw.id,
    name: `${kindName} ${raw.id.slice(0, 8)}`,
    kind,
    status: raw.status === 'completed' ? 'completed'
      : raw.status === 'awaiting_confirmation' ? 'needs-review'
        : raw.status === 'queued' ? 'queued'
          : raw.status === 'failed' ? 'failed'
            : raw.status === 'cancelled' ? 'cancelled' : 'running',
    progress,
    createdAt: new Date(raw.created_at).toLocaleString('zh-CN'),
    detail: raw.status === 'failed' ? '任务执行失败，请查看报告'
      : raw.status === 'cancelled' ? '任务已取消'
        : raw.result_available ? '任务已生成结果' : '任务处理中',
  }
}

function attachmentScopeQuery(scope: AttachmentScope): URLSearchParams {
  const query = new URLSearchParams({
    entity_type: scope.entityType,
    entity_id: scope.entityId,
  })
  if (scope.projectId) query.set('project_id', scope.projectId)
  return query
}

function mapAttachment(raw: RawAttachment): AttachmentMetadata {
  return {
    id: raw.id,
    projectId: raw.project_id ?? undefined,
    entityType: raw.entity_type,
    entityId: raw.entity_id,
    fileName: raw.file_name,
    mediaType: raw.media_type ?? undefined,
    sizeBytes: raw.size_bytes,
    sha256: raw.sha256,
    version: raw.version,
    revision: raw.meta.revision ?? raw.version,
    contentHref: raw.content_href,
    previewSupported: raw.preview_supported,
    previewHref: raw.preview_href ?? undefined,
    previewReason: raw.preview_reason ?? undefined,
    createdAt: raw.meta.created_at,
  }
}

function valueRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function stringField(
  value: Record<string, unknown>,
  camelCase: string,
  snakeCase: string,
): string {
  const field = value[camelCase] ?? value[snakeCase]
  return typeof field === 'string' ? field : ''
}

function numberField(
  value: Record<string, unknown>,
  camelCase: string,
  snakeCase: string,
): number {
  const field = value[camelCase] ?? value[snakeCase]
  return typeof field === 'number' ? field : 0
}

function mapAiExtraction(raw: unknown): AiExtractionRecord {
  const entry = valueRecord(raw)
  const items = Array.isArray(entry.candidates)
    ? entry.candidates
    : Array.isArray(entry.items) ? entry.items : []
  const candidates = items.map((candidate, itemIndex): AiExtractionCandidate => {
    const item = valueRecord(candidate)
    const storedValue = valueRecord(item.value)
    const normalizedValue = typeof storedValue.type === 'string'
      ? item.value
      : storedValue.value
    return {
      itemIndex: typeof item.itemIndex === 'number'
        ? item.itemIndex
        : typeof item.item_index === 'number' ? item.item_index : itemIndex,
      confidence: typeof item.confidence === 'number' ? item.confidence : 0,
      selected: item.selected !== false,
      sourceLabel: typeof (item.sourceLabel ?? item.source_label) === 'string'
        ? String(item.sourceLabel ?? item.source_label)
        : undefined,
      value: normalizedValue as ObservationValueData,
      notes: typeof storedValue.notes === 'string' ? storedValue.notes : undefined,
    }
  })

  const storedCell = valueRecord(entry.currentDataCell ?? entry.current_data_cell)
  const firstObservation = valueRecord(valueRecord(items[0]).observation)
  const definitionId = stringField(storedCell, 'definitionId', 'definition_id')
    || stringField(firstObservation, 'definitionId', 'definition_id')
  const subjectType = stringField(storedCell, 'subjectType', 'subject_type')
    || stringField(firstObservation, 'subjectType', 'subject_type')
  const subjectId = stringField(storedCell, 'subjectId', 'subject_id')
    || stringField(firstObservation, 'subjectId', 'subject_id')
  const currentDataCell = definitionId && subjectType && subjectId
    ? {
        definitionId,
        subjectType: subjectType as ObservationSubjectType,
        subjectId,
      }
    : undefined

  const storedEvidence = Array.isArray(entry.evidence) ? entry.evidence : []
  const evidence = storedEvidence.map((rawEvidence): AiExtractionEvidence => {
    const item = valueRecord(rawEvidence)
    return {
      displayOrder: numberField(item, 'displayOrder', 'display_order'),
      privateImageId: stringField(item, 'privateImageId', 'private_image_id'),
      privateAttachmentId: stringField(item, 'privateAttachmentId', 'private_attachment_id'),
      promotedAttachmentId: stringField(item, 'promotedAttachmentId', 'promoted_attachment_id')
        || undefined,
      originalSha256: stringField(item, 'originalSha256', 'original_sha256'),
      sanitizedSha256: stringField(item, 'sanitizedSha256', 'sanitized_sha256'),
    }
  })
  const storedTrace = valueRecord(entry.modelTrace ?? entry.model_trace)
  const profileId = stringField(storedTrace, 'profileId', 'profile_id')
  const modelTrace = profileId
    ? {
        profileId,
        profileVersion: numberField(storedTrace, 'profileVersion', 'profile_version'),
        purpose: stringField(storedTrace, 'purpose', 'purpose'),
        inputTokens: numberField(storedTrace, 'inputTokens', 'input_tokens'),
        outputTokens: numberField(storedTrace, 'outputTokens', 'output_tokens'),
        totalTokens: numberField(storedTrace, 'totalTokens', 'total_tokens'),
        providerRequestId:
          stringField(storedTrace, 'providerRequestId', 'provider_request_id') || undefined,
        trace: valueRecord(storedTrace.trace),
      }
    : undefined
  const meta = valueRecord(entry.meta)
  return {
    id: stringField(entry, 'id', 'id'),
    projectId: stringField(entry, 'projectId', 'project_id'),
    experimentId: stringField(entry, 'experimentId', 'experiment_id'),
    experimentEventId: stringField(entry, 'experimentEventId', 'experiment_event_id'),
    currentDataCell,
    status: stringField(entry, 'status', 'status'),
    candidates,
    evidence,
    modelTrace,
    revision: typeof entry.revision === 'number'
      ? entry.revision
      : typeof meta.revision === 'number' ? meta.revision : 0,
  }
}

function mapAppliedAiExtraction(raw: unknown): AppliedAiExtraction {
  const entry = valueRecord(raw)
  const observations = Array.isArray(entry.observations)
    ? entry.observations.map((item) => mapObservation(item as RawObservation))
    : []
  const attachments = Array.isArray(entry.attachments)
    ? entry.attachments.map((rawAttachment) => {
        const item = valueRecord(rawAttachment)
        return {
          id: stringField(item, 'id', 'id'),
          fileName: stringField(item, 'fileName', 'file_name'),
          sha256: stringField(item, 'sha256', 'sha256'),
          mediaType: stringField(item, 'mediaType', 'media_type') || undefined,
        }
      })
    : []
  const links = Array.isArray(entry.links)
    ? entry.links.map((rawLink) => {
        const item = valueRecord(rawLink)
        return {
          id: stringField(item, 'id', 'id'),
          attachmentId: stringField(item, 'attachmentId', 'attachment_id'),
          targetType: stringField(item, 'targetType', 'target_type'),
          targetId: stringField(item, 'targetId', 'target_id'),
          projectId: stringField(item, 'projectId', 'project_id'),
        }
      })
    : []
  return {
    draft: mapAiExtraction(entry.draft),
    observations,
    attachments,
    links,
  }
}


function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window)
}

export { DemoGateway }

export function createGateway(selection?: GatewaySelection): MuriArcGateway {
  const selected = selection ?? import.meta.env.VITE_MURIARC_GATEWAY
  if (selected === 'demo') {
    // Build-time literal: production builds without the demo gateway drop it entirely.
    if (__MURIARC_DEMO_GATEWAY__) return new DemoGateway()
    throw new Error('演示 Gateway 仅在开发模式或 VITE_MURIARC_GATEWAY=demo 构建中可用')
  }
  if (selected === 'remote') return new RemoteHttpGateway()
  if (selected === 'local' || (!selected && isTauriRuntime())) return new LocalTauriGateway()
  if (!selected && __MURIARC_DEMO_GATEWAY__ && import.meta.env.DEV) return new DemoGateway()
  throw new Error('必须为 MuriArc Web 构建显式设置 VITE_MURIARC_GATEWAY=remote')
}

export const gateway = createGateway()
