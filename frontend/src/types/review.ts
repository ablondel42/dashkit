export interface FieldDiffEntry {
  key: string;
  label: string;
  beforeText: string;
  afterText: string;
}

export interface ApplyFeedback {
  appliedCount: number;
  skippedCount: number;
}

export interface OpBadgeMeta {
  label: string;
  className: string;
}
