import { useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  FileText,
  FolderKanban,
  FolderPlus,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { ProjectWorkspace } from '../adapters/types';
import { useAnimatedPresence } from '../utils/useAnimatedPresence';

interface ProjectDrawerProps {
  open: boolean;
  projects: ProjectWorkspace[];
  activeProjectId: string;
  onClose: () => void;
  onSelectProject: (projectId: string) => void;
  onCreateProject: (name: string) => void;
  onRenameProject: (projectId: string, name: string) => void;
  onDeleteProject: (projectId: string) => void;
}

export function ProjectDrawer({
  open,
  projects,
  activeProjectId,
  onClose,
  onSelectProject,
  onCreateProject,
  onRenameProject,
  onDeleteProject,
}: ProjectDrawerProps) {
  const [newName, setNewName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const { rendered, exiting } = useAnimatedPresence(open, 230);

  useEffect(() => {
    if (!open) {
      setRenamingId(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!rendered) return null;

  const handleCreate = () => {
    const trimmed = newName.trim() || `专题项目 ${projects.length + 1}`;
    onCreateProject(trimmed);
    setNewName('');
    onClose();
  };

  return (
    <div className="titlebar-no-drag fixed inset-0 z-50 flex justify-start p-3 sm:p-4 pointer-events-none">
      <div
        className={`titlebar-no-drag fixed inset-0 bg-ink/12 backdrop-blur-[4px] ${
          exiting ? 'animate-scrim-out pointer-events-none' : 'animate-scrim-in pointer-events-auto'
        }`}
        onClick={onClose}
      />

      <aside
        className={`titlebar-no-drag relative z-10 w-full max-w-[440px] h-full liquid-glass-drawer rounded-[26px] flex flex-col overflow-hidden ${
          exiting ? 'animate-drawer-left-out pointer-events-none' : 'animate-drawer-left pointer-events-auto'
        }`}
      >
        {/* Header */}
        <div className="shrink-0 px-5 py-4 border-b border-hairline flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-white/75 border border-white/90 flex items-center justify-center text-navy shadow-xs">
              <FolderKanban className="w-4 h-4" strokeWidth={1.7} />
            </div>
            <div>
              <h2 className="text-[14.5px] font-semibold text-ink tracking-tight">
                项目管理
              </h2>
              <p className="text-[11.5px] text-muted">
                每个项目的稿件与原始资料独立隔离，互不冲突
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-muted hover:text-ink hover:bg-white/75 transition-colors"
            aria-label="关闭项目管理"
          >
            <X className="w-4 h-4" strokeWidth={1.8} />
          </button>
        </div>

        {/* Create New Project Input */}
        <div className="shrink-0 px-5 py-4 border-b border-hairline bg-white/35 space-y-2">
          <label className="block text-[11.5px] font-medium text-ink-secondary">
            新建独立项目
          </label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreate();
              }}
              placeholder="输入项目名（如：2026 财报深度专题）"
              className="flex-1 text-[13px] px-3.5 py-2 rounded-full bg-white/85 border border-white/90 focus:border-navy/40 outline-none placeholder:text-muted/65"
            />
            <button
              onClick={handleCreate}
              className="shrink-0 inline-flex items-center gap-1.5 text-[12.5px] font-medium px-4 py-2 rounded-full bg-ink text-white hover:bg-ink/88 shadow-xs transition-all active:scale-95"
            >
              <FolderPlus className="w-3.5 h-3.5" strokeWidth={1.9} />
              <span>新建</span>
            </button>
          </div>
        </div>

        {/* Existing Projects List */}
        <div className="flex-1 overflow-y-auto editorial-scroll p-4 space-y-2.5">
          <div className="px-1 text-[11.5px] font-medium text-muted">
            已有项目 ({projects.length})
          </div>

          {projects.map((proj) => {
            const active = proj.id === activeProjectId;
            const isRenaming = renamingId === proj.id;

            return (
              <div
                key={proj.id}
                onClick={() => {
                  if (!isRenaming) {
                    onSelectProject(proj.id);
                    onClose();
                  }
                }}
                className={`group rounded-2xl p-3.5 border transition-all cursor-pointer ${
                  active
                    ? 'bg-white/90 border-navy-border shadow-sm ring-1 ring-navy/15'
                    : 'bg-white/55 hover:bg-white/85 border-white/85'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    {isRenaming ? (
                      <div
                        className="flex items-center gap-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="text"
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && renameDraft.trim()) {
                              onRenameProject(proj.id, renameDraft.trim());
                              setRenamingId(null);
                            } else if (e.key === 'Escape') {
                              setRenamingId(null);
                            }
                          }}
                          autoFocus
                          className="flex-1 text-[13px] font-medium px-2.5 py-1 rounded-lg bg-white border border-navy/40 outline-none"
                        />
                        <button
                          onClick={() => {
                            if (renameDraft.trim()) {
                              onRenameProject(proj.id, renameDraft.trim());
                            }
                            setRenamingId(null);
                          }}
                          className="w-7 h-7 rounded-full bg-navy text-white flex items-center justify-center"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span className="text-[13.5px] font-semibold text-ink truncate">
                          {proj.name}
                        </span>
                        {active && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full chip-navy shrink-0">
                            当前
                          </span>
                        )}
                      </div>
                    )}

                    <div className="mt-1.5 flex items-center gap-3 text-[11.5px] text-muted">
                      <span className="inline-flex items-center gap-1">
                        <FileText className="w-3 h-3" strokeWidth={1.7} />
                        {proj.drafts.length} 篇稿件
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <BookOpen className="w-3 h-3" strokeWidth={1.7} />
                        {proj.sources.length} 份资料
                      </span>
                    </div>
                  </div>

                  {!isRenaming && (
                    <div
                      className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        onClick={() => {
                          setRenamingId(proj.id);
                          setRenameDraft(proj.name);
                        }}
                        className="w-7 h-7 rounded-full flex items-center justify-center text-muted hover:text-ink hover:bg-ink/[0.06]"
                        title="重命名项目"
                      >
                        <Pencil className="w-3.5 h-3.5" strokeWidth={1.7} />
                      </button>
                      {projects.length > 1 && (
                        <button
                          onClick={() => onDeleteProject(proj.id)}
                          className="w-7 h-7 rounded-full flex items-center justify-center text-muted hover:text-cinnabar hover:bg-cinnabar-soft"
                          title="删除项目"
                        >
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.7} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </aside>
    </div>
  );
}
