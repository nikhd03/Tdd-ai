import type { PlaywrightRunResult } from "@/lib/playwright-webhook";

interface ExecutionResultsViewProps {
  result: PlaywrightRunResult | null;
}

export default function ExecutionResultsView({ result }: ExecutionResultsViewProps) {
  if (!result) {
    return (
      <section className="panel execution-results-panel">
        <header className="panel-header">
          <div className="panel-header-copy">
            <h2 className="card-title">Execution results</h2>
            <p className="panel-meta">Your latest run results will appear here.</p>
          </div>
        </header>
        <div className="empty-state execution-results-empty">
          <p className="empty-state-title">No test run yet</p>
          <p className="empty-state-copy">Choose a spec and target URL, then run your Playwright tests.</p>
        </div>
      </section>
    );
  }

  return (
    <section className="panel execution-results-panel" aria-live="polite">
      <header className="panel-header">
        <div className="panel-header-copy">
          <h2 className="card-title">Execution results</h2>
          <p className="panel-meta">
            <span className="execution-file-name" title={result.fileName}>{result.fileName}</span>
            {" · "}
            <span className="execution-target-url" title={result.targetUrl}>{result.targetUrl}</span>
          </p>
        </div>
        <span className={`execution-status${result.summary.failed > 0 ? " has-failures" : ""}`}>
          {result.summary.failed > 0 ? "Failures found" : "Run passed"}
        </span>
      </header>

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
      </div>

      <div className="execution-categories">
        {result.resultsByCategory.length === 0 ? (
          <p className="execution-no-categories">No category breakdown was returned for this run.</p>
        ) : (
          result.resultsByCategory.map((category, index) => (
            <section className="execution-category" key={`${category.category}-${index}`}>
              <h3>{category.category}</h3>
              {category.passed.length === 0 && category.failed.length === 0 ? (
                <p className="execution-no-categories">No test cases in this category.</p>
              ) : (
                <>
                  {category.passed.length > 0 && (
                    <div className="execution-test-group">
                      <h4>Passed ({category.passed.length})</h4>
                      <ul className="execution-test-list">
                        {category.passed.map((name, testIndex) => (
                          <li className="execution-test-passed" key={`${name}-${testIndex}`}>{name}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {category.failed.length > 0 && (
                    <div className="execution-test-group">
                      <h4>Failed ({category.failed.length})</h4>
                      <ul className="execution-test-list">
                        {category.failed.map((test, testIndex) => (
                          <li className="execution-test-failed" key={`${test.name}-${testIndex}`}>
                            <strong>{test.name}</strong>
                            <p>{test.reason}</p>
                          </li>
                        ))}
                      </ul>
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
