"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchProgressByExecution,
  fetchProgressByFile,
  type WorkflowProgress,
} from "@/lib/workflow-progress";

const POLL_INTERVAL_MS = 3_000;
const MAX_CONSECUTIVE_FAILURES = 5;

interface UseWorkflowProgressInput {
  executionId?: string | null;
  driveFileId?: string | null;
  workflowId: string;
  enabled: boolean;
  maxDurationMs: number;
}

interface UseWorkflowProgressOutput {
  progress: WorkflowProgress | null;
  isPolling: boolean;
  timedOut: boolean;
  unavailable: boolean;
  reset: () => void;
}

export function useWorkflowProgress({
  executionId = null,
  driveFileId = null,
  workflowId,
  enabled,
  maxDurationMs,
}: UseWorkflowProgressInput): UseWorkflowProgressOutput {
  const [progress, setProgress] = useState<WorkflowProgress | null>(null);
  const [isPolling, setIsPolling] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const lastPercent = useRef(0);

  const reset = useCallback(() => {
    lastPercent.current = 0;
    setProgress(null);
    setIsPolling(false);
    setTimedOut(false);
    setUnavailable(false);
    setResetKey((current) => current + 1);
  }, []);

  useEffect(() => {
    if (!enabled) {
      setIsPolling(false);
      return;
    }

    if (!executionId && !driveFileId) {
      setUnavailable(true);
      setIsPolling(false);
      return;
    }

    let disposed = false;
    let stopped = false;
    let polling = false;
    let resumeRequested = false;
    let consecutiveFailures = 0;
    let knownExecutionId = executionId;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let activeController: AbortController | null = null;
    const startedAt = Date.now();

    lastPercent.current = 0;
    setProgress(null);
    setTimedOut(false);
    setUnavailable(false);
    setIsPolling(true);

    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const stop = (outcome?: "timeout" | "unavailable") => {
      if (stopped) return;
      stopped = true;
      clearTimer();
      if (timeoutTimer !== null) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      activeController?.abort();
      activeController = null;
      setIsPolling(false);
      if (outcome === "timeout") setTimedOut(true);
      if (outcome === "unavailable") setUnavailable(true);
    };

    const scheduleNext = () => {
      if (!disposed && !stopped) {
        clearTimer();
        timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
      }
    };

    const poll = async () => {
      if (disposed || stopped || document.visibilityState === "hidden") return;
      if (polling) return;
      if (Date.now() - startedAt >= maxDurationMs) {
        stop("timeout");
        return;
      }

      polling = true;
      const controller = new AbortController();
      activeController = controller;
      try {
        let next: WorkflowProgress;
        if (knownExecutionId) {
          next = await fetchProgressByExecution(knownExecutionId, controller.signal);
        } else if (driveFileId) {
          next = await fetchProgressByFile(driveFileId, workflowId, controller.signal);
        } else {
          stop("unavailable");
          return;
        }
        if (disposed || stopped || controller.signal.aborted) return;

        consecutiveFailures = 0;
        if (!knownExecutionId && next.executionId) knownExecutionId = next.executionId;
        const percent = Math.max(lastPercent.current, next.percent);
        lastPercent.current = percent;
        setProgress({ ...next, percent });

        if (next.status === "success" || next.status === "error") {
          stop();
          return;
        }
      } catch {
        if (disposed || stopped || controller.signal.aborted) return;
        consecutiveFailures += 1;
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          stop("unavailable");
          return;
        }
      } finally {
        if (activeController === controller) activeController = null;
        polling = false;
        if (resumeRequested && !disposed && !stopped && document.visibilityState === "visible") {
          resumeRequested = false;
          void poll();
        }
      }
      scheduleNext();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        clearTimer();
        activeController?.abort();
      } else if (!stopped) {
        clearTimer();
        if (polling) resumeRequested = true;
        else void poll();
      }
    };

    timeoutTimer = setTimeout(() => stop("timeout"), maxDurationMs);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    void poll();

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      clearTimer();
      if (timeoutTimer !== null) clearTimeout(timeoutTimer);
      activeController?.abort();
    };
  }, [driveFileId, enabled, executionId, maxDurationMs, resetKey, workflowId]);

  return { progress, isPolling, timedOut, unavailable, reset };
}
