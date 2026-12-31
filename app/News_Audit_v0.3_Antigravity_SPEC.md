# 深度报道双轨审校台（News Audit Workbench）v0.3 MVP 技术规格与执行文档

> **文档定位**：本文档为 v0.3 MVP 的完整工程规格书（PRD + 架构契约 + Prompt 规范 + 确定性校验逻辑 + 视觉规范），可直接交付 Antigravity 从零脚手架构建、联调并部署至 Netlify。
> **迭代背景**：基于 v0.1（温室单句基线）与 v0.2（地狱长文压测）的实测复盘，v0.3 重点用**工程化确定性兜底**解决 Prompt 逼近上限后暴露的 4 类硬伤：
> 1. 右轨控字失准（自报字数错误）与格式越界（多出寒暄头尾）→ 引入 **Structured JSON Schema** 强约束；
> 2. 单段原文依据无法覆盖双源冲突（如官方口径 vs 员工举证）→ 升级为 **多证据数组 `verbatim_quotes: string[]`**；
> 3. 直接引语字面篡改与模型微幻觉 → 引入 **0 Token 直接引语代码比对** + **原文依据双层子串硬校验** + **修改建议引号闭合检查**；
> 4. 整篇长稿成本与延迟控制 → 引入 **拆句路由跳过纯修辞句** + **流式逐卡渲染** + **全链路观测日志导出**。

---

## 1. 技术栈与项目结构（纯前端轻量架构，开箱兼容 Netlify）

* **框架**：Vite + React 18 + TypeScript + Tailwind CSS（不使用厚重组件库，手写克制的编辑部排版组件）
* **图标**：`lucide-react`（极细线条，1.5px stroke）
* **状态持久化**：`localStorage`（仅存用户本地 API 配置、历史草稿暂存与评测反馈日志，零后端依赖）
* **可选反代**：附带单文件 `netlify/functions/llm-proxy.ts`，用于规避部分中转站浏览器 CORS 限制
* **推荐目录结构**：
```text
news-audit-v03/
├── src/
│   ├── adapters/
│   │   ├── llmClient.ts          # 统一模型调用层（支持 OpenAI兼容 / Gemini原生 一键切换）
│   │   └── types.ts              # 严格 TypeScript 与 JSON Schema 类型定义
│   ├── engine/
│   │   ├── preprocessor.ts       # 纯代码：分句、字符偏移索引、剥离用户施压/备注语境
│   │   ├── quoteMatcher.ts       # 纯代码：0 Token 直接引语精确比对与字符级 Diff
│   │   ├── router.ts             # 路由层：识别 FACT_DATA / ATTRIBUTION / ARGUMENT / SKIP_RHETORIC
│   │   ├── leftAudit.ts          # 左轨：闭卷事实与信源核查（多证据数组 + JSON Schema）
│   │   ├── rightRedTeam.ts       # 右轨：隔离式红队审稿（强字段约束 + 禁用具体机构缩写）
│   │   ├── guardrails.ts         # 纯代码：原文依据双层子串硬校验 + 引号配对后处理
│   │   └── pipeline.ts           # 主编排器：并发调度、流式回调、耗时与 Token 成本统计
│   ├── data/
│   │   └── demoCases.ts          # 内置 2 篇零 Key 演示长稿（融合 v0.2 H01-H08 & R09 真实考点）
│   ├── components/
│   │   ├── TopTelemetryBar.tsx   # 顶部极简指标带（耗时、路由省流%、代码校验率、预估成本、API抽屉）
│   │   ├── LeftEditorPane.tsx    # 左侧工作区（多信源标签页 + 待审草稿区 + 句子高亮锚点）
│   │   ├── RightAuditPane.tsx    # 右侧卡片流（左轨事实卡 / 0-Token引语卡 / 右轨红队卡 + 反馈按钮）
│   │   └── ApiConfigDrawer.tsx   # 双协议 API 配置抽屉（OpenAI兼容 / Gemini原生 / 演示模式）
│   └── App.tsx
├── netlify/
│   └── functions/
│       └── llm-proxy.ts          # 可选：解决部分国内中转站 CORS 问题
└── package.json
```

---

## 2. 多协议模型适配层（双接口自由切换）

在右上角 `API 配置抽屉` 中提供三种运行模式，配置保存在 `localStorage`：

