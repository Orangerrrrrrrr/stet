# Stet.

> 严肃长文闭卷双轨审校台 — *「克制的编辑，而非越界的代笔」*

**Stet** 取自传统报刊校对符号「照原样保留」。面向自带原始资料源的严肃长文场景（**深度报道 / 学术论文 / 行研报告**），以确定性代码护栏配合克制的双轨大模型分工，完成事实核查、直接引语逐字比对与红队逻辑压测，并将最终修改决定权（**采纳修改** vs **保留原句 Stet**）交还给作者。

- **在线体验（Netlify Web 版）**：https://stet-news-audit.netlify.app （内置 2 篇零 Key 演示稿件，打开即测）
- **Windows 客户端下载**：[GitHub Releases v0.5.1](https://github.com/Orangerrrrrrrr/stet/releases/tag/v0.5.1)（提供安装版 `Stet Setup 0.5.1.exe` 与免安装便携版 `Stet 0.5.1.exe`）
- **当前版本**：`v0.5.1`
- **制作人**：W1cheng · MIT License

---

## 为什么做 Stet？

通用大模型直接审稿时，往往同时踩中四个问题：编造不存在的原文依据、顺从编辑/作者的施压语境改口、控字失准且爱吹毛求疵、长稿并发时整篇崩溃。Stet 将流水线拆为 **代码确定性护栏** 与 **双轨隔离模型** 的四层结构：

```text
原始资料 (PDF / DOCX / TXT / MD) + 待审草稿
                │
                ▼
Stage 0 · 确定性预处理与物理隔离 (0 Token)
   ├── 保留 char_start/char_end 的偏移量切句（保护引号与学术缩写 et al. / Fig. / p < 0.05）
   └── 物理剥离编辑备注 / 施压语境，绝不传入任何模型 Prompt
                │
                ▼
Stage 1 · 0-Token 直接引语硬比对 + 轻量句级路由
   ├── 1A quoteMatcher.ts：双引号引语字符级 Diff，疑似篡改 0ms 直接拦截
   └── 1B router.ts：四分类分诊（FACT_DATA / ATTRIBUTION / ARGUMENT / SKIP_RHETORIC）
                │
        ┌───────┴───────────────────────────┐
        ▼                                   ▼
Stage 2L · 左轨闭卷事实与信源核查        Stage 2R · 右轨隔离式领域红队
   ├── 逐位比对、派生比例心算验算           ├── 领域契约（深度报道 / 学术论文 / 行研报告）
   ├── 支持多信源冲突联合取证               ├── [Sxx] 句号锚定 + 硬伤红线/可选建议分级
   └── >35 句自动切换 PARAGRAPH_BATCH      └── 支持独立强推理模型槽位 (redTeamModel)
        │
        ▼
Stage 3 · 确定性硬校验护栏 (0 Token)
   ├── 双层逐字子串硬校验（Tier 1 精确 + Tier 2 归一化，失败静默重试 1 次）
   ├── VERIFIED 卡数字/比值交叉复核（拦截换位数字与算错比例，放行合理约数）
   ├── 修改建议成对标点自动闭合
   └── 本地实测字数替代模型自报字数
```

---

## 核心特性（截至 v0.5.1）

- **三套领域契约**：`深度报道`、`学术论文`、`行研报告` 各自注入专属核查焦点、红队 `defect_tags` 与负向防误报约束（例如：行研场景不再对已审计年报误报「缺乏独立财务审计」）。
- **自适应长文与大资料检索**：资料超阈值时切换引用优先的自适应检索（`ADAPTIVE_RAG`）；左轨待审 `> 35` 句自动切入自然段批审（`PARAGRAPH_BATCH`），配合 429/5xx 指数退避与单卡重试兜底。
- **数字与算术双保险**：Prompt 明确逐位比对、派生值心算验算与约数容差；`guardrails.ts` 在零 Token 消耗下对 `VERIFIED` 卡复核换位数字、错算比值与离谱约数。
- **红队分级与布局优化**：右轨输出区分 `CRITICAL`（硬伤红线）与 `ADVISORY`（体裁可选建议）；右栏将待处理风险卡固定置顶，「通过项」折叠区锚定底部并限制高度。
- **客户端多文档解析**：支持拖入多份 PDF / DOCX / TXT / Markdown，PDF 逐页解析每 2 页主动让出主线程并实时显示页级进度。
- **纯净审校 & Eval 观测双模式**：右上角一键切换观测模式，支持导出包含 `telemetry` 与 `resolutions`（采纳数 / Stet 数 / 待审数 / 采纳率）的评测 JSON。
- **本地优先隐私**：全部项目、稿件、资料与审校记录仅存本地；支持 OpenAI 兼容协议、Google Gemini 原生协议及零 Key 演示模式。桌面端另内置 Electron 壳与系统 `safeStorage` 密钥加密。

---

## 仓库结构

```text
stet/
├── app/
│   ├── src/
│   │   ├── adapters/          # 双协议 LLM 客户端、桌面桥接与严格类型定义
│   │   ├── engine/            # preprocessor / quoteMatcher / router / leftAudit / rightRedTeam / guardrails / sourceRetriever / pipeline
│   │   ├── components/        # 左右工作台、资料抽屉、项目抽屉、Eval 遥测与配置面板
│   │   ├── data/              # 内置 2 篇零 Key 演示长稿
│   │   └── utils/             # 文档解析、本地持久化与排版偏好
│   ├── electron/              # Electron 桌面端壳（同源打包支持 NSIS / Portable）
│   └── netlify/functions/     # 可选 CORS 代理（llm-proxy.ts）
├── docs/
│   └── stet_v0_4_0.md         # 阶段复盘与同模型 A/B 架构评测底稿
└── evals/                     # 早期评测记录表格（v0.1 / v0.2）
```

---

## 本地运行与构建

环境要求：Node.js 18+

```bash
cd app
npm install

# Web 开发模式
npm run dev

# 类型检查与生产构建
npx tsc -p tsconfig.json --noEmit
npx tsc -p tsconfig.netlify.json --noEmit
npm run build
```

### Electron 桌面端（已提供预编译下载）

可直接前往 [GitHub Releases v0.5.1](https://github.com/Orangerrrrrrrr/stet/releases/tag/v0.5.1) 下载完整 Windows 客户端（免浏览器 CORS、支持系统 `safeStorage` 加密存 Key、右下角无平台徽标遮挡）：
- `Stet Setup 0.5.1.exe` — Windows NSIS 安装版
- `Stet 0.5.1.exe` — Windows 免安装便携版

如需本地开发或自行打包：

```bash
cd app
npm run electron:dev     # 本地热更新桌面端
npm run electron:build   # 产出 Windows NSIS 安装包与 Portable 便携版
```

---

## 量化评测与演进

详见 [docs/stet_v0_4_0.md](./docs/stet_v0_4_0.md) 及 `evals/` 目录：

- **v0.1 → v0.2**：逐字引语校验率 `66.7%` → **`100%`**，右轨耗时 `21.0s` → **`5.0s (-76.2%)`**，消除施压语境泄露与机构缩写幻觉。
- **v0.3.4 → v0.4.0**（1,708 字 / 31 句实测）：5 处预设硬伤 **`5/5 (100%)`** 命中，单篇耗时 **`6.39s`**、成本 **`$0.0105`**，逐字校验 **`100%`**；同模型 `deepseek-chat` 切换领域契约后，右轨产出结构性代差并彻底消除「缺独立审计」误报。
- **v0.5.0 → v0.5.1**：完成自适应检索、长文批审、数字换位/比值确定性复核、红队硬伤/建议分级、`Eval` 采纳率导出与多 PDF 防卡顿优化。

---

## License

[MIT](./LICENSE) © 2027 W1cheng
