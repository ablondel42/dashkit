/** Container role metadata and deterministic type resolution for Architecture diagrams. */

import type { ContainerType, GraphNode } from "@/types/cockpit";

export interface ContainerRoleMeta {
  type: ContainerType;
  label: string;
  shortLabel: string;
  description: string;
  iconClass: string;
  badgeClass: string;
}

export const CONTAINER_ROLE_LIST: readonly ContainerRoleMeta[] = [
  {
    type: "webapp",
    label: "Web App",
    shortLabel: "Web App",
    description: "Browser, desktop, or mobile user-facing application",
    iconClass: "bg-sky-500/12 text-sky-600 dark:text-sky-400",
    badgeClass:
      "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  {
    type: "service",
    label: "Service",
    shortLabel: "Service",
    description: "API gateway, backend service, worker, or processing engine",
    iconClass: "bg-indigo-500/12 text-indigo-600 dark:text-indigo-400",
    badgeClass:
      "border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
  },
  {
    type: "database",
    label: "Database",
    shortLabel: "Database",
    description: "Database, cache, object store, or state persistence layer",
    iconClass: "bg-cyan-500/12 text-cyan-600 dark:text-cyan-400",
    badgeClass:
      "border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300",
  },
  {
    type: "queue",
    label: "Queue / Bus",
    shortLabel: "Queue",
    description: "Event stream, message broker, pub/sub topic, or queue",
    iconClass: "bg-violet-500/12 text-violet-600 dark:text-violet-400",
    badgeClass:
      "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  },
  {
    type: "external",
    label: "External",
    shortLabel: "External",
    description: "External system, SaaS API, or managed platform outside boundary",
    iconClass: "bg-muted text-muted-foreground",
    badgeClass: "border-border bg-muted/70 text-muted-foreground",
  },
];

const CONTAINER_ROLE_MAP = new Map<ContainerType, ContainerRoleMeta>(
  CONTAINER_ROLE_LIST.map((item) => [item.type, item]),
);

const EXTERNAL_RE =
  /\b(external|third[- ]party|3rd[- ]party|saas|observability|monitoring|opentelemetry|azure monitor|application insights|datadog|sentry|grafana|prometheus|stripe|twilio|auth0|okta|sendgrid|idp|partner|vendor|webhook)\b/i;
const DATABASE_RE =
  /\b(database|db|postgres|postgresql|mysql|mariadb|sqlite|mongodb|cosmos|dynamodb|redis|cassandra|elasticsearch|opensearch|snowflake|bigquery|warehouse|storage|store|blob|bucket|s3|cache|ledger)\b/i;
const QUEUE_RE =
  /\b(queue|broker|kafka|rabbitmq|nats|pulsar|event hubs?|service bus|sqs|sns|pubsub|pub\/sub|dlq|messaging|eventing|event bus|message bus)\b/i;
const WEBAPP_RE =
  /\b(web ?app|frontend|front-end|dashboard|cockpit|portal|console|spa|react|vue|angular|next\.?js|svelte|mobile|ios|android|desktop|ui|client)\b/i;
const SERVICE_RE =
  /\b(api|gateway|bff|backend|service|worker|engine|processor|proxy|server|microservice|function|lambda|handler|controller)\b/i;

function matchContainerRole(text: string): ContainerType | null {
  if (EXTERNAL_RE.test(text)) return "external";
  if (DATABASE_RE.test(text)) return "database";
  if (QUEUE_RE.test(text)) return "queue";
  if (WEBAPP_RE.test(text)) return "webapp";
  if (SERVICE_RE.test(text)) return "service";
  return null;
}

/**
 * Type guard verifying whether an unknown value is a valid ContainerType string.
 */
export function isContainerType(value: unknown): value is ContainerType {
  return (
    value === "webapp" ||
    value === "service" ||
    value === "database" ||
    value === "queue" ||
    value === "external"
  );
}

/**
 * Deterministically infer a container role from node name and tags before falling back to description.
 */
export function inferContainerType(
  node: Pick<GraphNode, "name" | "tags" | "description">,
): ContainerType {
  const primaryText = `${node.name} ${node.tags.join(" ")}`.trim();
  const primaryMatch = matchContainerRole(primaryText);
  if (primaryMatch) {
    return primaryMatch;
  }
  return matchContainerRole(node.description) ?? "service";
}

/**
 * Return a node's explicit containerType or its inferred role fallback.
 */
export function resolveContainerType(
  node: Pick<GraphNode, "containerType" | "name" | "tags" | "description">,
): ContainerType {
  return isContainerType(node.containerType)
    ? node.containerType
    : inferContainerType(node);
}

/**
 * Return display metadata and semantic styling tokens for a ContainerType.
 */
export function getContainerRoleMeta(type: ContainerType): ContainerRoleMeta {
  return CONTAINER_ROLE_MAP.get(type) ?? CONTAINER_ROLE_LIST[1];
}
