/** Shared session-scope and prompt-status types for the Node Inspector. */

/** Normalized prompt session scope label and isolation flag. */
export interface SessionScopeMeta {
  label: string;
  isIsolated: boolean;
}

/** Display label and badge styling for a prompt turn execution status. */
export interface PromptStatusMeta {
  label: string;
  className: string;
}
