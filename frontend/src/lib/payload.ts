/** Pure helpers for reading dynamic camelCase or snake_case staging payload fields. */

import type { ContainerType } from "@/types/cockpit";

/** Verify whether an unknown value is a valid ContainerType string. */
export function isContainerType(value: unknown): value is ContainerType {
  return (
    value === "frontend" ||
    value === "service" ||
    value === "database" ||
    value === "queue" ||
    value === "external"
  );
}

/** Return a non-empty string as-is, or null otherwise. */
export function readString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Return a string whose trimmed length is non-zero, or null otherwise. */
export function readTrimmedString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

/** Filter an unknown array into string elements. */
export function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

/** Read a field by camelCase key with an optional snake_case fallback. */
export function readRecordField(
  record: Record<string, unknown> | null,
  camelKey: string,
  snakeKey?: string,
): { present: boolean; value: unknown } {
  if (!record) return { present: false, value: undefined };
  if (camelKey in record) {
    return { present: true, value: record[camelKey] };
  }
  if (snakeKey && snakeKey in record) {
    return { present: true, value: record[snakeKey] };
  }
  return { present: false, value: undefined };
}

/** Read camelCase or snake_case parentId presence and value from a staging record. */
export function readParentIdField(
  record: Record<string, unknown> | null,
  trimmed = true,
): { present: boolean; value: string | null } {
  const field = readRecordField(record, "parentId", "parent_id");
  if (!field.present) {
    return { present: false, value: null };
  }
  const reader = trimmed ? readTrimmedString : readString;
  return { present: true, value: reader(field.value) };
}
