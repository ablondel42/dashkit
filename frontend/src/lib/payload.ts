import type { ContainerType } from "@/types/project";

export function isContainerType(value: unknown): value is ContainerType {
  return (
    value === "frontend" ||
    value === "service" ||
    value === "database" ||
    value === "queue" ||
    value === "external"
  );
}

export function readString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function readTrimmedString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

export function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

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
