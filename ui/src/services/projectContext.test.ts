import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthSession, ProjectRole } from '@/domain/models'
import {
  availableProjects,
  canAdministerAi,
  canExportData,
  canImportData,
  canManageBreeding,
  canManageMembers,
  canWriteAnimal,
  canWriteExperiment,
  clearProjectContext,
  currentProjectId,
  hasLabRegistryAccess,
  initializeProjectContext,
  setCurrentProject,
} from './projectContext'

function projectSession(role: ProjectRole, userId = `user-${role}`): AuthSession {
  return {
    user: {
      id: userId,
      labId: 'lab-1',
      displayName: role,
      labRoles: [],
      projectRoles: [
        { projectId: 'project-1', role },
        { projectId: 'project-2', role },
      ],
      authentication: 'session', mustChangePassword: false, isEnvironmentRoot: false,
    },
    csrfAvailable: true,
  }
}

const projects = [
  { id: 'project-1', name: 'Project one' },
  { id: 'project-2', name: 'Project two' },
]

describe('current Project context', () => {
  beforeEach(() => {
    clearProjectContext()
    sessionStorage.clear()
  })

  it('does not publish a cleared load or drop the replacement single-flight request', async () => {
    const session = projectSession('viewer')
    let finishOld!: (list: typeof projects) => void
    let finishNew!: (list: typeof projects) => void
    const old = initializeProjectContext(session, () => new Promise((resolve) => { finishOld = resolve }))
    clearProjectContext()
    const reload = initializeProjectContext(session, () => new Promise((resolve) => { finishNew = resolve }))

    finishOld([projects[0]])
    await old
    expect(availableProjects.value).toEqual([])
    expect(currentProjectId.value).toBeUndefined()

    const extraLoad = vi.fn(async () => projects)
    const joined = initializeProjectContext(session, extraLoad)
    finishNew([projects[1]])
    await Promise.all([reload, joined])
    await initializeProjectContext(session, extraLoad)
    expect(extraLoad).not.toHaveBeenCalled()
    expect(availableProjects.value).toEqual([projects[1]])
    expect(currentProjectId.value).toBe('project-2')
  })

  it('retries a failed load without letting an earlier rejection evict the current cache', async () => {
    const session = projectSession('editor')
    let rejectOld!: (reason: Error) => void
    const old = initializeProjectContext(session, () => new Promise((_, reject) => { rejectOld = reject }))
    clearProjectContext()
    await expect(initializeProjectContext(session, async () => { throw new Error('offline') }))
      .rejects.toThrow('offline')
    let finishRetry!: (list: typeof projects) => void
    const retry = initializeProjectContext(session, () => new Promise((resolve) => { finishRetry = resolve }))
    rejectOld(new Error('old request failed'))
    await expect(old).resolves.toBe(false)

    const unused = vi.fn(async () => projects)
    const joined = initializeProjectContext(session, unused)
    finishRetry(projects)
    await Promise.all([retry, joined])
    expect(unused).not.toHaveBeenCalled()
    expect(availableProjects.value).toEqual(projects)
  })

  it('requires a Project Viewer to remain in an allowed project without bulk export', async () => {
    const session = projectSession('viewer')
    await initializeProjectContext(session, async () => projects)

    expect(currentProjectId.value).toBe('project-1')
    expect(hasLabRegistryAccess(session)).toBe(false)
    expect(canExportData(session)).toBe(false)
    expect(canImportData(session)).toBe(false)
    expect(canWriteAnimal(session)).toBe(false)
    expect(canManageBreeding(session)).toBe(false)
    expect(canWriteExperiment(session)).toBe(false)
    expect(() => setCurrentProject()).toThrow('必须选择一个科研项目')
  })

  it('restores an Editor project selection within the same browser session', async () => {
    const session = projectSession('editor')
    await initializeProjectContext(session, async () => projects)
    setCurrentProject('project-2')
    clearProjectContext()

    await initializeProjectContext(session, async () => projects)

    expect(currentProjectId.value).toBe('project-2')
    expect(canImportData(session)).toBe(true)
    expect(canWriteExperiment(session)).toBe(true)
    expect(canWriteAnimal(session)).toBe(false)
    expect(canManageBreeding(session)).toBe(false)
  })

  it('keeps a Lab operator in the lab Registry unless a project is selected', async () => {
    const session: AuthSession = {
      user: {
        id: 'manager-1',
        labId: 'lab-1',
        displayName: 'Manager',
        labRoles: ['animal_manager'],
        projectRoles: [],
        authentication: 'session', mustChangePassword: false, isEnvironmentRoot: false,
      },
      csrfAvailable: true,
    }
    await initializeProjectContext(session, async () => projects)

    expect(currentProjectId.value).toBeUndefined()
    expect(hasLabRegistryAccess(session)).toBe(true)
    expect(canManageBreeding(session)).toBe(true)
    setCurrentProject('project-2')
    expect(currentProjectId.value).toBe('project-2')
    setCurrentProject()
    expect(currentProjectId.value).toBeUndefined()
  })

  it('checks the assistant project independently from the navigation scope', () => {
    const session = projectSession('editor')
    session.user.projectRoles[1].role = 'viewer'
    currentProjectId.value = 'project-1'
    expect(canWriteExperiment(session)).toBe(true)
    expect(canWriteExperiment(session, 'project-2')).toBe(false)
    expect(canWriteExperiment(session, 'project-3')).toBe(false)
    expect(canManageBreeding(session)).toBe(false)
    expect(canWriteAnimal(session)).toBe(false)
  })

  it('lets an active Project Admin manage members without lab AI administration', async () => {
    const session = projectSession('project_admin')
    await initializeProjectContext(session, async () => projects)

    expect(canManageMembers(session)).toBe(true)
    expect(canAdministerAi(session)).toBe(false)
  })

  it('reserves member and AI administration for a Lab Admin outside project roles', async () => {
    const editor = projectSession('editor')
    await initializeProjectContext(editor, async () => projects)
    expect(canManageMembers(editor)).toBe(false)
    expect(canAdministerAi(editor)).toBe(false)

    const admin: AuthSession = {
      user: { ...editor.user, id: 'admin-1', labRoles: ['lab_admin'], projectRoles: [] },
      csrfAvailable: true,
    }
    expect(canManageMembers(admin)).toBe(true)
    expect(canAdministerAi(admin)).toBe(true)
  })
})
