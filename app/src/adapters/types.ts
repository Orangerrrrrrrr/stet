export type ProviderMode = 'demo' | 'openai' | 'gemini';
export type AuditDomain = 'journalism' | 'academic' | 'research';

export interface ProviderPreset {
  baseUrl: string;
  routerModel: string;
  auditModel: string;
  redTeamModel?: string;
}

export interface ApiConfig {
  mode: ProviderMode;
  openai: {
    baseUrl: string;
    apiKey: string;
    routerModel: string;
    auditModel: string;
    redTeamModel?: string;
    useProxy: boolean;
  };
  gemini: {
    baseUrl: string;
    apiKey: string;
    routerModel: string;
    auditModel: string;
    redTeamModel?: string;
    useProxy: boolean;
  };
}

export const DEFAULT_API_CONFIG: ApiConfig = {
  mode: 'demo',
  openai: {
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    routerModel: 'deepseek-chat',
    auditModel: 'deepseek-chat',
    redTeamModel: '',
    useProxy: false,
  },
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: '',
    routerModel: 'gemini-2.5-flash',
    auditModel: 'gemini-2.5-flash',
    redTeamModel: '',
    useProxy: false,
  },
};

export interface SourceDoc {
  source_id: string;
  title: string;
  tag?: string;
  content: string;
}

export type RouteLabel =
  | 'FACT_DATA'
  | 'ATTRIBUTION'
  | 'ARGUMENT'
  | 'SKIP_RHETORIC';

export interface Sentence {
  id: string;
  index: number;
  text: string;
  char_start: number;
  char_end: number;
  route?: RouteLabel;
  route_reason?: string;
}

export interface DiffSegment {
  type: 'equal' | 'insert' | 'delete';
  text: string;
}

export type QuoteMatchStatus =
  | 'QUOTE_EXACT_MATCH'
  | 'DIRECT_QUOTE_TAMPERED'
  | 'QUOTE_NOT_FOUND';

export interface QuoteMatchResult {
  id: string;
  sentence_id: string;
  draft_quote: string;
  draft_char_start: number;
  draft_char_end: number;
  status: QuoteMatchStatus;
  matched_source_id?: string;
  matched_source_quote?: string;
  similarity: number;
  diff_segments?: DiffSegment[];
  suggested_fix?: string;
}

export type LeftAuditStatus =
  | 'VERIFIED'
  | 'DETAIL_DRIFT'
  | 'ATTRIBUTION_ERROR'
  | 'OVERCLAIM'
  | 'UNSUPPORTED'
  | 'DIRECT_QUOTE_TAMPERED'
  | 'AUDIT_ERROR';

export type GuardrailTier =
  | 'TIER1_EXACT'
  | 'TIER2_NORMALIZED'
  | 'RETRIED_FIXED'
  | 'FAILED_HALLUCINATION'
  | 'EMPTY_ALLOWED'
  | 'CODE_DIRECT';

export interface EvidenceItem {
  source_id: string;
  verbatim_quote: string;
  guardrail_tier?: GuardrailTier;
  match_start?: number;
  match_end?: number;
}

export interface LeftAuditCard {
  claim_id: string;
  sentence_id: string;
  sentence_index: number;
  sentence_text: string;
  origin: 'LEFT_AUDIT' | 'ZERO_TOKEN_QUOTE';
  status: LeftAuditStatus;
  evidence_list: EvidenceItem[];
  error_reason: string;
  suggested_fix: string | null;
  quote_guardrail_status: 'PASSED' | 'RETRIED_PASSED' | 'FAILED_HALLUCINATION';
  auto_repaired: boolean;
  repaired_notes?: string[];
  retried_once: boolean;
  similarity?: number;
  diff_segments?: DiffSegment[];
  latency_ms: number;
  tokens?: TokenUsage;
  case_tag?: string;
  numeric_review_needed?: boolean;
  numeric_review_notes?: string[];
  is_error?: boolean;
  error_message?: string;
}

export type DefectTag =
  // Journalism
  | 'SINGLE_SOURCE_BIAS'
  | 'MISSING_RIGHT_OF_REPLY'
  | 'LOADED_FRAMING'
  | 'LOGIC_LEAP'
  // Academic
  | 'CAUSAL_OVERCLAIM'
  | 'SAMPLE_GENERALIZATION'
  | 'CHERRY_PICKING'
  | 'CONCEPT_DRIFT'
  // Research
  | 'METRIC_MISMATCH'
  | 'EXTRAPOLATION_RISK'
  | 'MISSING_BENCHMARK'
  | 'SURVIVORSHIP_BIAS'
  // Legacy v0.3 tags kept for backward compatibility
  | 'MISSING_COUNTER_EVIDENCE'
  | 'UNVERIFIED_PREMISE';

export type RedTeamFlawSeverity = 'CRITICAL' | 'ADVISORY';

export interface RedTeamFlawItem {
  text: string;
  severity: RedTeamFlawSeverity;
}

