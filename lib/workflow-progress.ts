export const PROGRESS_API_BASE = "https://manhood-urgency-seismic.ngrok-free.dev";
export const GENERATION_WORKFLOW_ID = "pFYnB2F8mtEfuyUp";
export const RUN_WORKFLOW_ID = "pFYnB2F8mtEfuyUp";

export const GENERATION_STEPS = [
  "Video download",
  "Transcription",
  "DOM inspect",
  "App map",
  "Gherkin generation",
  "Playwright code",
  "Test file save",
];

export type WorkflowProgressStatus = "queued" | "running" | "success" | "error";

export interface WorkflowProgress {
  executionId: string | null;
  status: WorkflowProgressStatus;
  percent: number;
  lastDone: string;
  current: string | null;
  error: string | null;
  startedAt?: string | null;
  stoppedAt?: string | null;
}

export class WorkflowProgressError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = "WorkflowProgressError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseProgress(value: unknown): WorkflowProgress {
  if (!isRecord(value)) {
    throw new WorkflowProgressError("The progress API returned an invalid response.");
  }

  const statuses: WorkflowProgressStatus[] = ["queued", "running", "success", "error"];
  if (typeof value.status !== "string" || !statuses.includes(value.status as WorkflowProgressStatus)) {
    throw new WorkflowProgressError("The progress API returned an invalid status.");
  }
  if (typeof value.percent !== "number" || !Number.isFinite(value.percent)) {
    throw new WorkflowProgressError("The progress API returned an invalid percentage.");
  }
  if (typeof value.lastDone !== "string") {
    throw new WorkflowProgressError("The progress API returned an invalid completed-step label.");
  }
  if (value.executionId !== null && typeof value.executionId !== "string") {
    throw new WorkflowProgressError("The progress API returned an invalid execution ID.");
  }
  if (value.current !== null && typeof value.current !== "string") {
    throw new WorkflowProgressError("The progress API returned an invalid current-step label.");
  }
  if (value.error !== null && typeof value.error !== "string") {
    throw new WorkflowProgressError("The progress API returned an invalid error message.");
  }
  if (value.startedAt !== undefined && value.startedAt !== null && typeof value.startedAt !== "string") {
    throw new WorkflowProgressError("The progress API returned an invalid start time.");
  }
  if (value.stoppedAt !== undefined && value.stoppedAt !== null && typeof value.stoppedAt !== "string") {
    throw new WorkflowProgressError("The progress API returned an invalid stop time.");
  }

  return {
    executionId: value.executionId,
    status: value.status as WorkflowProgressStatus,
    percent: Math.min(100, Math.max(0, value.percent)),
    lastDone: value.lastDone,
    current: value.current,
    error: value.error,
    startedAt: value.startedAt,
    stoppedAt: value.stoppedAt,
  };
}

async function fetchProgress(path: string, signal: AbortSignal): Promise<WorkflowProgress> {
  let response: Response;
  try {
    response = await fetch(`${PROGRESS_API_BASE}${path}`, {
      method: "GET",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "ngrok-skip-browser-warning": "true",
      },
      signal,
    });
  } catch (reason) {
    if (signal.aborted) throw reason;
    throw new WorkflowProgressError(
      reason instanceof Error
        ? `Could not reach the progress API: ${reason.message}`
        : "Could not reach the progress API.",
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    if (!response.ok) {
      throw new WorkflowProgressError(
        `The progress API returned HTTP ${response.status}.`,
        response.status,
      );
    }
    throw new WorkflowProgressError("The progress API returned invalid JSON.", response.status);
  }

  if (!response.ok) {
    const message = isRecord(data) && typeof data.error === "string"
      ? data.error
      : `The progress API returned HTTP ${response.status}.`;
    throw new WorkflowProgressError(message, response.status);
  }
  return parseProgress(data);
}

export function fetchProgressByFile(
  driveFileId: string,
  workflowId: string,
  signal: AbortSignal,
): Promise<WorkflowProgress> {
  const query = new URLSearchParams({ workflowId });
  return fetchProgress(`/progress/by-file/${encodeURIComponent(driveFileId)}?${query}`, signal);
}

export function fetchProgressByExecution(
  executionId: string,
  signal: AbortSignal,
): Promise<WorkflowProgress> {
  return fetchProgress(`/progress/${encodeURIComponent(executionId)}`, signal);
}

export function extractExecutionId(response: unknown): string | null {
  const root = Array.isArray(response)
    ? response.find(isRecord)
    : isRecord(response)
      ? response
      : null;
  if (!root) return null;
  if (typeof root.executionId === "string" && root.executionId.trim()) {
    return root.executionId.trim();
  }
  if (typeof root.execution_id === "string" && root.execution_id.trim()) {
    return root.execution_id.trim();
  }
  if (isRecord(root.data) && typeof root.data.executionId === "string" && root.data.executionId.trim()) {
    return root.data.executionId.trim();
  }
  return null;
}
