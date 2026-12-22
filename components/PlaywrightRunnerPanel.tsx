"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import WorkflowProgressBar from "@/components/WorkflowProgressBar";
import { useWorkflowProgress } from "@/hooks/useWorkflowProgress";
import {
  getAllowedPlaywrightTargetHostnames,
  isAllowedPlaywrightTargetUrl,
  PlaywrightWebhookError,
  runPlaywrightSpecViaWebhook,
  type PlaywrightRunResult,
} from "@/lib/playwright-webhook";
import { RUN_WORKFLOW_ID } from "@/lib/workflow-progress";

interface PlaywrightRunnerPanelProps {
  initialFileName: string;
  initialCode: string;
  onExecutionComplete: (result: PlaywrightRunResult) => void;
  onExecutionStarted?: () => void;
  onProgressSuccess?: () => void;
  hasExecutionResult?: boolean;
}

function validateTargetUrl(value: string): string | null {
  if (!value.trim()) return "Enter a valid http:// or https:// target URL.";
  if (!isAllowedPlaywrightTargetUrl(value)) {
    return `Use an authorized HTTP or HTTPS host: ${getAllowedPlaywrightTargetHostnames().join(", ")}.`;
  }
  return null;
}

export default function PlaywrightRunnerPanel({
  initialFileName,
  initialCode,
  onExecutionComplete,
  onExecutionStarted,
  onProgressSuccess,
  hasExecutionResult = false,
}: PlaywrightRunnerPanelProps) {
  const fileName = initialFileName;
  const [targetUrl, setTargetUrl] = useState("https://dt-app-v2-qa.oomnieye.com/#/login");
  const [code, setCode] = useState(initialCode);
  const [runError, setRunError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [executionId, setExecutionId] = useState<string | null>(null);
  const handledSuccessExecutionId = useRef<string | null>(null);
  const workflowProgress = useWorkflowProgress({
    executionId,
    workflowId: RUN_WORKFLOW_ID,
    enabled: Boolean(executionId),
    maxDurationMs: 15 * 60 * 1000,
  });

  useEffect(() => {
    if (!executionId) return;

    if (
      workflowProgress.progress?.status === "success"
      && handledSuccessExecutionId.current !== executionId
    ) {
      handledSuccessExecutionId.current = executionId;
      onProgressSuccess?.();
    }

    if (
      workflowProgress.progress?.status === "success"
      || workflowProgress.progress?.status === "error"
      || workflowProgress.timedOut
      || workflowProgress.unavailable
    ) {
      setRunning(false);
    }
  }, [
    executionId,
    onProgressSuccess,
    workflowProgress.progress?.status,
    workflowProgress.timedOut,
    workflowProgress.unavailable,
  ]);

  const runTests = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setRunError(null);
    setValidationError(null);

    const trimmedFileName = fileName.trim();
    const urlError = validateTargetUrl(targetUrl.trim());
    if (!trimmedFileName || !/\.spec\.tsx?$/i.test(trimmedFileName)) {
      setValidationError("Enter a spec file name ending in .spec.ts or .spec.tsx.");
      return;
    }
    if (urlError) {
      setValidationError(urlError);
      return;
    }
    if (!code.trim()) {
      setValidationError("Add or load Playwright spec code before running.");
      return;
    }

    setRunning(true);
    setExecutionId(null);
    handledSuccessExecutionId.current = null;
    workflowProgress.reset();
    let waitingForProgress = false;
    try {
      const result = await runPlaywrightSpecViaWebhook({
        fileName: trimmedFileName,
        targetUrl: targetUrl.trim(),
        code,
      });
      if (result.status === "started") {
        waitingForProgress = true;
        onExecutionStarted?.();
        setExecutionId(result.executionId);
      } else {
        onExecutionComplete(result);
      }
    } catch (reason) {
      setRunError(
        reason instanceof PlaywrightWebhookError || reason instanceof Error
          ? reason.message
          : "The Playwright run failed. Please try again.",
      );
    } finally {
      if (!waitingForProgress) setRunning(false);
    }
  };

  return (
    <section className="panel runner-panel" aria-labelledby="runner-title">
      <header className="panel-header">
        <div className="panel-header-copy">
          <h2 id="runner-title" className="card-title">Playwright test runner</h2>
          <p className="panel-meta">Run the selected generated spec against an authorized environment.</p>
        </div>
      </header>

      <form className="runner-form" onSubmit={(event) => void runTests(event)}>
        <div className="runner-fields">
          <div className="field-block">
            <label className="field-label" htmlFor="playwright-file-name">Spec file name</label>
            <input
              id="playwright-file-name"
              className="input"
              type="text"
              value={fileName}
              readOnly
              aria-describedby="playwright-file-context"
            />
            <p id="playwright-file-context" className="runner-helper">
              Loaded from the selected generated test file.
            </p>
          </div>
          <div className="field-block">
            <label className="field-label" htmlFor="playwright-target-url">Target URL</label>
            <input
              id="playwright-target-url"
              className="input"
              type="url"
              value={targetUrl}
              onChange={(event) => {
                setTargetUrl(event.target.value);
                setRunError(null);
                setValidationError(null);
              }}
              placeholder="https://dt-app-v2-qa.oomnieye.com"
              autoComplete="url"
              disabled={running}
            />
            <p className="runner-helper">
              Authorized targets: {getAllowedPlaywrightTargetHostnames().join(", ")}
            </p>
          </div>
        </div>

        <div className="field-block">
          <label className="field-label" htmlFor="playwright-spec-code">Playwright spec code</label>
          <textarea
            id="playwright-spec-code"
            className="input runner-code-input"
            value={code}
            onChange={(event) => {
              setCode(event.target.value);
              setRunError(null);
              setValidationError(null);
            }}
            placeholder={'import { test, expect } from "@playwright/test";\n\ntest("QA login route loads", async ({ page }) => {\n  await page.goto("https://dt-app-v2-qa.oomnieye.com/#/login");\n  await expect(page).toHaveURL(/dt-app-v2-qa\\.oomnieye\\.com/);\n});'}
            spellCheck={false}
            disabled={running}
          />
        </div>

        {validationError && <p className="notice notice-error runner-error" role="alert">{validationError}</p>}
        {runError && <p className="notice notice-error runner-error" role="alert">{runError}</p>}

        <div className="runner-actions">
          <button type="submit" className="button button-primary" disabled={running}>
            {running ? (
              <>
                <span className="runner-spinner" aria-hidden="true" />
                Running tests…
              </>
            ) : "Run Playwright tests"}
          </button>
        </div>
        {executionId && !(workflowProgress.progress?.status === "success" && hasExecutionResult) && (
          <WorkflowProgressBar
            progress={workflowProgress.progress}
            title="Running Playwright tests"
            indeterminateWhileRunning
            timedOut={workflowProgress.timedOut}
            unavailable={workflowProgress.unavailable}
          />
        )}
      </form>
    </section>
  );
}
