/** Types for staged diff inspection, operation badges, and apply feedback summaries. */

/** Single field-level before/after diff entry inside an update_node staged change. */
export interface FieldDiffEntry {
  key: string;
  label: string;
  beforeText: string;
  afterText: string;
}

/** Applied and skipped count summary surfaced after committing staged changes. */
export interface ApplyFeedback {
  appliedCount: number;
  skippedCount: number;
}

/** Display label and styling metadata for a staged operation badge. */
export interface OpBadgeMeta {
  label: string;
  className: string;
}