### 模式 A：OpenAI 兼容协议（DeepSeek / 国内中转 / OpenRouter / SiliconFlow）
* **配置项**：
  * `baseUrl`（默认 `https://api.deepseek.com/v1`，允许自由替换任意国内中转地址）
  * `apiKey`（本地密码框输入，不上传任何第三方服务器）
  * `routerModel`（轻量路由模型，如 `deepseek-chat`）
  * `auditModel`（核心核查模型，如 `deepseek-chat` 或 `deepseek-reasoner`）
* **请求规范**：调用 `${baseUrl}/chat/completions`，强制开启 `response_format: { type: "json_object" }`；左轨 `temperature: 0.1`，右轨 `temperature: 0.2`。同时记录 `usage.prompt_tokens` 与 `usage.completion_tokens`。

### 模式 B：Google Gemini 原生协议
* **配置项**：
  * `baseUrl`（默认 `https://generativelanguage.googleapis.com/v1beta`，支持填反代域名）
  * `apiKey`
  * `routerModel`（如 `gemini-2.5-flash`）
  * `auditModel`（如 `gemini-2.5-flash` 或 `gemini-2.5-pro`）
* **请求规范**：调用 `${baseUrl}/models/${model}:generateContent?key=${apiKey}`，通过 `systemInstruction` 传入系统提示词，`generationConfig` 强制设置 `responseMimeType: "application/json"` 与对应 `responseSchema`；读取 `usageMetadata.promptTokenCount` 与 `candidatesTokenCount`。

### 模式 C：内置演示模式（Zero-Key Demo Mode）
* 默认无 Key 时可直接点击「加载演示稿件并运行」，按真实流式节奏回放完整的分句高亮、0 Token 引语拦截、左轨多证据溯源、右轨红队卡片与观测指标，方便作品集展示与面试官直接体验。

---

## 3. 四阶段核心流水线与代码硬兜底规范

### Stage 0：确定性预处理与防讨好隔离（100% 纯代码，0 Token）
1. **多信源管理**：左侧支持添加多个原始资料卡片（如 `信源A：官方声明`、`信源B：离职员工采访`），每个信源带独立 `source_id` 与标题。
2. **句子切分与偏移定位**：按中文/英文句末标点（`。！？` 且不切断引号内部）将待审草稿切分为 `Sentence[]`，记录精确 `char_start` 与 `char_end`。
3. **反讨好物理隔离**：界面如果提供“作者备注/编辑说明”输入栏，**严禁将该字段拼接进任何模型 Prompt**，从物理上彻底根治施压语境泄露。

### Stage 1：直接引语 0-Token 代码拦截 + 轻量路由省流
1. **直接引语硬比对（`quoteMatcher.ts`，纯代码，0 Token）**：
   * 正则提取草稿中所有双引号 `“([^”]{6,})”` 或 `「([^」]{6,})」` 内容。
   * 对原始资料做标点归一化（统一全半角与单双引号）后检查是否存在完全匹配子串：
     * **完全匹配**：标记为 `QUOTE_EXACT_MATCH`（零成本直接过关）。
     * **高度相似但字面被篡改**（如编辑距离/相似度 ≥ 0.45 但非完全一致，典型如 `H06` 把“不会考虑…但会持续评估”改成“绝不会考虑…也不会迎合”）：**不调大模型，0ms 直接生成一张 `DIRECT_QUOTE_TAMPERED` 红色卡片**，并在卡片中渲染字符级红绿 Diff 对照！
     * **原文完全未出现该引语**：交由左轨核查判定是否属于无中生有。
2. **批量句级路由（`router.ts`，单次轻量模型调用）**：
   * 将整篇草稿的编号句子列表一次性发给 `routerModel`，返回严格 JSON 数组，每句归类为：
     * `FACT_DATA`（含数字、时间、实体归属、事件事实 → 左轨）
     * `ATTRIBUTION`（含“称/表示/透露/证实/调研显示” → 左轨）
     * `ARGUMENT`（核心定性判断、因果推演、行业趋势断言 → 右轨红队）
     * `SKIP_RHETORIC`（纯描写、过渡句、修辞 → **直接跳过，不触发昂贵审校**）
   * 路由完成后，立即在左侧草稿区将待检句子淡色标亮，并在顶部指标带刷新 `路由省流：跳过 X/Y 句（预计节省 Z% Token）`。

