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
    auditDomain: 'journalism',
    demoCaseId,
    sentences: [],
    leftCards: [],
    rightCard: null,
    resolutions: {},
    updatedAt: now,
  };
}

export function createDefaultDemoProjects(): ProjectWorkspace[] {
  const now = new Date().toISOString();
  return DEMO_CASES.map((dc) => {
    const sources: SourceDoc[] = dc.sources.map((s) => ({ ...s }));
    const draft: DraftDocument = {
      id: `demo_draft_${dc.id}`,
      title: dc.title.replace(/[《》]/g, ''),
      content: dc.draft,
      auditedDraftSnapshot: '',
      draftDirtySinceAudit: false,
      editorialNote: dc.editorial_note_demo,
      auditDomain: 'journalism',
      demoCaseId: dc.id,
      sentences: [],
      leftCards: [],
      rightCard: null,
      resolutions: {},
      updatedAt: now,
    };
    const shortName =
      dc.id === 'demo-battery-layoff'
        ? '示例 1 · 固态电池与裁员'
        : dc.id === 'demo-airfare-marathon'
          ? '示例 2 · 航线与马拉松'
          : `${dc.code} · ${draft.title}`;

    return {
      id: `project_${dc.id}`,
      name: shortName,
      isDemoProject: true,
      sources,
      drafts: [draft],
      activeDraftId: draft.id,
      activeSourceId: sources[0]?.source_id ?? 'SRC_A',
      createdAt: now,
      updatedAt: now,
    };
  });
}

export function createDefaultDemoProject(): ProjectWorkspace {
  return createDefaultDemoProjects()[0];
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
          // Migrate legacy merged demo project (project_demo_default) into isolated per-case projects
          // only if it contains exclusively demo drafts, so zero user-created data is ever lost.
          const migrated: ProjectWorkspace[] = [];
          let activeId = validProjects.some(
            (p) => p.id === parsed.activeProjectId
          )
            ? parsed.activeProjectId!
            : validProjects[0].id;

          for (const proj of validProjects) {
            const isLegacyMergedDemo =
              proj.id === 'project_demo_default' &&
              proj.drafts.every((d) => Boolean(d.demoCaseId));
            if (isLegacyMergedDemo) {
              const splitDemos = createDefaultDemoProjects();
              migrated.push(...splitDemos);
              if (activeId === proj.id) {
                activeId = splitDemos[0].id;
              }
            } else {
              migrated.push(proj);
            }
          }

          return { projects: migrated, activeProjectId: activeId };
        }
      }
    }
  } catch {
    // Fallback to default seeded demo projects
  }

  const demos = createDefaultDemoProjects();
  return {
    projects: demos,
    activeProjectId: demos[0].id,
  };
}

export function savePersistedWorkspace(state: PersistedWorkspaceState): boolean {
  try {
    localStorage.setItem(PROJECTS_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}
