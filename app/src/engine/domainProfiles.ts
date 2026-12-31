import { AuditDomain, DefectTag } from '../adapters/types';

export type { AuditDomain };

export interface DomainProfile {
  id: AuditDomain;
  label: string;
  shortLabel: string;
  /** Left-rail fact-check focus injected into LEFT_AUDIT system prompt */
  leftAuditFocus: string[];
  /** Left-rail negative constraints to suppress false positives */
  leftNegativeConstraints: string[];
  /** Exclusive right-rail defect_tags enum for this domain */
  defectTags: readonly DefectTag[];
  /** Right-rail checklist & focus */
  rightRedTeamChecklist: string[];
  /** Right-rail negative constraints */
  rightNegativeConstraints: string[];
  /** Right-rail severity grading policy distinguishing CRITICAL flaws vs ADVISORY suggestions */
  rightSeverityGuidance: string;
  /** UI labels */
  ui: {
    redTeamTitle: string;
    redlineLabel: string;
    academicTip?: string;
  };
  /** Concise routing domain hint */
  routerHint: string;
}

export const DEFAULT_AUDIT_DOMAIN: AuditDomain = 'journalism';

export const AUDIT_DOMAIN_ORDER: readonly AuditDomain[] = [
  'journalism',
  'academic',
  'research',
];

export const DEFECT_TAG_LABELS: Record<DefectTag, string> = {
  // Journalism
  SINGLE_SOURCE_BIAS: '单一信源偏倚',
  MISSING_RIGHT_OF_REPLY: '缺失回应权',
  LOADED_FRAMING: '立场先行',
  LOGIC_LEAP: '因果跨度过大',
  // Academic
  CAUSAL_OVERCLAIM: '因果过度推断',
  SAMPLE_GENERALIZATION: '样本过度泛化',
  CHERRY_PICKING: '选择性举证',
  CONCEPT_DRIFT: '概念口径漂移',
  // Research
  METRIC_MISMATCH: '口径指标错位',
  EXTRAPOLATION_RISK: '线性外推风险',
  MISSING_BENCHMARK: '缺少对标基准',
  SURVIVORSHIP_BIAS: '幸存者偏差',
  // Legacy v0.3 tags kept for demo/backward compatibility
  MISSING_COUNTER_EVIDENCE: '缺少反证视角',
  UNVERIFIED_PREMISE: '前提未证实',
};

