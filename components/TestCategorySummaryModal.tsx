"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, getTestFile } from "@/lib/api";
import { summarizeTestCategories, type TestCategorySummary } from "@/lib/generated-test-utils";
import type { ActivityEvent, TestFileInfo } from "@/lib/types";
import PlaywrightRunnerPanel from "@/components/PlaywrightRunnerPanel";
import ExecutionResultsView from "@/components/ExecutionResultsView";
import {
  getPlaywrightResultForFile,
  PLAYWRIGHT_RESULT_POLL_INTERVAL_MS,
  type PlaywrightRunResult,
} from "@/lib/playwright-webhook";
import CloseButton from "@/components/CloseButton";

interface TestCategorySummaryModalProps {
  file: TestFileInfo;
  onClose: () => void;
  onOpenCode: (file: TestFileInfo) => void;
  onExecutionComplete: (result: PlaywrightRunResult) => void;
  onActivity?: (event: Omit<ActivityEvent, "id" | "timestamp">) => void;
}

type SummaryState =
  | { kind: "loading" }
  | { kind: "ready"; summary: TestCategorySummary; code: string }
  | { kind: "error"; message: string };

export default function TestCategorySummaryModal({
  file,
  onClose,
  onOpenCode,
  onExecutionComplete,
  onActivity,
}: TestCategorySummaryModalProps) {
  const [state, setState] = useState<SummaryState>({ kind: "loading" });
  const [executionResult, setExecutionResult] = useState<PlaywrightRunResult | null>(null);
  const [resultPollPending, setResultPollPending] = useState(true);
  const [resultPollError, setResultPollError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const immediateResultFetchRef = useRef<(() => void) | null>(null);
  const activeRunRef = useRef(false);
  const runEpochRef = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: "loading" });
    setExecutionResult(null);

    getTestFile(file.name, controller.signal)
      .then(({ content }) => {
        if (controller.signal.aborted) return;
        const summary = summarizeTestCategories(file.name, content);
        setState({ kind: "ready", summary, code: content });
        onActivity?.({
          category: "view",
          status: "success",
          source: "VM Server",
          title: "Generated test categories reviewed",
          message: file.name,
          metadata: { fileName: file.name, testCaseCount: summary.total },
        });
      })
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === "AbortError") return;
        setState({
          kind: "error",
          message: reason instanceof ApiError || reason instanceof Error
            ? reason.message
            : "Could not load this generated test file.",
        });
      });

    return () => controller.abort();
  }, [file.name, file.modifiedAt, file.size, onActivity, reloadKey]);

  useEffect(() => {
    let disposed = false;
    let polling = false;
    let immediateRequested = false;
    let immediatePollInFlight = false;
    let timer: number | null = null;
    let activeController: AbortController | null = null;

    const pollForResult = async (immediate = false) => {
      if (disposed) return;
      if (document.visibilityState !== "visible") {
        if (immediate) immediateRequested = true;
        return;
      }
      if (polling) {
        if (immediate) immediateRequested = true;
        return;
      }
      polling = true;
      immediatePollInFlight = immediate;
      const controller = new AbortController();
      activeController = controller;
      setResultPollPending(true);
      const requestRunEpoch = runEpochRef.current;
      const requestedDuringRun = activeRunRef.current;

      try {
        const result = await getPlaywrightResultForFile(file.name, controller.signal);
        if (!disposed) {
          setResultPollError(null);
          if (result && !requestedDuringRun && !activeRunRef.current && requestRunEpoch === runEpochRef.current) {
            setExecutionResult(result);
          }
        }
      } catch (reason) {
        if (!disposed && !controller.signal.aborted) {
          setResultPollError(
            reason instanceof Error ? reason.message : "Could not load saved test results.",
          );
        }
      } finally {
        polling = false;
        immediatePollInFlight = false;
        if (activeController === controller) activeController = null;
        if (!disposed) {
          setResultPollPending(false);
          if (document.visibilityState === "visible") {
            if (immediateRequested) {
              immediateRequested = false;
              timer = window.setTimeout(() => void pollForResult(), 0);
            } else {
              timer = window.setTimeout(
                () => void pollForResult(),
                PLAYWRIGHT_RESULT_POLL_INTERVAL_MS,
              );
            }
          }
        }
      }
    };

    const triggerImmediateFetch = () => {
      if (disposed) return;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      immediateRequested = true;
      if (!polling && document.visibilityState === "visible") {
        immediateRequested = false;
        void pollForResult(true);
      }
    };
    immediateResultFetchRef.current = triggerImmediateFetch;

    const handleVisibilityChange = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      if (document.visibilityState === "hidden") {
        if (immediatePollInFlight) immediateRequested = true;
        activeController?.abort();
      } else if (!polling) {
        const immediate = immediateRequested;
        immediateRequested = false;
        void pollForResult(immediate);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    void pollForResult();

    return () => {
      disposed = true;
      if (immediateResultFetchRef.current === triggerImmediateFetch) {
        immediateResultFetchRef.current = null;
      }
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (timer !== null) window.clearTimeout(timer);
      activeController?.abort();
    };
  }, [file.name]);

  const handleExecutionStarted = useCallback(() => {
    runEpochRef.current += 1;
    activeRunRef.current = true;
    setExecutionResult(null);
    setResultPollError(null);
  }, []);

  const handleProgressSuccess = useCallback(() => {
    activeRunRef.current = false;
    immediateResultFetchRef.current?.();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  return (
    <div
      className="viewer-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="panel category-summary-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="category-summary-title"
        aria-busy={state.kind === "loading"}
      >
        <header className="panel-header category-summary-header">
          <div className="panel-header-copy">
            <h2 id="category-summary-title" className="card-title">Test category breakdown</h2>
            <p className="panel-meta category-summary-filename" title={file.name}>{file.name}</p>
          </div>
          <CloseButton label="Close category breakdown" onClick={onClose} />
        </header>

        <div className="category-summary-content">
          {state.kind === "loading" && (
            <div className="empty-state">
              <p className="empty-state-title">Analyzing test cases…</p>
              <p className="empty-state-copy">Loading the generated file from the VM.</p>
            </div>
          )}

          {state.kind === "error" && (
            <div className="empty-state">
              <div>
                <p role="alert" className="notice notice-error">{state.message}</p>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => setReloadKey((key) => key + 1)}
                >
                  Retry
                </button>
              </div>
            </div>
          )}

          {state.kind === "ready" && (
            <>
              {state.summary.total === 0 ? (
                <div className="empty-state">
                  <p className="empty-state-title">No test cases found</p>
                  <p className="empty-state-copy">This file loaded successfully, but no test declarations or scenarios were detected.</p>
                </div>
              ) : (
                <section className="category-overview" aria-labelledby="category-overview-title">
                  <header className="category-breakdown-header">
                    <div>
                      <p className="category-summary-kicker">TEST ANALYSIS</p>
                      <h3 id="category-overview-title">Coverage by category</h3>
                    </div>
                    <span className="category-breakdown-count">
                      {state.summary.categories.length} categories
                    </span>
                  </header>
                  <div className="category-summary-total">
                    <div className="category-summary-total-main">
                      <span className="category-summary-total-label">Total test cases</span>
                      <div className="category-summary-total-value">
                        <strong>{state.summary.total}</strong>
                        <span>identified in this generated spec</span>
                      </div>
                    </div>
                    <div className="category-total-aside">
                      <span>Categories with tests</span>
                      <strong>{state.summary.categories.filter(({ count }) => count > 0).length}</strong>
                    </div>
                  </div>
                  <ul className="category-summary-list" aria-label="Test cases by category">
                    {state.summary.categories.map(({ category, count }) => {
                      const percentage = Math.round((count / state.summary.total) * 100);
                      return (
                        <li className="category-summary-card" key={category}>
                          <div className="category-summary-card-top">
                            <div className="category-summary-card-copy">
                              <span className="category-summary-dot" aria-hidden="true" />
                              <span className="category-summary-name">{category}</span>
                            </div>
                            <strong className="category-summary-count">{count}</strong>
                          </div>
                          <div className="category-summary-card-meta">
                            <span>{count === 1 ? "1 test case" : `${count} test cases`}</span>
                            <span>{percentage}% of total</span>
                          </div>
                          <div
                            className="category-summary-progress"
                            role="progressbar"
                            aria-label={`${category}: ${count} test cases`}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={percentage}
                          >
                            <span style={{ width: `${percentage}%` }} />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
              <PlaywrightRunnerPanel
                initialFileName={file.name}
                initialCode={state.code}
                onExecutionStarted={handleExecutionStarted}
                onProgressSuccess={handleProgressSuccess}
                hasExecutionResult={executionResult !== null}
                onExecutionComplete={(result) => {
                  setExecutionResult(result);
                  onExecutionComplete(result);
                }}
              />
              <ExecutionResultsView
                result={executionResult}
                resultPending={resultPollPending}
                resultError={resultPollError}
              />
            </>
          )}
        </div>

        <footer className="category-summary-actions">
          <button type="button" className="button button-primary" onClick={() => onOpenCode(file)}>
            Open Full Code
          </button>
        </footer>
      </section>
    </div>
  );
}
