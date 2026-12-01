"use client";

import { useEffect, useState } from "react";
import { ApiError, getTestFile } from "@/lib/api";
import { summarizeTestCategories, type TestCategorySummary } from "@/lib/generated-test-utils";
import type { ActivityEvent, TestFileInfo } from "@/lib/types";
import CloseButton from "@/components/CloseButton";

interface TestCategorySummaryModalProps {
  file: TestFileInfo;
  onClose: () => void;
  onOpenCode: (file: TestFileInfo) => void;
  onActivity?: (event: Omit<ActivityEvent, "id" | "timestamp">) => void;
}

type SummaryState =
  | { kind: "loading" }
  | { kind: "ready"; summary: TestCategorySummary }
  | { kind: "error"; message: string };

export default function TestCategorySummaryModal({
  file,
  onClose,
  onOpenCode,
  onActivity,
}: TestCategorySummaryModalProps) {
  const [state, setState] = useState<SummaryState>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: "loading" });

    getTestFile(file.name, controller.signal)
      .then(({ content }) => {
        if (controller.signal.aborted) return;
        const summary = summarizeTestCategories(file.name, content);
        setState({ kind: "ready", summary });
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

        <div className="category-summary-content" aria-live="polite">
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

          {state.kind === "ready" && state.summary.total === 0 && (
            <div className="empty-state">
              <p className="empty-state-title">No test cases found</p>
              <p className="empty-state-copy">This file loaded successfully, but no test declarations or scenarios were detected.</p>
            </div>
          )}

          {state.kind === "ready" && state.summary.total > 0 && (
            <>
              <div className="category-summary-total">
                <span>Total test cases</span>
                <strong>{state.summary.total}</strong>
              </div>
              <ul className="category-summary-list">
                {state.summary.categories.map(({ category, count }) => (
                  <li key={category}>
                    <span>{category}</span>
                    <strong>{count}</strong>
                  </li>
                ))}
              </ul>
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