### Stage 2：双轨并发审校与严格 JSON Schema

#### 左轨：闭卷事实与信源核查（并发上限 3，流式吐卡）
* **System Prompt（v0.3 工程版）**：
```text
你是一名克制、精准的深度报道事实核查编辑。严格以【原始资料列表】为唯一事实基准，核查【待审句子】是否存在事实失真、信源越界或过度推断。

铁律：
1. 绝对闭卷：严禁使用背景常识脑补原始资料未提及的任何细节（赛事等级、技术机制、机构头衔等）。
2. 禁止洁癖式挑刺：新闻导语允许合理压缩、信息取舍和等价换算。只要未造成事实歪曲、范围扩大、方向颠倒或无中生有，必须判 VERIFIED。
3. 多信源冲突红线：若多份原始资料存在相互矛盾的表述（如官方声明 vs 员工举证），草稿仅采信单方写成客观定论，或把外媒匿名传闻升级为官方证实，必须判 ATTRIBUTION_ERROR，并在 verbatim_quotes 中同时摘录冲突双方的原句。
4. 证据红线：verbatim_quotes 数组中的每条字符串必须 100% 逐字逐标点复制自对应原始资料的连续原句，严禁插入“另据”等过渡词或改动引号；无依据时传空数组 []。
5. 最小修改红线：suggested_fix 必须在待审句子的原有句式上做最小外科手术修改，严禁整段复读原始资料；若为 VERIFIED 则传 null。

严格输出如下 JSON，不要输出任何 Markdown 之外的多余说明：
{
  "claim_id": "string",
  "status": "VERIFIED | DETAIL_DRIFT | ATTRIBUTION_ERROR | OVERCLAIM | UNSUPPORTED",
  "evidence_list": [
    {
      "source_id": "string",
      "verbatim_quote": "string (100%逐字复制连续原句)"
    }
  ],
  "error_reason": "string (不超过2句话，VERIFIED时为空字符串)",
  "suggested_fix": "string | null (基于原句式的最小改动，VERIFIED时为null)"
}
```

#### 右轨：隔离式红队审稿（单次独立调用，针对整稿提取出的 `ARGUMENT` 集合）
* **System Prompt（v0.3 工程版）**：
```text
你是一名冷峻、客观的资深深度报道审稿总编。对记者稿件中的核心论点进行匿名逻辑与视角压力测试，输出将直接渲染为前端窄幅结构化卡片。

硬性约束：
1. 禁止寒暄、禁止表扬、禁止末尾追问，严格只返回 JSON。
2. 先剥离修辞还原为冷冰冰的 neutralized_proposition，再直击最致命的漏洞。
3. 严禁专业幻觉：missing_source_roles 只能写信源角色类别（如“独立第三方检测机构”“极端工况实测车主”），严禁举例任何具体机构名称或英文缩写。
4. 每条 fatal_flaws 严格控制在 35 字以内，最多 3 条；publish_redline 控制在 60 字以内。

严格输出如下 JSON：
{
  "neutralized_proposition": "string (1句话剥离修辞的核心主张)",
  "defect_tags": ["SINGLE_SOURCE_BIAS" | "LOGIC_LEAP" | "LOADED_FRAMING" | "MISSING_COUNTER_EVIDENCE" | "UNVERIFIED_PREMISE"],
  "fatal_flaws": ["string (每条<=35字，最多3条)"],
  "missing_source_roles": ["string (仅角色类别，严禁具体机构名，最多3项)"],
  "publish_redline": "string (1句话二选一发刊红线：补齐某类证据或措辞降级)"
}
```

### Stage 3：确定性后处理硬校验（`guardrails.ts`，100% 纯代码）
1. **原文依据双层子串校验**：
   * 拿到左轨返回的每一条 `verbatim_quote`，先在对应 `source_id` 原文中做 **Tier 1 严格子串比对**；若失败，再做 **Tier 2 标点归一化比对**（容忍单双引号/全半角差异，但不容忍任何增删改字）。
   * 若 Tier 1 & Tier 2 均失败：标记 `quote_guardrail_status = "FAILED_HALLUCINATION"`，自动触发 **1 次静默纠偏重试**（把失败片段退回模型要求重新逐字提取）；若仍失败，前端卡片显示红色警告角标 **`[代码校验拦截：模型摘录与原文不符]`**，并计入顶部“代码硬校验通过率”指标。
