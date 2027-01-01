import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getDesktopBridge } from './adapters/desktopBridge';
import {
  ApiConfig,
  AuditDomain,
  AuditFeedback,
  CardResolution,
  DEFAULT_API_CONFIG,
  DraftDocument,
  EvalLogExport,
  EvidenceItem,
  FeedbackLabel,
  LeftAuditCard,
  ProjectWorkspace,
  RedTeamResult,
  Sentence,
  SourceDoc,
  TelemetryState,
} from './adapters/types';
import { AboutSettingsModal } from './components/AboutSettingsModal';
import { ApiConfigDrawer } from './components/ApiConfigDrawer';
import { EmptySourcesGateModal } from './components/EmptySourcesGateModal';
import { LaunchSplash } from './components/LaunchSplash';
import { ActiveHighlight, LeftEditorPane } from './components/LeftEditorPane';
import { ProjectDrawer } from './components/ProjectDrawer';
import { RightAuditPane } from './components/RightAuditPane';
import { SourceDrawer } from './components/SourceDrawer';
import { TopTelemetryBar } from './components/TopTelemetryBar';
import { DEMO_CASES } from './data/demoCases';
import { hasValidAuditSources, runAuditPipeline } from './engine/pipeline';
import {
  auditSingleSentence,
  buildStableSourcesPrefix,
  getTotalSourceChars,
} from './engine/leftAudit';
import {
  buildSourceIndex,
  retrieveRelevantSourcesBlock,
} from './engine/sourceRetriever';
import { runRedTeamAudit } from './engine/rightRedTeam';
import { getDomainProfile } from './engine/domainProfiles';
import { computeEvalResolutions } from './engine/guardrails';
import { estimateCostUsd, resolveModelForTier } from './adapters/llmClient';
import {
  AppPreferences,
  LINE_HEIGHT_MAP,
  loadAppPreferences,
  resolveEffectiveTheme,
  saveAppPreferences,
} from './utils/appPrefs';
import { ImportedDocument } from './utils/fileImporter';
import {
  createBlankDraft,
  createDefaultDemoProject,
  createNewProject,
  loadPersistedWorkspace,
  savePersistedWorkspace,
} from './utils/projectStore';

const STORAGE_KEYS = {
  config: 'stet_v03_api_config',
  feedback: 'stet_v03_feedback',
};

function makeFeedbackKey(draftId: string, cardId: string): string {
  return `${draftId}:${cardId}`;
}

const IDLE_TELEMETRY: TelemetryState = {
  status: 'idle',
  stage: '待运行',
  started_at: null,
  total_latency_ms: 0,
  first_card_ms: null,
  total_sentences: 0,
  skipped_sentences: 0,
  skip_ratio_pct: 0,
  checked_evidence_count: 0,
  passed_evidence_count: 0,
  guardrail_pass_rate_pct: 100,
  retried_count: 0,
  auto_repaired_count: 0,
  zero_token_intercepts: 0,
  prompt_tokens: 0,
  completion_tokens: 0,
  estimated_cost_usd: 0,
};

function loadStoredConfig(): ApiConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.config);
    if (!raw) return DEFAULT_API_CONFIG;
    const parsed = JSON.parse(raw) as Partial<ApiConfig>;
    return {
      mode: parsed.mode ?? DEFAULT_API_CONFIG.mode,
      openai: { ...DEFAULT_API_CONFIG.openai, ...(parsed.openai ?? {}) },
      gemini: { ...DEFAULT_API_CONFIG.gemini, ...(parsed.gemini ?? {}) },
    };
  } catch {
    return DEFAULT_API_CONFIG;
  }
}

function loadStoredFeedback(): Record<string, AuditFeedback> {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.feedback);
    return raw ? (JSON.parse(raw) as Record<string, AuditFeedback>) : {};
  } catch {
    return {};
  }
}

async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  document.body.removeChild(ta);
}

function composeRevisedDraft(
  baseDraft: string,
  sentences: Sentence[],
  leftCards: LeftAuditCard[],
  resolutions: Record<string, CardResolution>
): string {
  if (!baseDraft || sentences.length === 0) return baseDraft;

  const acceptedBySentenceId = new Map<string, string>();
  for (const card of leftCards) {
    const res = resolutions[card.claim_id];
    if (res?.action === 'accepted' && res.applied_text) {
      acceptedBySentenceId.set(card.sentence_id, res.applied_text);
    }
  }

  let out = '';
  let cursor = 0;
  for (const s of sentences) {
    if (s.char_start > cursor) {
      out += baseDraft.slice(cursor, s.char_start);
    }
    const replacement = acceptedBySentenceId.get(s.id);
    out += replacement ?? baseDraft.slice(s.char_start, s.char_end);
    cursor = Math.max(cursor, s.char_end);
  }
  if (cursor < baseDraft.length) {
    out += baseDraft.slice(cursor);
  }
  return out;
}

function allocateNextSourceId(existing: SourceDoc[]): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (const ch of letters) {
    const candidate = `SRC_${ch}`;
    if (!existing.some((s) => s.source_id === candidate)) {
      return candidate;
    }
  }
  return `SRC_${existing.length + 1}`;
}

