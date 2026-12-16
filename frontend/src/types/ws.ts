import type { CanvasView } from "@/types/canvas";
import type { PendingChange } from "@/types/changes";
import type {
  ChatMessage,
  ContextUsage,
  MessageStatus,
  Plan,
  Question,
  QuestionAnswer,
  Reconciliation,
  ToolCall,
} from "@/types/chat";
import type { Project } from "@/types/project";

export type WsConnectionStatus = "connecting" | "connected" | "disconnected";

export interface WsProjectSnapshotEvent {
  type: "project.snapshot";
  project: Project;
}

export interface WsProjectUpdatedEvent {
  type: "project.updated";
  project: Project;
}

export interface WsChangesUpdatedEvent {
  type: "changes.updated";
  pendingChanges: PendingChange[];
}

export interface WsChatMessageStartedEvent {
  type: "chat.message_started";
  nodeId: string | null;
  messageId: string;
  sessionScope?: string;
  prompt?: string;
  message?: ChatMessage;
  createdAt?: string;
  planMode?: boolean;
  activePlanId?: string | null;
  grillActive?: boolean;
  reconciliationMode?: boolean;
  activeReconciliationId?: string | null;
}

export interface WsChatChunkEvent {
  type: "chat.chunk";
  nodeId: string | null;
  messageId: string;
  text: string;
}

export interface WsChatThoughtEvent {
  type: "chat.thought";
  nodeId: string | null;
  messageId: string;
  text: string;
}

export interface WsChatToolCallEvent {
  type: "chat.tool_call";
  nodeId: string | null;
  messageId: string;
  toolCall: ToolCall;
}

export interface WsChatQuestionsEvent {
  type: "chat.questions";
  nodeId: string | null;
  messageId: string;
  questions: Question[];
}

export interface WsChatPlanEvent {
  type: "chat.plan";
  nodeId: string | null;
  messageId: string;
  plan: Plan;
  activePlanId: string;
}

export interface WsChatReconciliationEvent {
  type: "chat.reconciliation";
  nodeId: string | null;
  messageId: string;
  reconciliation: Reconciliation;
  activeReconciliationId: string;
}

export interface WsChatUsageEvent {
  type: "chat.usage";
  nodeId: string | null;
  messageId: string;
  usage: ContextUsage;
}

export interface WsChatMessageFinishedEvent {
  type: "chat.message_finished";
  nodeId: string | null;
  messageId: string;
  status: Exclude<MessageStatus, "running">;
  error?: string | null;
  message?: ChatMessage;
  planMode?: boolean;
  activePlanId?: string | null;
  grillActive?: boolean;
  reconciliationMode?: boolean;
  activeReconciliationId?: string | null;
}

export interface WsChatErrorEvent {
  type: "chat.error";
  error?: string;
  message?: string;
  nodeId?: string | null;
  messageId?: string;
}

export interface WsPongEvent {
  type: "pong";
}

export type WsServerEvent =
  | WsProjectSnapshotEvent
  | WsProjectUpdatedEvent
  | WsChangesUpdatedEvent
  | WsChatMessageStartedEvent
  | WsChatChunkEvent
  | WsChatThoughtEvent
  | WsChatToolCallEvent
  | WsChatQuestionsEvent
  | WsChatPlanEvent
  | WsChatReconciliationEvent
  | WsChatUsageEvent
  | WsChatMessageFinishedEvent
  | WsChatErrorEvent
  | WsPongEvent;

export interface WsChatSendCommand {
  type: "chat.send";
  nodeId: string | null;
  prompt: string;
  isolatedSession?: boolean;
  canvasView?: CanvasView;
  answeredEntryId?: string;
  questionAnswers?: QuestionAnswer[];
}

export interface WsPlanProceedCommand {
  type: "plan.proceed";
  planId: string;
  nodeId?: string | null;
  isolatedSession?: boolean;
  canvasView?: CanvasView;
}

export interface WsChatCancelCommand {
  type: "chat.cancel";
  nodeId?: string | null;
  isolatedSession?: boolean;
}

export interface WsPingCommand {
  type: "ping";
}

export type WsClientCommand =
  | WsChatSendCommand
  | WsPlanProceedCommand
  | WsChatCancelCommand
  | WsPingCommand;
