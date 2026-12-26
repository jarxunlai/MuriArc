import type { AiWriteDraft } from './models'

export const AI_IMPORT_PREVIEW_ROW_LIMIT = 20

export function isBulkMeasurementDraft(draft: AiWriteDraft): boolean {
  return draft.kind === 'bulk_import' || draft.kind === 'bulk_measurement'
}

/**
 * Returns the reason an import cannot be approved, or undefined when the
 * persisted server preview is internally coherent for the selected project.
 *
 * The server remains authoritative and revalidates immediately before apply;
 * this is a fail-closed UI/composable guard against absent, stale, or malformed
 * approval projections.
 */
export function aiImportApprovalBlockReason(
  draft: AiWriteDraft,
  selectedProjectId?: string,
): string | undefined {
  if (!isBulkMeasurementDraft(draft)) return undefined

  const preview = draft.importPreview
  if (!preview) return '缺少正式导入预览，无法批准批量测量导入'
  if (preview.importKind !== 'measurement') return '该草稿不是受支持的批量测量导入'
  if (!preview.canConfirm) return '导入预览尚未通过服务端校验，无法批准'
  if (!selectedProjectId
    || draft.projectId !== selectedProjectId
    || preview.projectId !== selectedProjectId) {
    return '导入预览与当前科研项目不一致'
  }
  if (!preview.experimentId?.trim()) return '导入预览缺少目标实验'
  if (!preview.fileName?.trim() || !preview.sheetName?.trim()) {
    return '导入预览缺少文件或工作表信息'
  }
  if (preview.issues.some((issue) => issue.severity === 'error')) {
    return '导入预览仍包含错误，无法批准'
  }
  if (!Number.isInteger(preview.totalRows)
    || !Number.isInteger(preview.acceptedRows)
    || !Number.isInteger(preview.issueCount)
    || preview.totalRows < 0
    || preview.acceptedRows < 0
    || preview.acceptedRows > preview.totalRows
    || preview.issueCount < preview.issues.length
    || preview.previewRows.length > AI_IMPORT_PREVIEW_ROW_LIMIT
    || preview.previewRows.length > preview.acceptedRows
    || preview.previewRowsTruncated !== (preview.acceptedRows > preview.previewRows.length)
    || preview.issuesTruncated !== (preview.issueCount > preview.issues.length)) {
    return '导入预览统计不完整或不一致'
  }
  return undefined
}

export const managementDraftTitles: Record<string, string> = {
  animal_registration_draft: '登记小鼠并加入项目',
  animal_note_draft: '添加动物备注',
  experiment_draft: '创建实验草案',
  experiment_grouping_draft: '实验分组草案',
  breeding_pair_draft: '建立繁育配对',
}

export const draftDescriptions: Record<string, string> = {
  animal_registration_draft: '编号在本项目内唯一。确认后会登记为在养小鼠，初始笼位留空。',
  animal_note_draft: '只在当前项目时间线添加备注，动物状态和测量值保持不变。',
  experiment_draft: '签署后创建草案。动物纳入、实验操作和测量仍需另外记录。',
  experiment_grouping_draft: '签署后将创建以下实验组，并纳入列出的动物。请核对项目、实验和每只动物的编号。',
  breeding_pair_draft: '签署后会建立有效配对。交配、产仔和谱系事实仍需另外确认。',
}

const managementFields: Record<string, string> = {
  '/experiment': '实验', '/seed': '分组种子', '/excluded': '排除项', '/stratify_by': '分层依据', '/balance_by': '平衡指标',
  '/project': '项目', '/display_id': '动物编号', '/sex': '性别', '/strain': '品系',
  '/birth_date': '出生日期', '/assign_to_project': '加入项目', '/animal': '动物',
  '/template': '测量模板', '/note': '备注', '/name': '名称', '/description': '方案', '/starts_at': '计划开始',
  '/colony': '繁育群', '/male': '雄性', '/females': '雌性', '/started_at': '开始时间',
}

export function managementFieldLabel(path: string) {
  if (path.startsWith('/cohorts/')) return '实验组'
  return managementFields[path] ?? path
}

export function managementValue(path: string, value: unknown): string {
  if (Array.isArray(value)) return value.map(item => managementValue(path, item)).join('\n')
  if (value && typeof value === 'object') {
    const item = value as Record<string, unknown>
    if (path === '/excluded' && item.animal) {
      const reasons: Record<string, string> = {
        already_participates_in_experiment: '已纳入该实验', animal_status_not_enrollable: '状态不符合纳入要求',
        explicit_status_exclusion: '按指定状态排除', missing_requested_factor: '缺少分组所需信息',
      }
      return managementValue('/animal', item.animal) + ' · ' + (reasons[String(item.reason)] ?? String(item.reason))
    }
    if (path.startsWith('/cohorts/') && Array.isArray(item.animals) && typeof item.name === 'string') {
      const rows = item.animals.map(member => managementValue('/animal', member))
      return [item.name + ' · ' + rows.length + ' 只', ...rows].join('\n')
    }
    const label = item.display_id ?? item.name
    if (typeof label === 'string' && typeof item.id === 'string') {
      const version = path === '/template' && typeof item.version === 'number' ? ' · v' + item.version : ''
      return `${label}${version} · ${item.id}${item.revision ? ' · 版本 ' + item.revision : ''}`
    }
    return JSON.stringify(value)
  }
  if (path === '/balance_by' || path === '/stratify_by') {
    const factors: Record<string, string> = {
      sex: '性别', strain: '品系', current_status: '当前状态', age_days: '日龄', weight_grams: '最近体重（换算为 g，可能包含未签署值）',
    }
    return factors[String(value)] ?? String(value)
  }
  if (path === '/sex') return ({ male: '雄', female: '雌', unknown: '未知' } as Record<string, string>)[String(value)] ?? String(value)
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'string' && ['/started_at', '/starts_at'].includes(path)) {
    const date = new Date(value)
    if (Number.isFinite(date.getTime())) return date.toLocaleString('zh-CN', { timeZoneName: 'short' })
  }
  return String(value ?? '—')
}
