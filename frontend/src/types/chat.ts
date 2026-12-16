export type ToolCallStatus = "running" | "completed" | "denied" | "error";
export type MessageStatus = "running" | "completed" | "error" | "cancelled";
export type ChatMode = "execute" | "plan" | "grill" | "reconcile";
export type PlanStatus = "draft" | "approved" | "superseded" | "cancelled";
export type ReconciliationStatus =
  | "pending"
  | "approved"
  | "reverted"
  | "superseded";

export interface ToolCall {
  id: string;
  name: string;
  status: ToolCallStatus;
  input: Record<string, unknown> | null;
  output: string | null;
}

export interface ContextUsage {
  used: number;
  size: number;
  percent: number;
  costAmount?: number | null;
  costCurrency?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  thoughtTokens?: number | null;
  cachedReadTokens?: number | null;
  cachedWriteTokens?: number | null;
  totalTokens?: number | null;
}

export interface Question {
  id: string;
  question: string;
  options: string[];
  isMultiSelect: boolean;
}

export interface QuestionAnswer {
  questionId: string;
  selectedOptions: string[];
  customText?: string | null;
}

export interface Plan {
  id: string;
  title: string;
  markdown: string;
  version: number;
  status: PlanStatus;
  createdAt: string;
}

export interface Reconciliation {
  id: string;
  title: string;
  summary: string;
  markdown: string;
  version: number;
  status: ReconciliationStatus;
  pendingChangeCount?: number;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  nodeId: string | null;
  sessionScope: string;
  prompt: string;
  response: string;
  thoughts: string;
  toolCalls: ToolCall[];
  status: MessageStatus;
  error: string | null;
  canRevert?: boolean;
  contextUsage?: ContextUsage | null;
  mode?: ChatMode;
  commands?: string[];
  questions?: Question[];
  questionAnswers?: QuestionAnswer[];
  answeredByEntryId?: string | null;
  plan?: Plan | null;
  reconciliation?: Reconciliation | null;
  agentId?: string | null;
  agentName?: string | null;
  createdAt: string;
}

export interface SessionScopeMeta {
  label: string;
  isIsolated: boolean;
}

export interface MessageStatusMeta {
  label: string;
  className: string;
}