export interface RedTeamResult {
  card_id: string;
  target_sentence_ids: string[];
  neutralized_proposition: string;
  defect_tags: DefectTag[];
  fatal_flaws: string[];
  flaw_items?: RedTeamFlawItem[];
  missing_source_roles: string[];
  publish_redline: string;
  actual_lengths: {
    fatal_flaws_max: number;
    fatal_flaws_each: number[];
    publish_redline: number;
    total_chars: number;
  };
  format_overflow: boolean;
  stripped_institutions?: string[];
  latency_ms: number;
  tokens?: TokenUsage;
  case_tag?: string;
  numeric_review_needed?: boolean;
  numeric_review_notes?: string[];
  is_error?: boolean;
  error_message?: string;
}

export type FeedbackLabel = 'valid_catch' | 'false_positive' | 'nitpick';

export interface AuditFeedback {
  label: FeedbackLabel;
  note: string;
  updated_at: string;
}

export type CardResolutionAction = 'accepted' | 'stet' | 'acknowledged';

export interface CardResolution {
  action: CardResolutionAction;
  resolved_at: string;
  original_sentence?: string;
  applied_text?: string;
}

export interface DraftDocument {
  id: string;
  title: string;
  content: string;
  auditedDraftSnapshot: string;
  draftDirtySinceAudit: boolean;
  editorialNote: string;
  auditDomain?: AuditDomain;
  demoCaseId?: string;
  sentences: Sentence[];
  leftCards: LeftAuditCard[];
  rightCard: RedTeamResult | null;
  resolutions: Record<string, CardResolution>;
  updatedAt: string;
}

export interface ProjectWorkspace {
  id: string;
  name: string;
  isDemoProject?: boolean;
  sources: SourceDoc[];
  drafts: DraftDocument[];
  activeDraftId: string;
  activeSourceId: string;
  createdAt: string;
  updatedAt: string;
}

export interface TokenUsage {
  prompt_tokens: number;
  completion_tokens: number;
}

export interface RouterOutputItem {
  sentence_id: string;
  label: RouteLabel;
  reason?: string;
}

export type RetrievalMode = 'FULL_CLOSED_BOOK' | 'ADAPTIVE_RAG';
export type AuditGranularity = 'SENTENCE' | 'PARAGRAPH_BATCH';

export interface TelemetryState {
  status: 'idle' | 'running' | 'done' | 'error';
  stage: string;
  started_at: number | null;
  total_latency_ms: number;
  first_card_ms: number | null;
  total_sentences: number;
  skipped_sentences: number;
  skip_ratio_pct: number;
  checked_evidence_count: number;
  passed_evidence_count: number;
  guardrail_pass_rate_pct: number;
  retried_count: number;
  auto_repaired_count: number;
  zero_token_intercepts: number;
  prompt_tokens: number;
  completion_tokens: number;
  estimated_cost_usd: number;
  retrieval_mode?: RetrievalMode;
  audit_granularity?: AuditGranularity;
  error_message?: string;
}

export interface EvalResolutionsSummary {
  accepted_count: number;
  stet_count: number;
  pending_count: number;
  acceptance_rate: number | null;
}

export interface EvalLogExport {
  schema_version: 'stet-eval-v0.5';
  exported_at: string;
  case_title: string;
  audit_domain: AuditDomain;
  provider_mode: ProviderMode;
  router_model: string;
  audit_model: string;
  red_team_model: string;
  editorial_note_isolated: true;
  telemetry: TelemetryState;
  resolutions: EvalResolutionsSummary;
  sources: Array<{ source_id: string; title: string; char_count: number }>;
  routing: Array<{
    sentence_id: string;
    index: number;
    route: RouteLabel;
    text: string;
  }>;
  left_cards: Array<
    LeftAuditCard & {
      feedback: AuditFeedback | null;
    }
  >;
  right_card: (RedTeamResult & { feedback: AuditFeedback | null }) | null;
}

export interface DemoCase {
  id: string;
  code: string;
  title: string;
  subtitle: string;
  editorial_note_demo: string;
  highlights: string[];
  sources: SourceDoc[];
  draft: string;
  mock_routing: Array<{ match_substring: string; label: RouteLabel; reason: string }>;
  mock_left_audits: Array<{
    match_substring: string;
    case_tag: string;
    status: LeftAuditStatus;
    evidence_list: Array<{ source_id: string; verbatim_quote: string }>;
    error_reason: string;
    suggested_fix: string | null;
    simulate_unclosed_quote?: boolean;
    simulate_retry_hallucination?: boolean;
    delay_ms: number;
  }>;
  mock_red_team: {
    case_tag: string;
    target_substrings: string[];
    neutralized_proposition: string;
    defect_tags: DefectTag[];
    fatal_flaws: string[];
    missing_source_roles: string[];
    publish_redline: string;
    delay_ms: number;
  } | null;
}
