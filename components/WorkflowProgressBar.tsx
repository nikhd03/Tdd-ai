import type { WorkflowProgress } from "@/lib/workflow-progress";

interface WorkflowProgressBarProps {
  progress: WorkflowProgress | null;
  steps?: string[];
  title: string;
  indeterminateWhileRunning?: boolean;
  timedOut?: boolean;
  unavailable?: boolean;
}

function getStatusText(
  progress: WorkflowProgress | null,
  timedOut: boolean,
  unavailable: boolean,
): string {
  if (timedOut) return "Still running – check again later";
  if (unavailable) return "Progress unavailable";
  if (!progress) return "Waiting for the workflow to start…";

  switch (progress.status) {
    case "queued":
      return "Waiting for the workflow to start…";
    case "running":
      return progress.current ? `${progress.current}…` : "Processing…";
    case "success":
      return "Completed";
    case "error":
      return `Failed: ${progress.error || "The workflow failed."}`;
  }
}

export default function WorkflowProgressBar({
  progress,
  steps,
  title,
  indeterminateWhileRunning = false,
  timedOut = false,
  unavailable = false,
}: WorkflowProgressBarProps) {
  const percent = progress?.status === "success" && indeterminateWhileRunning
    ? 100
    : progress?.percent ?? 0;
  const isIndeterminate = indeterminateWhileRunning
    && (!progress || progress.status === "queued" || progress.status === "running");
  const lastDoneIndex = steps?.indexOf(progress?.lastDone ?? "") ?? -1;

  return (
    <section className="workflow-progress" aria-label={title}>
      <p className="workflow-progress-title">{title}</p>
      <p className="workflow-progress-status" role="status" aria-live="polite">
        {getStatusText(progress, timedOut, unavailable)}
      </p>
      <div
        className={`workflow-progress-track${isIndeterminate ? " is-indeterminate" : ""}${progress?.status === "success" ? " is-success" : ""}${progress?.status === "error" ? " is-error" : ""}`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, Math.max(0, percent))}
        aria-label={title}
      >
        <span
          className="workflow-progress-value"
          style={{ width: `${isIndeterminate ? 34 : Math.min(100, Math.max(0, percent))}%` }}
        />
      </div>
      {steps && steps.length > 0 && (
        <ol className="workflow-progress-steps" aria-label={`${title} steps`}>
          {steps.map((step, index) => {
            const isDone = index <= lastDoneIndex;
            const isCurrent = !isDone && step === progress?.current && progress.status === "running";
            const state = isDone ? "done" : isCurrent ? "current" : "pending";
            return (
              <li className={`workflow-progress-step is-${state}`} key={step}>
                <span className="workflow-progress-step-icon" aria-hidden="true">
                  {isDone ? "✓" : isCurrent ? <span className="workflow-progress-spinner" /> : "○"}
                </span>
                <span>{step}</span>
                <span className="sr-only">
                  {isDone ? "completed" : isCurrent ? "in progress" : "pending"}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
