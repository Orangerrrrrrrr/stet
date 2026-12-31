import { useEffect, useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck, X } from 'lucide-react';
import { isElectronDesktop } from '../adapters/desktopBridge';
import { ApiConfig, ProviderMode } from '../adapters/types';
import { useAnimatedPresence } from '../utils/useAnimatedPresence';

interface ApiConfigDrawerProps {
  open: boolean;
  config: ApiConfig;
  onChange: (next: ApiConfig) => void;
  onClose: () => void;
}

const OPENAI_PRESETS = [
  {
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    routerModel: 'deepseek-chat',
    auditModel: 'deepseek-chat',
  },
  {
    label: 'SiliconFlow',
    baseUrl: 'https://api.siliconflow.cn/v1',
    routerModel: 'Qwen/Qwen2.5-7B-Instruct',
    auditModel: 'deepseek-ai/DeepSeek-V3',
  },
  {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    routerModel: 'google/gemini-2.5-flash',
    auditModel: 'deepseek/deepseek-chat-v3-0324',
  },
];

export function ApiConfigDrawer({
  open,
  config,
  onChange,
  onClose,
}: ApiConfigDrawerProps) {
  const [showKey, setShowKey] = useState(false);
  const inDesktop = isElectronDesktop();
  const { rendered, exiting } = useAnimatedPresence(open, 230);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!rendered) return null;

  const setMode = (mode: ProviderMode) => {
    onChange({ ...config, mode });
  };

  return (
    <div className="titlebar-no-drag fixed inset-0 z-50 flex justify-end p-3 sm:p-4 pointer-events-none">
      <div
        className={`titlebar-no-drag fixed inset-0 bg-ink/15 backdrop-blur-[3px] ${
          exiting ? 'animate-scrim-out pointer-events-none' : 'animate-scrim-in pointer-events-auto'
        }`}
        onClick={onClose}
      />

      <aside
        className={`titlebar-no-drag relative z-10 w-full max-w-[430px] h-full liquid-glass-drawer rounded-[26px] flex flex-col overflow-hidden ${
          exiting ? 'animate-drawer-slide-out pointer-events-none' : 'animate-drawer-slide pointer-events-auto'
        }`}
      >
        {/* Header */}
        <div className="shrink-0 px-6 py-4 border-b border-hairline flex items-center justify-between">
          <div>
            <h2 className="text-[14.5px] font-semibold text-ink tracking-tight">
              模型协议与 API 配置
            </h2>
            <p className="text-[11.5px] text-muted mt-0.5">
              支持双协议热切换，密钥仅存本地浏览器
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-muted hover:text-ink hover:bg-ink/[0.06] transition-colors"
            aria-label="关闭配置抽屉"
          >
            <X className="w-4 h-4" strokeWidth={1.7} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto editorial-scroll p-6 space-y-5">
          {/* Segmented Control */}
          <div>
            <label className="block text-[11.5px] font-medium text-muted mb-2">
              运行模式
            </label>
            <div className="grid grid-cols-3 p-1 rounded-full bg-ink/[0.05] border border-hairline">
              {(
                [
                  { id: 'demo', label: '演示模式' },
                  { id: 'openai', label: 'OpenAI 兼容' },
                  { id: 'gemini', label: 'Gemini 原生' },
                ] as const
              ).map((tab) => {
                const active = config.mode === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setMode(tab.id)}
                    className={`py-1.5 text-[12px] rounded-full transition-all ${
                      active
                        ? 'bg-white text-ink font-medium shadow-sm'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {config.mode === 'demo' && (
            <div className="rounded-2xl bg-white/75 border border-hairline p-4 space-y-2.5">
              <div className="text-[12px] font-semibold text-navy">
                零 Key 演示模式
              </div>
              <p className="text-[12.5px] leading-relaxed text-ink-secondary">
                无需填写任何 API Key，内置两篇真实深度长稿并完整运行本地确定性引擎：
              </p>
              <ul className="text-[12px] leading-relaxed text-muted space-y-1 pl-4 list-disc">
                <li>0-Token 直接引语字面比对与字符级红绿 Diff</li>
                <li>跨多信源逐字子串校验与自动定位高亮</li>
                <li>改稿采纳、Stet 保留与收纳文件夹完整闭环</li>
              </ul>
            </div>
          )}

          {config.mode === 'openai' && (
            <div className="space-y-4">
              <div>
                <span className="block text-[11.5px] text-muted mb-1.5">
                  快速填充
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {OPENAI_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      onClick={() =>
                        onChange({
                          ...config,
                          openai: {
                            ...config.openai,
                            baseUrl: preset.baseUrl,
                            routerModel: preset.routerModel,
                            auditModel: preset.auditModel,
                          },
                        })
                      }
                      className="text-[11.5px] px-3 py-1 rounded-full bg-white/80 hover:bg-white border border-hairline text-ink-secondary hover:text-ink transition-colors"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11.5px] text-muted mb-1.5">
                  Base URL
                </label>
                <input
                  type="text"
                  value={config.openai.baseUrl}
                  onChange={(e) =>
                    onChange({
                      ...config,
                      openai: { ...config.openai, baseUrl: e.target.value },
                    })
                  }
                  placeholder="https://api.deepseek.com/v1"
                  className="w-full font-mono text-[12px] px-3.5 py-2.5 rounded-xl bg-white/85 border border-hairline focus:border-ink/40 outline-none"
                />
              </div>

              <div>
                <label className="block text-[11.5px] text-muted mb-1.5">
                  API Key
                </label>
                <div className="relative">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={config.openai.apiKey}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        openai: { ...config.openai, apiKey: e.target.value },
                      })
                    }
                    placeholder="sk-..."
                    className="w-full font-mono text-[12px] pl-3.5 pr-10 py-2.5 rounded-xl bg-white/85 border border-hairline focus:border-ink/40 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey(!showKey)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink"
                  >
                    {showKey ? (
                      <EyeOff className="w-4 h-4" strokeWidth={1.6} />
                    ) : (
                      <Eye className="w-4 h-4" strokeWidth={1.6} />
                    )}
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-[11.5px] text-muted mb-1.5">
                    轻量路由模型 (routerModel)
                  </label>
                  <input
                    type="text"
                    value={config.openai.routerModel}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        openai: {
                          ...config.openai,
                          routerModel: e.target.value,
                        },
                      })
                    }
                    className="w-full font-mono text-[12px] px-3.5 py-2.5 rounded-xl bg-white/85 border border-hairline focus:border-ink/40 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11.5px] text-muted mb-1.5">
                    核心核查模型 (auditModel)
                  </label>
                  <input
                    type="text"
                    value={config.openai.auditModel}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        openai: { ...config.openai, auditModel: e.target.value },
                      })
                    }
                    className="w-full font-mono text-[12px] px-3.5 py-2.5 rounded-xl bg-white/85 border border-hairline focus:border-ink/40 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11.5px] text-muted mb-1.5">
                    右轨深度模型（可选，留空同审校模型）
                  </label>
                  <input
                    type="text"
                    value={config.openai.redTeamModel ?? ''}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        openai: {
                          ...config.openai,
                          redTeamModel: e.target.value,
                        },
                      })
                    }
                    placeholder="如 deepseek-reasoner（留空回退至 auditModel）"
                    className="w-full font-mono text-[12px] px-3.5 py-2.5 rounded-xl bg-white/85 border border-hairline focus:border-ink/40 outline-none"
                  />
                  <p className="mt-1 text-[11px] text-muted">
                    整篇仅调用 1 次，可按需填强推理模型如 deepseek-reasoner / gemini-2.5-pro
                  </p>
                </div>
              </div>

              {inDesktop ? (
                <div className="flex items-start gap-2.5 p-3.5 rounded-2xl chip-sage text-[12px]">
                  <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-sage" strokeWidth={1.8} />
                  <div className="leading-relaxed">
                    <div className="font-medium">桌面端主进程直连（免 CORS 限制）</div>
                    <div className="text-[11.5px] opacity-85">
                      独立桌面版自动经主进程发起请求，无需配置跨域代理。
                    </div>
                  </div>
                </div>
              ) : (
                <label className="flex items-start gap-3 p-3.5 rounded-2xl bg-white/70 border border-hairline cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.openai.useProxy}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        openai: { ...config.openai, useProxy: e.target.checked },
                      })
                    }
                    className="mt-0.5 accent-ink"
                  />
                  <div className="text-[12px] leading-relaxed">
                    <div className="font-medium text-ink">
                      启用 Netlify 代理解决跨域 (CORS)
                    </div>
                    <div className="text-muted text-[11.5px]">
                      经 <span className="font-mono">/.netlify/functions/llm-proxy</span> 转发请求
                    </div>
                  </div>
                </label>
              )}
            </div>
          )}

          {config.mode === 'gemini' && (
            <div className="space-y-4">
              <div>
                <label className="block text-[11.5px] text-muted mb-1.5">
                  Base URL
                </label>
                <input
                  type="text"
                  value={config.gemini.baseUrl}
                  onChange={(e) =>
                    onChange({
                      ...config,
                      gemini: { ...config.gemini, baseUrl: e.target.value },
                    })
                  }
                  placeholder="https://generativelanguage.googleapis.com/v1beta"
                  className="w-full font-mono text-[12px] px-3.5 py-2.5 rounded-xl bg-white/85 border border-hairline focus:border-ink/40 outline-none"
                />
              </div>

              <div>
                <label className="block text-[11.5px] text-muted mb-1.5">
                  Gemini API Key
                </label>
                <div className="relative">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={config.gemini.apiKey}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        gemini: { ...config.gemini, apiKey: e.target.value },
                      })
                    }
                    placeholder="AIza..."
                    className="w-full font-mono text-[12px] pl-3.5 pr-10 py-2.5 rounded-xl bg-white/85 border border-hairline focus:border-ink/40 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey(!showKey)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink"
                  >
                    {showKey ? (
                      <EyeOff className="w-4 h-4" strokeWidth={1.6} />
                    ) : (
                      <Eye className="w-4 h-4" strokeWidth={1.6} />
                    )}
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-[11.5px] text-muted mb-1.5">
                    routerModel
                  </label>
                  <input
                    type="text"
                    value={config.gemini.routerModel}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        gemini: {
                          ...config.gemini,
                          routerModel: e.target.value,
                        },
                      })
                    }
                    className="w-full font-mono text-[12px] px-3.5 py-2.5 rounded-xl bg-white/85 border border-hairline focus:border-ink/40 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11.5px] text-muted mb-1.5">
                    auditModel
                  </label>
                  <input
                    type="text"
                    value={config.gemini.auditModel}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        gemini: { ...config.gemini, auditModel: e.target.value },
                      })
                    }
                    className="w-full font-mono text-[12px] px-3.5 py-2.5 rounded-xl bg-white/85 border border-hairline focus:border-ink/40 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11.5px] text-muted mb-1.5">
                    右轨深度模型（可选，留空同审校模型）
                  </label>
                  <input
                    type="text"
                    value={config.gemini.redTeamModel ?? ''}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        gemini: {
                          ...config.gemini,
                          redTeamModel: e.target.value,
                        },
                      })
                    }
                    placeholder="如 gemini-2.5-pro（留空回退至 auditModel）"
                    className="w-full font-mono text-[12px] px-3.5 py-2.5 rounded-xl bg-white/85 border border-hairline focus:border-ink/40 outline-none"
                  />
                  <p className="mt-1 text-[11px] text-muted">
                    整篇仅调用 1 次，可按需填强推理模型如 deepseek-reasoner / gemini-2.5-pro
                  </p>
                </div>
              </div>

              {inDesktop ? (
                <div className="flex items-start gap-2.5 p-3.5 rounded-2xl chip-sage text-[12px]">
                  <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-sage" strokeWidth={1.8} />
                  <div className="leading-relaxed">
                    <div className="font-medium">桌面端主进程直连（免 CORS 限制）</div>
                    <div className="text-[11.5px] opacity-85">
                      独立桌面版自动经主进程请求 Gemini API，无浏览器跨域拦截。
                    </div>
                  </div>
                </div>
              ) : (
                <label className="flex items-start gap-3 p-3.5 rounded-2xl bg-white/70 border border-hairline cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.gemini.useProxy}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        gemini: { ...config.gemini, useProxy: e.target.checked },
                      })
                    }
                    className="mt-0.5 accent-ink"
                  />
                  <div className="text-[12px] leading-relaxed">
                    <div className="font-medium text-ink">
                      启用 Netlify 代理解决跨域 (CORS)
                    </div>
                    <div className="text-muted text-[11.5px]">
                      解决自定义反代域名的浏览器跨域拦截
                    </div>
                  </div>
                </label>
              )}
            </div>
          )}

          <div className="flex items-start gap-2.5 text-[11.5px] text-muted rounded-2xl bg-ink/[0.03] p-3.5">
            <Lock className="w-3.5 h-3.5 mt-0.5 shrink-0 text-sage" strokeWidth={1.7} />
            <p className="leading-relaxed">
              {inDesktop
                ? 'API 密钥经系统 safeStorage 加密保存于本机应用目录，草稿与设置不上传任何第三方服务器。'
                : '所有密钥与草稿仅存储在当前浏览器本地，不上传任何第三方服务器。'}
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-hairline flex justify-end bg-white/40">
          <button
            onClick={onClose}
            className="text-[13px] font-medium bg-ink text-white px-5 py-2 rounded-full hover:bg-ink/90 transition-colors"
          >
            完成
          </button>
        </div>
      </aside>
    </div>
  );
}
