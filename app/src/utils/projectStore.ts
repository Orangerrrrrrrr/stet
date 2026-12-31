import {
  DraftDocument,
  ProjectWorkspace,
  SourceDoc,
} from '../adapters/types';
import { DEMO_CASES } from '../data/demoCases';

const PROJECTS_STORAGE_KEY = 'stet_v033_projects_state';

export interface PersistedWorkspaceState {
  projects: ProjectWorkspace[];
  activeProjectId: string;
}

export function createBlankDraft(
  title = '未命名稿件',
  content = '',
  demoCaseId?: string
): DraftDocument {
  const now = new Date().toISOString();
  return {
    id: `draft_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title,
    content,
    auditedDraftSnapshot: '',
    draftDirtySinceAudit: false,
    editorialNote: '',
    demoCaseId,
    sentences: [],
    leftCards: [],
    rightCard: null,
    resolutions: {},
    updatedAt: now,
  };
}

export function createDefaultDemoProject(): ProjectWorkspace {
  const now = new Date().toISOString();
  const mergedSources: SourceDoc[] = [];
  for (const dc of DEMO_CASES) {
    for (const s of dc.sources) {
      if (!mergedSources.some((existing) => existing.source_id === s.source_id)) {
        mergedSources.push({ ...s });
      }
    }
  }

  const drafts: DraftDocument[] = DEMO_CASES.map((dc) => ({
    id: `demo_draft_${dc.id}`,
    title: dc.title.replace(/[《》]/g, ''),
    content: dc.draft,
    auditedDraftSnapshot: '',
    draftDirtySinceAudit: false,
    editorialNote: dc.editorial_note_demo,
    demoCaseId: dc.id,
    sentences: [],
    leftCards: [],
    rightCard: null,
    resolutions: {},
    updatedAt: now,
  }));

  return {
    id: 'project_demo_default',
    name: '演示项目 · 深度报道样例',
    isDemoProject: true,
    sources: mergedSources,
    drafts,
    activeDraftId: drafts[0].id,
    activeSourceId: mergedSources[0]?.source_id ?? 'SRC_A',
    createdAt: now,
    updatedAt: now,
  };
}

export function createNewProject(name: string): ProjectWorkspace {
  const now = new Date().toISOString();
  const cleanName = name.trim() || '新建专题项目';
  const starterSource: SourceDoc = {
    source_id: 'SRC_A',
    title: '原始资料 A',
    content: '',
  };
  const starterDraft = createBlankDraft('未命名稿件 1');

  return {
    id: `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    isDemoProject: false,
    sources: [starterSource],
    drafts: [starterDraft],
    activeDraftId: starterDraft.id,
    activeSourceId: starterSource.source_id,
    createdAt: now,
    updatedAt: now,
  };
}

export function loadPersistedWorkspace(): PersistedWorkspaceState {
  try {
    const raw = localStorage.getItem(PROJECTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedWorkspaceState>;
      if (Array.isArray(parsed.projects) && parsed.projects.length > 0) {
        const validProjects = parsed.projects.filter(
          (p) => p && p.id && Array.isArray(p.drafts) && p.drafts.length > 0
        );
        if (validProjects.length > 0) {
          const activeId = validProjects.some(
            (p) => p.id === parsed.activeProjectId
          )
            ? parsed.activeProjectId!
            : validProjects[0].id;
          return { projects: validProjects, activeProjectId: activeId };
        }
      }
    }
  } catch {
    // Fallback to default seeded demo project
  }

  const demo = createDefaultDemoProject();
  return {
    projects: [demo],
    activeProjectId: demo.id,
  };
}

export function savePersistedWorkspace(state: PersistedWorkspaceState): void {
  try {
    localStorage.setItem(PROJECTS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}
