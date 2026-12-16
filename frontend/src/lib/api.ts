import type {
  Agent,
  CreateAgentInput,
  DeleteAgentResponse,
  ResetSessionResponse,
  UpdateAgentInput,
} from "@/types/agents";
import type { ApplyChangesResponse, ChangeStatus } from "@/types/changes";
import type {
  CreateProjectInput,
  DeleteProjectResponse,
  Project,
  ProjectSummary,
  UpdateNodeInput,
  UpdateProjectInput,
} from "@/types/project";
import type {
  WsClientCommand,
  WsConnectionStatus,
  WsServerEvent,
} from "@/types/ws";

const DEFAULT_HEARTBEAT_INTERVAL_MS = 25_000;
const DEFAULT_INITIAL_RECONNECT_DELAY_MS = 500;
const DEFAULT_MAX_RECONNECT_DELAY_MS = 10_000;

class ApiError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

async function extractErrorDetail(response: Response): Promise<string> {
  const fallback = `${response.status} ${response.statusText}`.trim();
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      const body: unknown = await response.json();
      if (body && typeof body === "object") {
        const record = body as Record<string, unknown>;
        if (typeof record.detail === "string" && record.detail.length > 0) {
          return record.detail;
        }
        if (typeof record.message === "string" && record.message.length > 0) {
          return record.message;
        }
      }
    } catch {
      return fallback;
    }
  } else {
    try {
      const text = (await response.text()).trim();
      if (text.length > 0) return text;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

async function requestJson<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(path, {
    ...init,
    headers,
  });

  if (!response.ok) {
    const detail = await extractErrorDetail(response);
    throw new ApiError(response.status, detail);
  }

  return (await response.json()) as T;
}

function projectPath(projectId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}`;
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const data = await requestJson<{ projects: ProjectSummary[] }>("/api/projects");
  return data.projects;
}

export function createProject(
  input: CreateProjectInput = {},
): Promise<Project> {
  return requestJson<Project>("/api/projects", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getProject(projectId: string): Promise<Project> {
  return requestJson<Project>(projectPath(projectId));
}

export function deleteProject(
  projectId: string,
): Promise<DeleteProjectResponse> {
  return requestJson<DeleteProjectResponse>(projectPath(projectId), {
    method: "DELETE",
  });
}

export function updateProject(
  projectId: string,
  input: UpdateProjectInput,
): Promise<Project> {
  return requestJson<Project>(projectPath(projectId), {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function resetProjectSession(
  projectId: string,
): Promise<ResetSessionResponse> {
  return requestJson<ResetSessionResponse>(
    `${projectPath(projectId)}/session/reset`,
    {
      method: "POST",
    },
  );
}

export async function listAgents(): Promise<Agent[]> {
  const data = await requestJson<{ agents: Agent[] }>("/api/agents");
  return data.agents;
}

export function getAgent(agentId: string): Promise<Agent> {
  return requestJson<Agent>(
    `/api/agents/${encodeURIComponent(agentId)}`,
  );
}

export function createAgent(input: CreateAgentInput): Promise<Agent> {
  return requestJson<Agent>("/api/agents", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateAgent(
  agentId: string,
  input: UpdateAgentInput,
): Promise<Agent> {
  return requestJson<Agent>(
    `/api/agents/${encodeURIComponent(agentId)}`,
    {
      method: "PUT",
      body: JSON.stringify(input),
    },
  );
}

export function duplicateAgent(
  agentId: string,
  name?: string,
): Promise<Agent> {
  return requestJson<Agent>(
    `/api/agents/${encodeURIComponent(agentId)}/duplicate`,
    {
      method: "POST",
      body: JSON.stringify(name !== undefined ? { name } : {}),
    },
  );
}

export function deleteAgent(agentId: string): Promise<DeleteAgentResponse> {
  return requestJson<DeleteAgentResponse>(
    `/api/agents/${encodeURIComponent(agentId)}`,
    {
      method: "DELETE",
    },
  );
}

export function resetAgent(agentId: string): Promise<Agent> {
  return requestJson<Agent>(
    `/api/agents/${encodeURIComponent(agentId)}/reset`,
    {
      method: "POST",
    },
  );
}

export function updateNode(
  projectId: string,
  nodeId: string,
  input: UpdateNodeInput,
): Promise<Project> {
  return requestJson<Project>(
    `${projectPath(projectId)}/nodes/${encodeURIComponent(nodeId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
}

export function setChangeStatus(
  projectId: string,
  changeId: string,
  status: ChangeStatus,
): Promise<Project> {
  return requestJson<Project>(
    `${projectPath(projectId)}/changes/${encodeURIComponent(changeId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ status }),
    },
  );
}

export function setChangesStatus(
  projectId: string,
  changeIds: string[],
  status: ChangeStatus,
): Promise<Project> {
  return requestJson<Project>(`${projectPath(projectId)}/changes/status`, {
    method: "PATCH",
    body: JSON.stringify({ changeIds, status }),
  });
}

export function acceptChange(
  projectId: string,
  changeId: string,
): Promise<ApplyChangesResponse> {
  return requestJson<ApplyChangesResponse>(
    `${projectPath(projectId)}/changes/${encodeURIComponent(changeId)}/accept`,
    {
      method: "POST",
    },
  );
}

export function acceptChanges(
  projectId: string,
  changeIds: string[],
): Promise<ApplyChangesResponse> {
  return requestJson<ApplyChangesResponse>(
    `${projectPath(projectId)}/changes/accept`,
    {
      method: "POST",
      body: JSON.stringify({ changeIds }),
    },
  );
}

export function applyChanges(
  projectId: string,
): Promise<ApplyChangesResponse> {
  return requestJson<ApplyChangesResponse>(
    `${projectPath(projectId)}/changes/apply`,
    {
      method: "POST",
      body: JSON.stringify({ mode: "all_non_rejected" }),
    },
  );
}

export function discardChanges(projectId: string): Promise<Project> {
  return requestJson<Project>(`${projectPath(projectId)}/changes/discard`, {
    method: "POST",
  });
}

export function revertMessage(
  projectId: string,
  messageId: string,
): Promise<Project> {
  return requestJson<Project>(
    `${projectPath(projectId)}/messages/${encodeURIComponent(messageId)}/revert`,
    {
      method: "POST",
    },
  );
}

export function clearNodeContext(
  projectId: string,
  nodeId: string,
): Promise<Project> {
  return requestJson<Project>(
    `${projectPath(projectId)}/nodes/${encodeURIComponent(nodeId)}/session/reset`,
    {
      method: "POST",
    },
  );
}

export function exitPlanMode(projectId: string): Promise<Project> {
  return requestJson<Project>(`${projectPath(projectId)}/plan/exit`, {
    method: "POST",
  });
}

export function applyReconciliation(
  projectId: string,
  reconciliationId: string,
): Promise<ApplyChangesResponse> {
  return requestJson<ApplyChangesResponse>(
    `${projectPath(projectId)}/reconciliation/${encodeURIComponent(reconciliationId)}/apply`,
    {
      method: "POST",
    },
  );
}

export function revertReconciliation(
  projectId: string,
  reconciliationId: string,
): Promise<Project> {
  return requestJson<Project>(
    `${projectPath(projectId)}/reconciliation/${encodeURIComponent(reconciliationId)}/revert`,
    {
      method: "POST",
    },
  );
}

interface WorkspaceSocketOptions {
  projectId: string;
  onEvent: (event: WsServerEvent) => void;
  onStatusChange?: (status: WsConnectionStatus) => void;
  heartbeatIntervalMs?: number;
  initialReconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
}

function buildProjectWsUrl(projectId: string): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws/projects/${encodeURIComponent(projectId)}`;
}

function isWsServerEvent(value: unknown): value is WsServerEvent {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { type?: unknown }).type === "string"
  );
}

export class WorkspaceSocket {
  private readonly projectId: string;
  private readonly onEvent: (event: WsServerEvent) => void;
  private readonly onStatusChange?: (status: WsConnectionStatus) => void;
  private readonly heartbeatIntervalMs: number;
  private readonly initialReconnectDelayMs: number;
  private readonly maxReconnectDelayMs: number;

  private ws: WebSocket | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private closed = false;
  private status: WsConnectionStatus = "disconnected";

  constructor(options: WorkspaceSocketOptions) {
    this.projectId = options.projectId;
    this.onEvent = options.onEvent;
    this.onStatusChange = options.onStatusChange;
    this.heartbeatIntervalMs =
      options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
    this.initialReconnectDelayMs =
      options.initialReconnectDelayMs ?? DEFAULT_INITIAL_RECONNECT_DELAY_MS;
    this.maxReconnectDelayMs =
      options.maxReconnectDelayMs ?? DEFAULT_MAX_RECONNECT_DELAY_MS;

    this.connect();
  }

  connect(): void {
    if (this.closed) return;
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN ||
        this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    this.clearReconnectTimer();
    this.setStatus("connecting");

    const socket = new WebSocket(buildProjectWsUrl(this.projectId));
    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket || this.closed) return;
      this.reconnectAttempt = 0;
      this.setStatus("connected");
      this.startHeartbeat();
    };

    socket.onmessage = (messageEvent) => {
      if (this.ws !== socket || this.closed) return;
      if (typeof messageEvent.data !== "string") return;
      try {
        const parsed: unknown = JSON.parse(messageEvent.data);
        if (isWsServerEvent(parsed)) {
          this.onEvent(parsed);
        }
      } catch {
      }
    };

    socket.onerror = () => {
      if (this.ws !== socket || this.closed) return;
      this.stopHeartbeat();
    };

    socket.onclose = (closeEvent) => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.stopHeartbeat();
      this.setStatus("disconnected");
      if (!this.closed && closeEvent.code !== 4404) {
        this.scheduleReconnect();
      }
    };
  }

  send(command: WsClientCommand): boolean {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(JSON.stringify(command));
    return true;
  }

  close(): void {
    this.closed = true;
    this.stopHeartbeat();
    this.clearReconnectTimer();

    const socket = this.ws;
    this.ws = null;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      if (
        socket.readyState === WebSocket.OPEN ||
        socket.readyState === WebSocket.CONNECTING
      ) {
        socket.close();
      }
    }

    this.setStatus("disconnected");
  }

  private setStatus(next: WsConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.onStatusChange?.(next);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      this.send({ type: "ping" });
    }, this.heartbeatIntervalMs);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    const delay = Math.min(
      this.initialReconnectDelayMs * 2 ** this.reconnectAttempt,
      this.maxReconnectDelayMs,
    );
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closed) {
        this.connect();
      }
    }, delay);
  }
}
