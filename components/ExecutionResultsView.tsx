import type { PlaywrightRunResult } from "@/lib/playwright-webhook";

interface ExecutionResultsViewProps {
  result: PlaywrightRunResult | null;
  resultPending: boolean;
  resultError: string | null;
}

export default function ExecutionResultsView({
  result,
  resultPending,
  resultError,
}: ExecutionResultsViewProps) {
  if (!result) {
    return (
      <section className="panel execution-results-panel" aria-busy={resultPending}>
        <header className="panel-header">
          <div className="panel-header-copy">
            <h2 className="card-title">Execution results</h2>
            <p className="panel-meta">Checking saved results for {resultPending ? "this spec…" : "this spec."}</p>
          </div>
        </header>
        {resultError && <p role="alert" className="notice notice-error runner-error">{resultError}</p>}
        <div className="empty-state execution-results-empty">
          <p className="empty-state-title">
            {resultPending ? "Looking for saved test results…" : "No saved result found yet"}
          </p>
          <p className="empty-state-copy">
            The result webhook is checked every 10 seconds while this screen is visible.
          </p>
        </div>
      </section>
    );
  }

  const passRate = result.summary.passRate
    ?? (result.summary.total > 0
      ? `${Math.round((result.summary.passed / result.summary.total) * 100)}%`
      : "—");

  return (
    <section className="panel execution-results-panel" aria-live="polite" aria-busy={resultPending}>
      <header className="panel-header">
        <div className="panel-header-copy">
          <h2 className="card-title">Execution results</h2>
          <p className="panel-meta">
            <span className="execution-file-name" title={result.fileName}>{result.fileName}</span>
            {result.targetUrl && (
              <>
                {" · "}
                <span className="execution-target-url" title={result.targetUrl}>{result.targetUrl}</span>
              </>
            )}
            {result.duration && <> · {result.duration}</>}
            {result.jobId && <> · Job {result.jobId}</>}
          </p>
        </div>
        <span className={`execution-status${result.success ? "" : " has-failures"}`}>
          {result.success ? "Run passed" : "Run failed"}
        </span>
      </header>

      {resultError && <p role="alert" className="notice notice-error runner-error">{resultError}</p>}
      {result.headline && <p className="execution-headline">{result.headline}</p>}
      {result.startedAt && <p className="execution-run-meta">Started {result.startedAt}</p>}

      <div className="execution-summary" aria-label="Run summary">
        <div className="execution-summary-total">
          <span>Total</span>
          <strong>{result.summary.total}</strong>
        </div>
        <div className="execution-summary-passed">
          <span>Passed</span>
          <strong>{result.summary.passed}</strong>
        </div>
        <div className="execution-summary-failed">
          <span>Failed</span>
          <strong>{result.summary.failed}</strong>
        </div>
        <div className="execution-summary-skipped">
          <span>Skipped</span>
          <strong>{result.summary.skipped}</strong>
        </div>
        <div className="execution-summary-rate">
          <span>Pass rate</span>
          <strong>{passRate}</strong>
        </div>
      </div>

      <div className="execution-categories">
        {result.resultsByCategory.length === 0 ? (
          <p className="execution-no-categories">No category breakdown was returned for this run.</p>
        ) : (
          result.resultsByCategory.map((category, index) => (
            <section className="execution-category" key={`${category.category}-${index}`}>
              <h3>{category.category}</h3>
              <p className="execution-category-counts">
                {category.total} total · {category.passedCount} passed · {category.failedCount} failed · {category.skippedCount} skipped
              </p>
              {category.total === 0 ? (
                <p className="execution-no-categories">No test cases in this category.</p>
              ) : (
                <>
                  {category.passedCount > 0 && (
                    <div className="execution-test-group">
                      <h4>Passed ({category.passedCount})</h4>
                      {category.passed.length > 0 ? (
                        <ul className="execution-test-list">
                          {category.passed.map((name, testIndex) => (
                            <li className="execution-test-passed" key={`${name}-${testIndex}`}>{name}</li>
                          ))}
                        </ul>
                      ) : <p className="execution-no-categories">Passed test names were not included.</p>}
                    </div>
                  )}
                  {category.failedCount > 0 && (
                    <div className="execution-test-group">
                      <h4>Failed ({category.failedCount})</h4>
                      {category.failed.length > 0 ? (
                        <ul className="execution-test-list">
                          {category.failed.map((test, testIndex) => (
                            <li className="execution-test-failed" key={`${test.name}-${testIndex}`}>
                              <strong>{test.name}</strong>
                              <p>{test.reason}</p>
                              {(test.expected || test.received) && (
                                <p>
                                  {test.expected && <>Expected: {test.expected}</>}
                                  {test.expected && test.received && " · "}
                                  {test.received && <>Received: {test.received}</>}
                                </p>
                              )}
                              {test.technicalDetails && (
                                <details>
                                  <summary>Technical details</summary>
                                  <pre>{test.technicalDetails}</pre>
                                </details>
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : <p className="execution-no-categories">Failed test details were not included.</p>}
                    </div>
                  )}
                  {category.skippedCount > 0 && (
                    <div className="execution-test-group">
                      <h4>Skipped ({category.skippedCount})</h4>
                      {category.skipped.length > 0 ? (
                        <ul className="execution-test-list">
                          {category.skipped.map((name, testIndex) => (
                            <li key={`${name}-${testIndex}`}>{name}</li>
                          ))}
                        </ul>
                      ) : <p className="execution-no-categories">Skipped test names were not included.</p>}
                    </div>
                  )}
                </>
              )}
            </section>
          ))
        )}
      </div>
    </section>
  );
}