2. **标点闭合后处理校验**：
   * 自动检测 `suggested_fix` 中的中文双引号 `“”`、书名号 `《》`、括号 `（）` 是否成对闭合；若如 v0.2 `H06` 漏掉末尾 `”`，自动修复或在卡片上标记 `auto_repaired: true`。
3. **字数硬截断与观测**：
   * 前端直接用 `.length` 统计右轨卡片真实字数（绝不采信模型自报字数），若单条超长在观测日志中记录 `format_overflow: true`。

---

## 4. UI / 交互与高审美视觉规范（克制编辑部质感）

* **整体基调**：瑞士档案室 / 现代独立报刊审稿台风格（Editorial Print-Desk Aesthetic），**严禁廉价 2D 渐变、霓虹发光边框、花哨 3 栏营销卡片**。
* **配色系统**：
  * 画布底色：暖白纸张色 `#F6F5F0`（叠加 2% 极微弱 SVG 细微纸张颗粒纹理，保持屏幕呼吸感）
  * 卡片与编辑区：纯白 `#FFFFFF` + 1px 极细发丝分割线 `#E3E1D8`
  * 主墨色：`#171717`（正文），次要元数据：`#6B6A65`（等宽字体 `JetBrains Mono` / `SF Mono` 显示坐标、耗时、Token）
  * 功能语义色（极度克制，仅用于状态标签与原文下划线）：
    * 事实/引语硬伤：暗朱砂红 `#B43C2E`（浅底 `#FDF2F0`）
    * 信源越界/红队警示：深空藏蓝 `#1E3A5F`（浅底 `#F0F4F8`）
    * 代码硬校验通过 / 忠实：冷灰绿 `#2D6A4F`
* **双栏联动交互（带物理阻尼感）**：
  * 顶部 48px 极简指标带：左侧项目名 + 模式切换（演示模式 / 实测模式），中间实时滚动等宽数字指标（耗时 / 路由省流 / 逐字校验率 / 预估费用），右侧 `API 配置` 与 `导出评测日志`。
  * 左侧（52% 宽度）：上半区为**可切换多信源原始资料面板**（支持一键新增信源），下半区为**待审草稿编辑/阅读视图**；审校开始后草稿自动切换为带下划线锚点的审阅视图。
  * 右侧（48% 宽度）：分两页签或上下分区展示 **左轨·事实与引语核查卡** 与 **右轨·红队压力测试卡**。
  * **双向锚点高亮**：点击右侧任意卡片，左侧平滑滚动（带低通阻尼缓动）并同时高亮**草稿中的对应句子**以及**原始资料中所有通过代码校验的 `verbatim_quotes` 原文片段**（支持跨信源自动切换标签页高亮，如 `H03` 点击信源 B 依据直接切去信源 B 高亮）。
* **群测反馈闭环（每张卡片底部）**：
  * 三个极轻胶囊按钮：`有效抓虫` / `误报` / `吹毛求疵`，外加点击展开的一行短备注框。
  * 点击顶部 **`导出评测日志`**，一键下载标准 JSON（含模型名、版本、总耗时、首卡耗时、路由跳过率、代码校验通过率、Token 消耗、每张卡片的人工反馈标注），直接回流你的 Eval 迭代账本。

---

## 5. 内置 2 篇零 Key 演示样例（`demoCases.ts`）

要求在 `demoCases.ts` 中预置两篇可直接点击运行的完整样例，确保无 API Key 也能完整演示产品核心价值：
1. **样例一：《固态电池与企业裁员双源深度稿》**（融合 `H01` 合理删节 + `H02` 实体研发占比错位 + `H03` 官方/员工双源冲突 + `H06` 直接引语 0-Token 篡改拦截 + `R09` 单源公关红队压测，涵盖全部 5 种机制）。
2. **样例二：《亚太航线与城市马拉松综合报道》**（融合 `H05` 时间基准偷换 + `H07` 常识顺手补全 + 3 句纯修辞过渡句展示路由省流效果）。