export const DOMAIN_PROFILES: Record<AuditDomain, DomainProfile> = {
  journalism: {
    id: 'journalism',
    label: '深度报道',
    shortLabel: '深度报道',
    leftAuditFocus: [
      '直接引语保真：核对受访者原话是否逐字忠实，严禁强化语气词或篡改转折含义。',
      '时间、人物与机构归属：核查数字、比例、日期、主体头衔及事件发生时间线是否与原始资料一致。',
      '多源冲突呈现：若官方口径与员工/第三方举证存在矛盾，草稿仅采信单方写成客观定论，或把匿名传闻升级为官方证实，必须判 ATTRIBUTION_ERROR 并在 evidence_list 中同时摘录冲突双方原句。',
    ],
    leftNegativeConstraints: [
      '禁止洁癖式挑刺：不对正常新闻导语精简、合法删节与等价换算吹毛求疵。',
      '只要未造成事实歪曲、范围扩大、方向颠倒或无中生有，必须判 VERIFIED。',
    ],
    defectTags: [
      'SINGLE_SOURCE_BIAS',
      'MISSING_RIGHT_OF_REPLY',
      'LOADED_FRAMING',
      'LOGIC_LEAP',
    ],
    rightRedTeamChecklist: [
      '核查论点是否依赖单一信源宣传口径，缺少独立交叉印证。',
      '核查涉及负面指控或争议时，是否缺失涉事方/关键当事人的回应权。',
      '核查是否存在情绪化定性、立场先行或从个案跳跃到行业结论的逻辑断层。',
    ],
    rightNegativeConstraints: [
      '严禁举例任何具体机构名称或英文缩写；missing_source_roles 只能写信源角色类别（如“独立第三方检测机构”“涉事企业公开回应”）。',
    ],
    rightSeverityGuidance:
      '事实/逻辑自相矛盾、以偏概全、无依据定性指控、单一宣传口径写成客观定论或缺失关键回应权，标为 CRITICAL（硬伤红线）；单店/个案人物特写视角、行业观察口吻、开篇叙事切口等深度报道体裁常规写法，一律归为 ADVISORY（可选建议），严禁标红为致命漏洞。',
    ui: {
      redTeamTitle: '红队逻辑压测',
      redlineLabel: '发刊红线',
    },
    routerHint: '深度报道场景：重点关注数字时间、引语归属、消息源转述与行业定性断言。',
  },
  academic: {
    id: 'academic',
    label: '学术论文',
    shortLabel: '学术论文',
    leftAuditFocus: [
      '相关性与因果性区分：严查将原始文献中的“相关 / 伴随 / 预测 / 关联”偷换为“导致 / 引起 / 决定 / 证明”。',
      '研究边界与适用条件：核查是否抹除特定样本、地域、年份、实验条件或置信前提，将限定结论泛化为普遍规律。',
      '样本量、年份与统计指标：逐项核对 n 值、p 值、效应量、百分比、显著性水平与发表年份是否错抄或张冠李戴。',
      '二手转引失真：核查综述转引是否偏离原始文献限定语气或把假设性讨论写成实证定论。',
    ],
    leftNegativeConstraints: [
      '严禁套用新闻采访逻辑：不得要求“补充一线当事人回应”“采访涉事方”或质疑缺少“新闻平衡性”。',
      '不对规范学术缩写、领域通用术语及忠实的综述性概括吹毛求疵。',
    ],
    defectTags: [
      'CAUSAL_OVERCLAIM',
      'SAMPLE_GENERALIZATION',
      'CHERRY_PICKING',
      'CONCEPT_DRIFT',
    ],
    rightRedTeamChecklist: [
      '核查核心论断是否把相关性、模拟结果或局部机制过度拔高为普适因果。',
      '核查是否忽略小样本、特定群组/情境边界而做跨总体外推。',
      '核查是否存在选择性引用支持性文献、回避反例研究或混用不同定义的概念漂移。',
    ],
    rightNegativeConstraints: [
      '严禁套用新闻采访逻辑（严禁在 missing_source_roles 中写“涉事方回应”“一线受访者”等新闻角色）；只能写学术证据类别（如“纵向因果识别研究”“异质性样本复现文献”“对立学派综述”）。',
      '严禁编造具体期刊名、机构缩写或虚构作者年份。',
    ],
    rightSeverityGuidance:
      '相关性偷换为因果、样本与结论矛盾、以偏概全、选择性回避关键反例或核心概念口径漂移，标为 CRITICAL（硬伤红线）；讨论部分的政策建议、未来研究方向、理论延展猜想等学术写作常规内容，一律归为 ADVISORY（可选建议），严禁标红为致命漏洞。',
    ui: {
      redTeamTitle: '学术严谨性压测',
      redlineLabel: '投稿/答辩红线',
      academicTip: '建议按单节 + 2–5 篇核心文献分节审校',
    },
    routerHint: '学术论文场景：重点关注统计指标/样本量/年份、文献引述归属、相关性与因果性断言、概念界定。',
  },
  research: {
    id: 'research',
    label: '行研报告',
    shortLabel: '行研报告',
    leftAuditFocus: [
      '同比 / 环比 / 年化口径核查：严查 YoY、QoQ、CAGR、年化测算及单季/累计数据混淆。',
      '分部与整体混用：核查子公司/业务分部/单一地区数据是否被误写为合并报表或全公司整体。',
      '预测/指引与既定事实区分：严查将管理层指引（Guidance）、卖方预测或行业测算写成已实现业绩或既定事实。',
      '基期与货币单位错位：核对报告期、汇率、货币单位（亿元/亿美元/人民币）、出货量与装机量单位一致性。',
    ],
    leftNegativeConstraints: [
      '上市公司公开年报/财报默认已经外部审计，严禁无端质疑“缺少独立第三方财务审计”。',
      '不对合理四舍五入、明确注明口径的等价单位换算或常规行研摘要精简吹毛求疵。',
    ],
    defectTags: [
      'METRIC_MISMATCH',
      'EXTRAPOLATION_RISK',
      'MISSING_BENCHMARK',
      'SURVIVORSHIP_BIAS',
    ],
    rightRedTeamChecklist: [
      '核查论证是否存在跨口径拼接（如用非 GAAP 与 GAAP、GMV 与营收直接比较）。',
      '核查是否将短期景气斜率或单季增速做线性外推至中长期空间。',
      '核查是否缺少可比竞品/历史周期基准，或仅选取头部赢家样本导致幸存者偏差。',
    ],
    rightNegativeConstraints: [
      '上市公司公开财报默认已审计，严禁提出“缺乏独立财务审计/需第三方审计复核”等无效质疑。',
      '严禁举例具体券商/评级/机构名称缩写；missing_source_roles 只能写数据/视角角色类别（如“可比竞品同期分部数据”“下游渠道库存跟踪调研”“周期底部敏感性测算”）。',
    ],
    rightSeverityGuidance:
      '跨口径错位（YoY/QoQ/分部与整体混用）、数据与结论自相矛盾、以偏概全、将预测写成既定事实，标为 CRITICAL（硬伤红线）；卖方情景推演、估值敏感性讨论、周期位置判断等行研体裁常规写法，一律归为 ADVISORY（可选建议），严禁标红为致命漏洞。',
    ui: {
      redTeamTitle: '行研口径压测',
      redlineLabel: '合规/口径红线',
    },
    routerHint: '行研与商业报告场景：重点关注同比/环比/年化口径、分部与整体收入、管理层指引/预测表述、估值与增长推演。',
  },
};

export function getDomainProfile(domain?: AuditDomain): DomainProfile {
  return DOMAIN_PROFILES[domain ?? DEFAULT_AUDIT_DOMAIN] ?? DOMAIN_PROFILES.journalism;
}