export default function App() {
  const [evalMode, setEvalMode] = useState(false);

  const [prefs, setPrefs] = useState<AppPreferences>(loadAppPreferences);
  const [effectiveTheme, setEffectiveTheme] = useState<'light' | 'dark'>(() =>
    resolveEffectiveTheme(loadAppPreferences().theme)
  );
  const [showSplash, setShowSplash] = useState<boolean>(
    () => loadAppPreferences().splashEnabled
  );
  const [splashKey, setSplashKey] = useState(0);

  const [config, setConfig] = useState<ApiConfig>(loadStoredConfig);
  const [configDrawerOpen, setConfigDrawerOpen] = useState(false);
  const [sourceDrawerOpen, setSourceDrawerOpen] = useState(false);
  const [projectDrawerOpen, setProjectDrawerOpen] = useState(false);
  const [aboutSettingsOpen, setAboutSettingsOpen] = useState(false);
  const [emptySourcesGateOpen, setEmptySourcesGateOpen] = useState(false);

  // Project-based persistent workspace state
  const [workspace, setWorkspace] = useState(loadPersistedWorkspace);
  const [draftViewMode, setDraftViewMode] = useState<'edit' | 'review'>('edit');
  const [focusDraftNonce, setFocusDraftNonce] = useState(0);

  const [telemetry, setTelemetry] = useState<TelemetryState>(IDLE_TELEMETRY);
  const [recentlyAcceptedSentenceId, setRecentlyAcceptedSentenceId] = useState<
    string | null
  >(null);
  const [feedbackMap, setFeedbackMap] =
    useState<Record<string, AuditFeedback>>(loadStoredFeedback);
  const [retryingCardIds, setRetryingCardIds] = useState<Record<string, boolean>>({});

  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<ActiveHighlight | null>(null);
  const [sourceHighlight, setSourceHighlight] = useState<{
    evidences: EvidenceItem[];
    tone: 'error' | 'navy' | 'sage';
    focusedEvidenceIndex?: number;
    nonce: number;
  }>({
    evidences: [],
    tone: 'error',
    nonce: 0,
  });

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 2200);
  }, []);

  // Derive active project & active draft
  const activeProject: ProjectWorkspace = useMemo(
    () =>
      workspace.projects.find((p) => p.id === workspace.activeProjectId) ??
      workspace.projects[0],
    [workspace]
  );

  const activeDraft: DraftDocument = useMemo(
    () =>
      activeProject.drafts.find((d) => d.id === activeProject.activeDraftId) ??
      activeProject.drafts[0],
    [activeProject]
  );

  const activeAuditDomain: AuditDomain = activeDraft.auditDomain ?? 'journalism';

  const totalSourceChars = useMemo(
    () => getTotalSourceChars(activeProject.sources),
    [activeProject.sources]
  );

  const activeDraftFeedbackMap = useMemo(() => {
    const prefix = `${activeDraft.id}:`;
    const scoped: Record<string, AuditFeedback> = {};
    for (const [key, value] of Object.entries(feedbackMap)) {
      if (key.startsWith(prefix)) {
        scoped[key.slice(prefix.length)] = value;
      }
    }
    return scoped;
  }, [activeDraft.id, feedbackMap]);

  // Persist reading/theme preferences and apply to root document immediately
  useEffect(() => {
    saveAppPreferences(prefs);
    const applyTheme = () => {
      const resolved = resolveEffectiveTheme(prefs.theme);
      setEffectiveTheme(resolved);
      document.documentElement.setAttribute('data-theme', resolved);
      getDesktopBridge()
        ?.windowControls.setBackgroundColor(
          resolved === 'dark' ? '#0e1117' : '#e9e7e1'
        )
        .catch(() => {});
    };

    applyTheme();
    document.documentElement.style.setProperty(
      '--draft-font-size',
      `${prefs.fontSize}px`
    );
    document.documentElement.style.setProperty(
      '--draft-line-height',
      LINE_HEIGHT_MAP[prefs.lineHeight].value
    );
    document.documentElement.style.setProperty(
      '--draft-font-family',
      prefs.fontFamily === 'serif'
        ? '"Newsreader", "Noto Serif SC", "Songti SC", Georgia, serif'
        : '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Noto Sans SC", sans-serif'
    );

    if (prefs.theme === 'system' && window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const listener = () => applyTheme();
      mq.addEventListener('change', listener);
      return () => mq.removeEventListener('change', listener);
    }
  }, [prefs]);

  const handleReplaySplash = useCallback(() => {
    setSplashKey((k) => k + 1);
    setShowSplash(true);
  }, []);

  // Persist entire projects workspace automatically; warn explicitly if localStorage quota (~5MB) is exceeded.
  const quotaWarnedRef = useRef(false);
  useEffect(() => {
    const saved = savePersistedWorkspace(workspace);
    if (!saved && !quotaWarnedRef.current) {
      quotaWarnedRef.current = true;
      showToast('本地存储空间已满（约 5MB），大量文献仅本次会话有效，请精简旧项目或导出备份');
    } else if (saved) {
      quotaWarnedRef.current = false;
    }
  }, [workspace, showToast]);

  // Hydrate encrypted API keys from Electron safeStorage
  useEffect(() => {
    const desktop = getDesktopBridge();
    if (!desktop) return;
    desktop.secrets
      .loadAll()
      .then((secrets) => {
        if (!secrets.openaiApiKey && !secrets.geminiApiKey) return;
        setConfig((prev) => ({
          ...prev,
          openai: {
            ...prev.openai,
            apiKey: secrets.openaiApiKey ?? prev.openai.apiKey,
          },
          gemini: {
            ...prev.gemini,
            apiKey: secrets.geminiApiKey ?? prev.gemini.apiKey,
          },
        }));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const desktop = getDesktopBridge();
    if (desktop) {
      desktop.secrets.save('openaiApiKey', config.openai.apiKey).catch(() => {});
      desktop.secrets.save('geminiApiKey', config.gemini.apiKey).catch(() => {});
      try {
        const sanitized: ApiConfig = {
          mode: config.mode,
          openai: { ...config.openai, apiKey: '' },
          gemini: { ...config.gemini, apiKey: '' },
        };
        localStorage.setItem(STORAGE_KEYS.config, JSON.stringify(sanitized));
      } catch {
        // ignore
      }
      return;
    }

    try {
      localStorage.setItem(STORAGE_KEYS.config, JSON.stringify(config));
    } catch {
      // ignore
    }
  }, [config]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.feedback, JSON.stringify(feedbackMap));
    } catch {
      // ignore
    }
  }, [feedbackMap]);

  // Helper to immutably update a project by ID
  const updateProjectById = useCallback(
    (
      projectId: string,
      updater: (project: ProjectWorkspace) => ProjectWorkspace
    ) => {
      setWorkspace((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === projectId
            ? { ...updater(p), updatedAt: new Date().toISOString() }
            : p
        ),
      }));
    },
    []
  );

  // Helper to immutably update a draft inside a specific project
  const updateDraftById = useCallback(
    (
      projectId: string,
      draftId: string,
      updater: (draft: DraftDocument) => DraftDocument
    ) => {
      updateProjectById(projectId, (proj) => ({
        ...proj,
        drafts: proj.drafts.map((d) =>
          d.id === draftId
            ? { ...updater(d), updatedAt: new Date().toISOString() }
            : d
        ),
      }));
    },
    [updateProjectById]
  );

  const clearTransientSelection = useCallback(() => {
    abortRef.current?.abort();
    setActiveCardId(null);
    setHighlight(null);
    setSourceHighlight({ evidences: [], tone: 'error', nonce: 0 });
    setTelemetry(IDLE_TELEMETRY);
  }, []);

  // ========== Project Management Handlers ==========
  const handleSelectProject = useCallback(
    (projectId: string) => {
      if (projectId === activeProject.id) return;
      clearTransientSelection();
      setWorkspace((prev) => {
        const target = prev.projects.find((p) => p.id === projectId);
        if (target) {
          const targetDraft =
            target.drafts.find((d) => d.id === target.activeDraftId) ??
            target.drafts[0];
          setDraftViewMode(
            targetDraft && targetDraft.sentences.length > 0 ? 'review' : 'edit'
          );
        }
        return { ...prev, activeProjectId: projectId };
      });
    },
    [activeProject.id, clearTransientSelection]
  );

  const handleCreateProject = useCallback(
    (name: string) => {
      clearTransientSelection();
      const created = createNewProject(name);
      setWorkspace((prev) => ({
        projects: [created, ...prev.projects],
        activeProjectId: created.id,
      }));
      setDraftViewMode('edit');
      setFocusDraftNonce((n) => n + 1);
      showToast(`已创建并切换至项目「${created.name}」`);
    },
    [clearTransientSelection, showToast]
  );

  const handleRenameProject = useCallback(
    (projectId: string, name: string) => {
      updateProjectById(projectId, (p) => ({ ...p, name }));
      showToast(`项目已重命名为「${name}」`);
    },
    [updateProjectById, showToast]
  );

  const handleDeleteProject = useCallback(
    (projectId: string) => {
      setWorkspace((prev) => {
        if (prev.projects.length <= 1) return prev;
        const remaining = prev.projects.filter((p) => p.id !== projectId);
        const nextActiveId =
          prev.activeProjectId === projectId
            ? remaining[0].id
            : prev.activeProjectId;
        return {
          projects: remaining,
          activeProjectId: nextActiveId,
        };
      });
      clearTransientSelection();
      showToast('项目已删除');
    },
    [clearTransientSelection, showToast]
  );

  // ========== Draft Management Handlers (Inside Active Project) ==========
  const handleCreateBlankDraft = useCallback(() => {
    clearTransientSelection();
    const blankCount =
      activeProject.drafts.filter((d) => !d.demoCaseId).length + 1;
    const fresh = createBlankDraft(`空白稿 ${blankCount}`);
    updateProjectById(activeProject.id, (proj) => ({
      ...proj,
      drafts: [...proj.drafts, fresh],
      activeDraftId: fresh.id,
    }));
    setDraftViewMode('edit');
    setFocusDraftNonce((n) => n + 1);
    showToast(`已在当前项目新建「${fresh.title}」`);
  }, [activeProject.id, activeProject.drafts, clearTransientSelection, updateProjectById, showToast]);

  const handleSelectDraft = useCallback(
    (draftId: string) => {
      if (draftId === activeDraft.id) return;
      clearTransientSelection();
      const target = activeProject.drafts.find((d) => d.id === draftId);
      updateProjectById(activeProject.id, (proj) => ({
        ...proj,
        activeDraftId: draftId,
      }));
      setDraftViewMode(
        target && target.sentences.length > 0 ? 'review' : 'edit'
      );
    },
    [activeDraft.id, activeProject.id, activeProject.drafts, clearTransientSelection, updateProjectById]
  );

  const handleDeleteDraft = useCallback(
    (draftId: string) => {
      if (activeProject.drafts.length <= 1) return;
      clearTransientSelection();
      updateProjectById(activeProject.id, (proj) => {
        const remaining = proj.drafts.filter((d) => d.id !== draftId);
        const nextActive =
          proj.activeDraftId === draftId ? remaining[0].id : proj.activeDraftId;
        return {
          ...proj,
          drafts: remaining,
          activeDraftId: nextActive,
        };
      });
      showToast('已删除稿件');
    },
    [activeProject.id, activeProject.drafts.length, clearTransientSelection, updateProjectById, showToast]
  );

  const handleImportDraft = useCallback(
    (doc: ImportedDocument) => {
      clearTransientSelection();
      // If current draft is empty & untitled, populate it directly; otherwise create a new draft tab!
      const isCurrentEmpty = !activeDraft.content.trim() && !activeDraft.demoCaseId;
      if (isCurrentEmpty) {
        updateDraftById(activeProject.id, activeDraft.id, (d) => ({
          ...d,
          title: doc.title,
          content: doc.content,
          demoCaseId: undefined,
          sentences: [],
          leftCards: [],
          rightCard: null,
          resolutions: {},
          auditedDraftSnapshot: '',
          draftDirtySinceAudit: false,
        }));
      } else {
        const importedDraft = createBlankDraft(doc.title, doc.content);
        updateProjectById(activeProject.id, (proj) => ({
          ...proj,
          drafts: [...proj.drafts, importedDraft],
          activeDraftId: importedDraft.id,
        }));
      }
      setDraftViewMode('edit');
    },
    [activeDraft, activeProject.id, clearTransientSelection, updateDraftById, updateProjectById]
  );

  // ========== Source Management Handlers (Isolated per Project) ==========
  const handleSelectSource = useCallback(
    (sourceId: string) => {
      updateProjectById(activeProject.id, (proj) => ({
        ...proj,
        activeSourceId: sourceId,
      }));
    },
    [activeProject.id, updateProjectById]
  );

  const handleAddSource = useCallback(() => {
    updateProjectById(activeProject.id, (proj) => {
      const nextId = allocateNextSourceId(proj.sources);
      const newDoc: SourceDoc = {
        source_id: nextId,
        title: `新增资料 ${nextId.replace('SRC_', '')}`,
        content: '',
      };
      return {
        ...proj,
        sources: [...proj.sources, newDoc],
        activeSourceId: nextId,
      };
    });
  }, [activeProject.id, updateProjectById]);

  const handleImportSources = useCallback(
    (docs: ImportedDocument[]) => {
      if (docs.length === 0) return;
      updateProjectById(activeProject.id, (proj) => {
        // Replace single starter empty source cleanly if untouched
        const hasOnlyEmptyStarter =
          proj.sources.length === 1 && !proj.sources[0].content.trim();
        const nextList = hasOnlyEmptyStarter ? [] : [...proj.sources];
        let lastId = proj.activeSourceId;
        for (const doc of docs) {
          const nextId = allocateNextSourceId(nextList);
          nextList.push({
            source_id: nextId,
            title: doc.title,
            tag: doc.format.toUpperCase(),
            content: doc.content,
          });
          lastId = nextId;
        }
        return {
          ...proj,
          sources: nextList,
          activeSourceId: lastId,
        };
      });
    },
    [activeProject.id, updateProjectById]
  );

  const handleUpdateSource = useCallback(
    (sourceId: string, patch: Partial<SourceDoc>) => {
      updateProjectById(activeProject.id, (proj) => ({
        ...proj,
        sources: proj.sources.map((s) =>
          s.source_id === sourceId ? { ...s, ...patch } : s
        ),
      }));
    },
    [activeProject.id, updateProjectById]
  );

  const handleDeleteSource = useCallback(
    (sourceId: string) => {
      updateProjectById(activeProject.id, (proj) => {
        if (proj.sources.length <= 1) return proj;
        const next = proj.sources.filter((s) => s.source_id !== sourceId);
        const nextActive =
          proj.activeSourceId === sourceId ? next[0].source_id : proj.activeSourceId;
        return {
          ...proj,
          sources: next,
          activeSourceId: nextActive,
        };
      });
    },
    [activeProject.id, updateProjectById]
  );

  // ========== Draft Text & Title Editing ==========
  const handleDraftChange = useCallback(
    (value: string) => {
      updateDraftById(activeProject.id, activeDraft.id, (d) => ({
        ...d,
        content: value,
        draftDirtySinceAudit: d.sentences.length > 0 ? true : false,
      }));
    },
    [activeProject.id, activeDraft.id, updateDraftById]
  );

  const handleDocTitleChange = useCallback(
    (value: string) => {
      updateDraftById(activeProject.id, activeDraft.id, (d) => ({
        ...d,
        title: value,
      }));
    },
    [activeProject.id, activeDraft.id, updateDraftById]
  );

  const handleEditorialNoteChange = useCallback(
    (value: string) => {
      updateDraftById(activeProject.id, activeDraft.id, (d) => ({
        ...d,
        editorialNote: value,
      }));
    },
    [activeProject.id, activeDraft.id, updateDraftById]
  );

  const handleAuditDomainChange = useCallback(
    (domain: AuditDomain) => {
      if (domain === activeAuditDomain) return;
      const hasExistingResults =
        activeDraft.leftCards.length > 0 || activeDraft.rightCard !== null;
      updateDraftById(activeProject.id, activeDraft.id, (d) => ({
        ...d,
        auditDomain: domain,
      }));
      if (hasExistingResults) {
        showToast(
          `领域已切换至「${getDomainProfile(domain).shortLabel}」，可重新审校以应用新规则`
        );
      }
    },
    [
      activeAuditDomain,
      activeDraft.id,
      activeDraft.leftCards.length,
      activeDraft.rightCard,
      activeProject.id,
      showToast,
      updateDraftById,
    ]
  );

  const handleLoadDemoFromGate = useCallback(() => {
    setEmptySourcesGateOpen(false);
    clearTransientSelection();
    const existingDemo = workspace.projects.find(
      (p) => p.isDemoProject && hasValidAuditSources(p.sources)
    );
    if (existingDemo) {
      setWorkspace((prev) => ({
        ...prev,
        activeProjectId: existingDemo.id,
      }));
      const targetDraft =
        existingDemo.drafts.find((d) => d.id === existingDemo.activeDraftId) ??
        existingDemo.drafts[0];
      setDraftViewMode(
        targetDraft && targetDraft.sentences.length > 0 ? 'review' : 'edit'
      );
      showToast(`已载入示例项目「${existingDemo.name}」`);
      return;
    }

    const demoProject = createDefaultDemoProject();
    setWorkspace((prev) => ({
      projects: [demoProject, ...prev.projects],
      activeProjectId: demoProject.id,
    }));
    setDraftViewMode('edit');
    showToast(`已载入示例项目「${demoProject.name}」`);
  }, [workspace.projects, clearTransientSelection, showToast]);

  // ========== Run Audit Pipeline ==========
  const handleRunAudit = useCallback(async () => {
    const targetProjectId = activeProject.id;
    const targetDraftId = activeDraft.id;

    if (!activeDraft.content.trim()) {
      showToast('请先输入或导入待审稿件正文');
      return;
    }

    // 0-Token Pre-flight Gate: closed-book verification requires at least 1 non-empty source
    if (!hasValidAuditSources(activeProject.sources)) {
      setEmptySourcesGateOpen(true);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setActiveCardId(null);
    setHighlight(null);
    setDraftViewMode('review');

    const matchedDemo =
      config.mode === 'demo' && activeDraft.demoCaseId
        ? DEMO_CASES.find((d) => d.id === activeDraft.demoCaseId) ?? null
        : null;

    if (config.mode === 'demo' && !matchedDemo) {
      showToast('当前为自定义稿件：请在右上角配置 OpenAI 或 Gemini API 以启动实测审校');
      setConfigDrawerOpen(true);
      setDraftViewMode('edit');
      return;
    }

    const runSources = activeProject.sources;
    const runDraft = activeDraft.content;

    updateDraftById(targetProjectId, targetDraftId, (d) => ({
      ...d,
      sentences: [],
      leftCards: [],
      rightCard: null,
      resolutions: {},
      auditedDraftSnapshot: runDraft,
      draftDirtySinceAudit: false,
    }));

    try {
      await runAuditPipeline(
        {
          config,
          sources: runSources,
          draft: runDraft,
          editorialNote: activeDraft.editorialNote,
          domain: activeAuditDomain,
          demoCase: matchedDemo,
          signal: controller.signal,
        },
        {
          onTelemetry: (t) => setTelemetry(t),
          onSentencesReady: (s) => {
            updateDraftById(targetProjectId, targetDraftId, (d) => ({
              ...d,
              sentences: s,
            }));
          },
          onQuoteMatchesReady: () => {},
          onLeftCard: (card) => {
            updateDraftById(targetProjectId, targetDraftId, (d) => ({
              ...d,
              leftCards: [...d.leftCards, card],
            }));
          },
          onRightCard: (card) => {
            updateDraftById(targetProjectId, targetDraftId, (d) => ({
              ...d,
              rightCard: card,
            }));
          },
        }
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setTelemetry((prev) => ({ ...prev, status: 'idle', stage: '已停止' }));
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      setTelemetry((prev) => ({
        ...prev,
        status: 'error',
        stage: '运行异常',
        error_message: message,
      }));
    }
  }, [activeProject, activeDraft, config, updateDraftById, showToast]);

  const handleStopAudit = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const handleRetryLeftCard = useCallback(
    async (card: LeftAuditCard) => {
      if (config.mode === 'demo') {
        showToast('请先切换到 OpenAI 或 Gemini 实测模式再重试单句');
        return;
      }
      const targetProjectId = activeProject.id;
      const targetDraftId = activeDraft.id;
      const targetSentence = activeDraft.sentences.find(
        (s) => s.id === card.sentence_id
      );
      if (!targetSentence) {
        showToast('未找到对应原句，请重新运行整篇审校');
        return;
      }

      setRetryingCardIds((prev) => ({ ...prev, [card.claim_id]: true }));
      const cardStart = performance.now();
      try {
        const sourceIndex = buildSourceIndex(
          activeProject.sources,
          activeDraft.content
        );
        const sourcesBlockOverride =
          sourceIndex.retrieval_mode === 'ADAPTIVE_RAG'
            ? retrieveRelevantSourcesBlock(targetSentence.text, sourceIndex, {
                topK: 8,
                maxTotalChars: 4800,
                maxPerCitedSource: 3,
              }).block
            : undefined;
        const cachedSourcesPrefix =
          sourceIndex.retrieval_mode === 'FULL_CLOSED_BOOK'
            ? buildStableSourcesPrefix(activeProject.sources)
            : '';
        const updated = await auditSingleSentence({
          config,
          sentence: targetSentence,
          sources: activeProject.sources,
          claimId: card.claim_id,
          domain: activeAuditDomain,
          cachedSourcesPrefix,
          sourcesBlockOverride,
        });
        updateDraftById(targetProjectId, targetDraftId, (d) => ({
          ...d,
          leftCards: d.leftCards.map((c) =>
            c.claim_id === card.claim_id ? updated : c
          ),
        }));
        setTelemetry((prev) => {
          const prompt_tokens =
            prev.prompt_tokens + (updated.tokens?.prompt_tokens ?? 0);
          const completion_tokens =
            prev.completion_tokens + (updated.tokens?.completion_tokens ?? 0);
          let checked = prev.checked_evidence_count;
          let passed = prev.passed_evidence_count;
          for (const ev of updated.evidence_list) {
            if (ev.guardrail_tier === 'EMPTY_ALLOWED') continue;
            checked++;
            if (ev.guardrail_tier !== 'FAILED_HALLUCINATION') passed++;
          }
          return {
            ...prev,
            prompt_tokens,
            completion_tokens,
            estimated_cost_usd: estimateCostUsd(
              config,
              prompt_tokens,
              completion_tokens
            ),
            checked_evidence_count: checked,
            passed_evidence_count: passed,
            guardrail_pass_rate_pct:
              checked > 0 ? Math.round((passed / checked) * 100) : 100,
          };
        });
        showToast(`已重试完成 ${card.sentence_id}`);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        updateDraftById(targetProjectId, targetDraftId, (d) => ({
          ...d,
          leftCards: d.leftCards.map((c) =>
            c.claim_id === card.claim_id
              ? {
                  ...c,
                  error_reason: message,
                  error_message: message,
                  latency_ms: Math.round(performance.now() - cardStart),
                }
              : c
          ),
        }));
        showToast(`重试仍失败：${message.slice(0, 60)}`);
      } finally {
        setRetryingCardIds((prev) => {
          const next = { ...prev };
          delete next[card.claim_id];
          return next;
        });
      }
    },
    [activeProject, activeDraft, config, updateDraftById, showToast]
  );

  const handleRetryRedTeam = useCallback(
    async (card: RedTeamResult) => {
      if (config.mode === 'demo') {
        showToast('请先切换到 OpenAI 或 Gemini 实测模式再重试红队');
        return;
      }
      const targetProjectId = activeProject.id;
      const targetDraftId = activeDraft.id;
      const argumentSentences = activeDraft.sentences.filter((s) =>
        card.target_sentence_ids.includes(s.id)
      );
      if (argumentSentences.length === 0) {
        showToast('未找到对应核心论点句子');
        return;
      }

      setRetryingCardIds((prev) => ({ ...prev, [card.card_id]: true }));
      const rtStart = performance.now();
      try {
        const sourceIndex = buildSourceIndex(
          activeProject.sources,
          activeDraft.content
        );
        const updated = await runRedTeamAudit({
          config,
          argumentSentences,
          sources: activeProject.sources,
          domain: activeAuditDomain,
          sourceIndex,
        });
        if (updated) {
          const redTeamModel = resolveModelForTier(config, 'redTeam');
          updateDraftById(targetProjectId, targetDraftId, (d) => ({
            ...d,
            rightCard: updated,
          }));
          setTelemetry((prev) => {
            const addedPrompt = updated.tokens?.prompt_tokens ?? 0;
            const addedCompletion = updated.tokens?.completion_tokens ?? 0;
            const prompt_tokens = prev.prompt_tokens + addedPrompt;
            const completion_tokens = prev.completion_tokens + addedCompletion;
            const addedCost = estimateCostUsd(
              config,
              addedPrompt,
              addedCompletion,
              redTeamModel
            );
            return {
              ...prev,
              prompt_tokens,
              completion_tokens,
              estimated_cost_usd: Number(
                (prev.estimated_cost_usd + addedCost).toFixed(6)
              ),
            };
          });
          showToast('红队审校重试成功');
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        updateDraftById(targetProjectId, targetDraftId, (d) => ({
          ...d,
          rightCard: d.rightCard
            ? {
                ...d.rightCard,
                is_error: true,
                error_message: message,
                latency_ms: Math.round(performance.now() - rtStart),
              }
            : null,
        }));
        showToast(`红队重试仍失败：${message.slice(0, 60)}`);
      } finally {
        setRetryingCardIds((prev) => {
          const next = { ...prev };
          delete next[card.card_id];
          return next;
        });
      }
    },
    [activeProject, activeDraft, config, updateDraftById, showToast]
  );

  // ========== Highlight & Evidence Linkage ==========
  const handleSelectLeftCard = useCallback(
    (
      card: LeftAuditCard,
      options?: { openSourceDrawer?: boolean; focusedEvidenceIdx?: number }
    ) => {
      setActiveCardId(card.claim_id);
      setDraftViewMode('review');

      const tone: 'error' | 'navy' | 'sage' =
        activeDraft.resolutions[card.claim_id]?.action === 'accepted' ||
        card.status === 'VERIFIED'
          ? 'sage'
          : card.status === 'ATTRIBUTION_ERROR'
            ? 'navy'
            : 'error';

      const nonce = Date.now();
      setHighlight({
        cardId: card.claim_id,
        sentenceIds: [card.sentence_id],
        tone,
        nonce,
      });

      const validEvidences = card.evidence_list.filter(
        (ev) => ev.guardrail_tier !== 'FAILED_HALLUCINATION'
      );
      const targetEv =
        typeof options?.focusedEvidenceIdx === 'number'
          ? card.evidence_list[options.focusedEvidenceIdx]
          : validEvidences[0];

      if (
        targetEv &&
        activeProject.sources.some((s) => s.source_id === targetEv.source_id)
      ) {
        handleSelectSource(targetEv.source_id);
      }

      setSourceHighlight({
        evidences: card.evidence_list,
        tone,
        focusedEvidenceIndex: options?.focusedEvidenceIdx,
        nonce,
      });

      if (options?.openSourceDrawer) {
        setSourceDrawerOpen(true);
      }
    },
    [activeDraft.resolutions, activeProject.sources, handleSelectSource]
  );

  const handleSelectRedTeam = useCallback((card: RedTeamResult) => {
    setActiveCardId(card.card_id);
    setDraftViewMode('review');
    setHighlight({
      cardId: card.card_id,
      sentenceIds: card.target_sentence_ids,
      tone: 'navy',
      nonce: Date.now(),
    });
  }, []);

  const handleSentenceClick = useCallback(
    (sentenceId: string) => {
      const matched = activeDraft.leftCards.find(
        (c) => c.sentence_id === sentenceId
      );
      if (matched) {
        handleSelectLeftCard(matched, { openSourceDrawer: false });
        return;
      }
      if (activeDraft.rightCard?.target_sentence_ids.includes(sentenceId)) {
        handleSelectRedTeam(activeDraft.rightCard);
      }
    },
    [activeDraft.leftCards, activeDraft.rightCard, handleSelectLeftCard, handleSelectRedTeam]
  );

  // ========== Resolution (Accept / Stet / Acknowledge / Undo) ==========
  const handleResolveLeftCard = useCallback(
    (card: LeftAuditCard, action: 'accepted' | 'stet') => {
      const nextResolution: CardResolution = {
        action,
        resolved_at: new Date().toISOString(),
        original_sentence: card.sentence_text,
        applied_text:
          action === 'accepted' ? card.suggested_fix ?? undefined : undefined,
      };

      updateDraftById(activeProject.id, activeDraft.id, (d) => {
        const nextMap: Record<string, CardResolution> = {
          ...d.resolutions,
          [card.claim_id]: nextResolution,
        };
        let nextContent = d.content;
        if (action === 'accepted' && card.suggested_fix) {
          if (!d.draftDirtySinceAudit && d.auditedDraftSnapshot) {
            nextContent = composeRevisedDraft(
              d.auditedDraftSnapshot,
              d.sentences,
              d.leftCards,
              nextMap
            );
          } else if (d.content.includes(card.sentence_text)) {
            nextContent = d.content.replace(card.sentence_text, card.suggested_fix);
          }
        }
        return {
          ...d,
          content: nextContent,
          resolutions: nextMap,
        };
      });

      if (action === 'accepted' && card.suggested_fix) {
        setRecentlyAcceptedSentenceId(card.sentence_id);
        window.setTimeout(() => {
          setRecentlyAcceptedSentenceId((curr) =>
            curr === card.sentence_id ? null : curr
          );
        }, 1100);
        showToast(
          card.origin === 'ZERO_TOKEN_QUOTE' ? '已还原原始引语' : '已采纳修改并收纳'
        );
      } else {
        showToast('已确认保留原句 (Stet)');
      }

      if (activeCardId === card.claim_id) {
        setActiveCardId(null);
      }
    },
    [activeProject.id, activeDraft.id, activeCardId, updateDraftById, showToast]
  );

  const handleResolveRedTeam = useCallback(
    (card: RedTeamResult) => {
      updateDraftById(activeProject.id, activeDraft.id, (d) => ({
        ...d,
        resolutions: {
          ...d.resolutions,
          [card.card_id]: {
            action: 'acknowledged',
            resolved_at: new Date().toISOString(),
          },
        },
      }));
      if (activeCardId === card.card_id) {
        setActiveCardId(null);
      }
      showToast('红队提醒已标为已阅');
    },
    [activeProject.id, activeDraft.id, activeCardId, updateDraftById, showToast]
  );

  const handleUndoResolution = useCallback(
    (cardId: string) => {
      const existing = activeDraft.resolutions[cardId];
      if (!existing) return;

      updateDraftById(activeProject.id, activeDraft.id, (d) => {
        const nextMap = { ...d.resolutions };
        delete nextMap[cardId];
        let nextContent = d.content;
        if (existing.action === 'accepted') {
          if (!d.draftDirtySinceAudit && d.auditedDraftSnapshot) {
            nextContent = composeRevisedDraft(
              d.auditedDraftSnapshot,
              d.sentences,
              d.leftCards,
              nextMap
            );
          } else if (existing.applied_text && existing.original_sentence) {
            nextContent = d.content.replace(
              existing.applied_text,
              existing.original_sentence
            );
          }
        }
        return {
          ...d,
          content: nextContent,
          resolutions: nextMap,
        };
      });

      showToast(
        existing.action === 'accepted'
          ? '已撤销修改，恢复原句'
          : '已从收纳夹抽回待办'
      );
    },
    [activeDraft.resolutions, activeProject.id, activeDraft.id, updateDraftById, showToast]
  );

  // ========== Copy & Export ==========
  const acceptedCount = useMemo(
    () =>
      Object.values(activeDraft.resolutions).filter(
        (r) => r.action === 'accepted'
      ).length,
    [activeDraft.resolutions]
  );

  const handleCopyRevisedDraft = useCallback(async () => {
    try {
      await copyTextToClipboard(activeDraft.content);
      showToast(
        acceptedCount > 0
          ? `已复制修订稿（含 ${acceptedCount} 处修改）`
          : '已复制当前稿件'
      );
    } catch {
      showToast('复制失败，请手动全选复制');
    }
  }, [activeDraft.content, acceptedCount, showToast]);

  const handleDownloadDraft = useCallback(
    async (ext: 'md' | 'txt') => {
      const safeTitle = activeDraft.title.trim() || 'Stet-修订稿';
      const content =
        ext === 'md'
          ? `# ${safeTitle}\n\n${activeDraft.content}\n`
          : activeDraft.content;
      const defaultName = `${safeTitle}-修订稿.${ext}`;

      const desktop = getDesktopBridge();
      if (desktop) {
        const result = await desktop.saveFile({
          defaultName,
          content,
          filters:
            ext === 'md'
              ? [{ name: 'Markdown 文档', extensions: ['md'] }]
              : [{ name: '纯文本文档', extensions: ['txt'] }],
        });
        if (!result.canceled) {
          showToast(`已保存 ${defaultName}`);
        }
        return;
      }

      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = defaultName;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`已导出 ${defaultName}`);
    },
    [activeDraft.title, activeDraft.content, showToast]
  );

  const handleCopyRedTeamChecklist = useCallback(
    async (card: RedTeamResult) => {
      const profile = getDomainProfile(activeAuditDomain);
      const lines = [
        `【Stet ${profile.ui.redTeamTitle} · 补证清单】`,
        `核心待证命题：${card.neutralized_proposition}`,
        '',
        '需要核实/追问的逻辑缺口：',
        ...(card.flaw_items && card.flaw_items.length > 0
          ? card.flaw_items.map(
              (item, idx) =>
                `${idx + 1}. [${item.severity === 'ADVISORY' ? '可选建议' : '硬伤红线'}] ${item.text}`
            )
          : card.fatal_flaws.map((f, idx) => `${idx + 1}. ${f}`)),
        '',
        '建议补充的证据/信源角色：',
        ...card.missing_source_roles.map((r) => `- ${r}`),
        '',
        `${profile.ui.redlineLabel}：${card.publish_redline}`,
      ].join('\n');

      try {
        await copyTextToClipboard(lines);
        showToast('已复制补充采访与补证清单');
      } catch {
        showToast('复制失败');
      }
    },
    [activeAuditDomain, showToast]
  );

  const handleSetFeedback = useCallback(
    (cardId: string, label: FeedbackLabel, note?: string) => {
      const key = makeFeedbackKey(activeDraft.id, cardId);
      setFeedbackMap((prev) => ({
        ...prev,
        [key]: {
          label,
          note: note ?? prev[key]?.note ?? '',
          updated_at: new Date().toISOString(),
        },
      }));
    },
    [activeDraft.id]
  );

  const handleExportEvalLog = useCallback(async () => {
    const routerModel = resolveModelForTier(config, 'router');
    const auditModel = resolveModelForTier(config, 'audit');
    const redTeamModel = resolveModelForTier(config, 'redTeam');
    const resolutions = computeEvalResolutions(
      activeDraft.leftCards,
      activeDraft.resolutions
    );

    const payload: EvalLogExport = {
      schema_version: 'stet-eval-v0.5',
      exported_at: new Date().toISOString(),
      case_title: activeDraft.title || '自定义待审稿件',
      audit_domain: activeAuditDomain,
      provider_mode: config.mode,
      router_model: routerModel,
      audit_model: auditModel,
      red_team_model: redTeamModel,
      editorial_note_isolated: true,
      telemetry,
      resolutions,
      sources: activeProject.sources.map((s) => ({
        source_id: s.source_id,
        title: s.title,
        char_count: s.content.length,
      })),
      routing: activeDraft.sentences.map((s) => ({
        sentence_id: s.id,
        index: s.index,
        route: s.route ?? 'FACT_DATA',
        text: s.text,
      })),
      left_cards: activeDraft.leftCards.map((c) => ({
        ...c,
        feedback: feedbackMap[makeFeedbackKey(activeDraft.id, c.claim_id)] ?? null,
      })),
      right_card: activeDraft.rightCard
        ? {
            ...activeDraft.rightCard,
            feedback:
              feedbackMap[
                makeFeedbackKey(activeDraft.id, activeDraft.rightCard.card_id)
              ] ?? null,
          }
        : null,
    };

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const defaultName = `stet-eval-v0.5-${stamp}.json`;
    const content = JSON.stringify(payload, null, 2);

    const desktop = getDesktopBridge();
    if (desktop) {
      const result = await desktop.saveFile({
        defaultName,
        content,
        filters: [{ name: 'JSON 评测日志', extensions: ['json'] }],
      });
      if (!result.canceled) {
        showToast('评测日志 JSON 已保存');
      }
      return;
    }

    const blob = new Blob([content], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = defaultName;
    a.click();
    URL.revokeObjectURL(url);
    showToast('评测日志 JSON 已导出');
  }, [activeDraft, activeProject.sources, config, telemetry, feedbackMap, showToast]);

  const hasResults =
    activeDraft.leftCards.length > 0 || activeDraft.rightCard !== null;

  return (
    <div className="morning-silk-canvas h-screen w-screen overflow-hidden flex flex-col">
      <div className="silk-ambient-layer" aria-hidden="true" />

      <div className="relative z-10 flex flex-col h-full min-h-0">
        <TopTelemetryBar
          config={config}
          telemetry={telemetry}
          evalMode={evalMode}
          projectCount={workspace.projects.length}
          activeProjectName={activeProject.name}
          sourceCount={activeProject.sources.length}
          acceptedCount={acceptedCount}
          hasResults={hasResults}
          onOpenProjects={() => setProjectDrawerOpen(true)}
          onOpenAboutSettings={() => setAboutSettingsOpen(true)}
          onCreateBlankDraft={handleCreateBlankDraft}
          onToggleEvalMode={() => setEvalMode((v) => !v)}
          onOpenSources={() => setSourceDrawerOpen(true)}
          onOpenConfig={() => setConfigDrawerOpen(true)}
          onCopyRevisedDraft={handleCopyRevisedDraft}
          onDownloadDraft={handleDownloadDraft}
          onExportEvalLog={handleExportEvalLog}
        />

        <main className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[56%_44%] overflow-hidden">
          <LeftEditorPane
            projectName={activeProject.name}
            onOpenProjects={() => setProjectDrawerOpen(true)}
            drafts={activeProject.drafts}
            activeDraftId={activeDraft.id}
            onSelectDraft={handleSelectDraft}
            onDeleteDraft={handleDeleteDraft}
            docTitle={activeDraft.title}
            onDocTitleChange={handleDocTitleChange}
            focusDraftNonce={focusDraftNonce}
            draft={activeDraft.content}
            auditedDraftSnapshot={activeDraft.auditedDraftSnapshot}
            onDraftChange={handleDraftChange}
            onImportDraft={handleImportDraft}
            onNotify={showToast}
            draftViewMode={draftViewMode}
            onDraftViewModeChange={setDraftViewMode}
            draftDirtySinceAudit={activeDraft.draftDirtySinceAudit}
            editorialNote={activeDraft.editorialNote}
            onEditorialNoteChange={handleEditorialNoteChange}
            auditDomain={activeAuditDomain}
            onAuditDomainChange={handleAuditDomainChange}
            totalSourceChars={totalSourceChars}
            evalMode={evalMode}
            sentences={activeDraft.sentences}
            leftCards={activeDraft.leftCards}
            rightCard={activeDraft.rightCard}
            resolutions={activeDraft.resolutions}
            recentlyAcceptedSentenceId={recentlyAcceptedSentenceId}
            highlight={highlight}
            onSentenceClick={handleSentenceClick}
            telemetry={telemetry}
            onRunAudit={handleRunAudit}
            onStopAudit={handleStopAudit}
          />

          <RightAuditPane
            leftCards={activeDraft.leftCards}
            rightCard={activeDraft.rightCard}
            totalSentences={activeDraft.sentences.length}
            activeCardId={activeCardId}
            resolutions={activeDraft.resolutions}
            feedbackMap={activeDraftFeedbackMap}
            telemetry={telemetry}
            evalMode={evalMode}
            auditDomain={activeAuditDomain}
            retryingCardIds={retryingCardIds}
            onSelectLeftCard={handleSelectLeftCard}
            onSelectRedTeam={handleSelectRedTeam}
            onResolveLeftCard={handleResolveLeftCard}
            onResolveRedTeam={handleResolveRedTeam}
            onUndoResolution={handleUndoResolution}
            onRetryLeftCard={handleRetryLeftCard}
            onRetryRedTeam={handleRetryRedTeam}
            onCopyRedTeamChecklist={handleCopyRedTeamChecklist}
            onSetFeedback={handleSetFeedback}
          />
        </main>
      </div>

      {/* Project Manager Drawer */}
      <ProjectDrawer
        open={projectDrawerOpen}
        projects={workspace.projects}
        activeProjectId={activeProject.id}
        onClose={() => setProjectDrawerOpen(false)}
        onSelectProject={handleSelectProject}
        onCreateProject={handleCreateProject}
        onRenameProject={handleRenameProject}
        onDeleteProject={handleDeleteProject}
      />

      {/* Frosted Source Drawer (Project-scoped + fixed no-drag close!) */}
      <SourceDrawer
        open={sourceDrawerOpen}
        sources={activeProject.sources}
        activeSourceId={activeProject.activeSourceId}
        evidences={sourceHighlight.evidences}
        highlightTone={sourceHighlight.tone}
        focusedEvidenceIndex={sourceHighlight.focusedEvidenceIndex}
        highlightNonce={sourceHighlight.nonce}
        evalMode={evalMode}
        onClose={() => setSourceDrawerOpen(false)}
        onSelectSource={handleSelectSource}
        onAddSource={handleAddSource}
        onImportSources={handleImportSources}
        onUpdateSource={handleUpdateSource}
        onDeleteSource={handleDeleteSource}
        onNotify={showToast}
      />

      {/* Frosted API Config Drawer */}
      <ApiConfigDrawer
        open={configDrawerOpen}
        config={config}
        onChange={setConfig}
        onClose={() => setConfigDrawerOpen(false)}
      />

      {/* Double-Click Logo: About & Preferences Modal */}
      <AboutSettingsModal
        open={aboutSettingsOpen}
        prefs={prefs}
        effectiveTheme={effectiveTheme}
        onChangePrefs={setPrefs}
        onReplaySplash={handleReplaySplash}
        onClose={() => setAboutSettingsOpen(false)}
      />

      {/* 0-Token Pre-flight Gate: Empty Sources Guidance Modal */}
      <EmptySourcesGateModal
        open={emptySourcesGateOpen}
        onImportSources={() => {
          setEmptySourcesGateOpen(false);
          setSourceDrawerOpen(true);
        }}
        onLoadDemo={handleLoadDemoFromGate}
        onClose={() => setEmptySourcesGateOpen(false)}
      />

      {/* Launch Signature Splash Animation (S write-on -> cinnabar period pop) */}
      {showSplash && (
        <LaunchSplash
          key={splashKey}
          theme={effectiveTheme}
          onComplete={() => setShowSplash(false)}
        />
      )}

      {/* Floating Apple Pill Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 left-1/2 z-[90] px-4 py-2 rounded-full bg-ink/88 text-white text-[12.5px] font-medium shadow-glass-lg backdrop-blur-2xl animate-toast-pop pointer-events-none"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
