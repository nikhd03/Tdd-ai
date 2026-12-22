import { extractExecutionId } from "@/lib/workflow-progress";

export const PLAYWRIGHT_WEBHOOK_URL = "https://ai-automation-stage.oomnieye.com/webhook/run-playwright";
export const PLAYWRIGHT_RESULT_WEBHOOK_URL = "https://ai-automation-stage.oomnieye.com/webhook/Get_result_of_test";
export const PLAYWRIGHT_RESULT_POLL_INTERVAL_MS = 10_000;
const DEFAULT_ALLOWED_TARGET_HOSTNAMES = [
  "dt-app-v2-qa.oomnieye.com",
  "aiautomationpoc.vercel.app",
];

export function getAllowedPlaywrightTargetHostnames(): string[] {
  const configuredHosts = process.env.NEXT_PUBLIC_PLAYWRIGHT_ALLOWED_TARGET_HOSTS;
  if (!configuredHosts?.trim()) return DEFAULT_ALLOWED_TARGET_HOSTNAMES;

  const hostnames = configuredHosts
    .split(",")
    .map((hostname) => hostname.trim().toLowerCase())
    .filter(Boolean);
  return [...new Set([...DEFAULT_ALLOWED_TARGET_HOSTNAMES, ...hostnames])];
}

export interface RunPlaywrightSpecInput {
  fileName: string;
  targetUrl: string;
  code: string;
}

export interface FailedPlaywrightTest {
  name: string;
  reason: string;
  category: string;
  technicalDetails?: string;
  expected?: string;
  received?: string;
}

export interface NamedPlaywrightTest {
  category: string;
  name: string;
}

export interface PlaywrightCategoryResult {
  category: string;
  total: number;
  passedCount: number;
  failedCount: number;
  skippedCount: number;
  passed: string[];
  failed: FailedPlaywrightTest[];
  skipped: string[];
}

export interface PlaywrightRunResult {
  success: boolean;
  status: "passed" | "failed";
  headline?: string;
  fileName: string;
  targetUrl: string;
  jobId?: string;
  startedAt?: string;
  duration?: string;
  summary: {
    total: number;
    passed: number;
    failed: number;
    skipped: number;
    passRate?: string;
  };
  resultsByCategory: PlaywrightCategoryResult[];
}

export interface PlaywrightRunStarted {
  status: "started";
  executionId: string;
  fileName: string;
  targetUrl: string;
}

export type PlaywrightRunResponse = PlaywrightRunResult | PlaywrightRunStarted;

export class PlaywrightWebhookError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = "PlaywrightWebhookError";
  }
}

export function isAllowedPlaywrightTargetUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      getAllowedPlaywrightTargetHostnames().includes(url.hostname.toLowerCase()) &&
      !url.username &&
      !url.password &&
      !url.port
    );
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new PlaywrightWebhookError(`The run response is missing a valid "${field}" value.`);
  }
  return value;
}

function requireCount(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new PlaywrightWebhookError(`The run response is missing a valid "${field}" count.`);
  }
  return value;
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  return requireString(value, field);
}

function parseFailedTests(value: unknown, category: string): FailedPlaywrightTest[] {
  if (!Array.isArray(value)) {
    throw new PlaywrightWebhookError(`The "${category}" results have an invalid failed-test list.`);
  }
  return value.map((item, index) => {
    if (!isRecord(item)) {
      throw new PlaywrightWebhookError(`The "${category}" failed test at position ${index + 1} is invalid.`);
    }
    return {
      name: requireString(item.name, "failed test name"),
      reason: requireString(item.reason, "failure reason"),
      category,
    };
  });
}

function parseLegacyCategories(value: unknown): PlaywrightCategoryResult[] {
  if (!Array.isArray(value)) {
    throw new PlaywrightWebhookError("The run response contains an invalid category breakdown.");
  }
  return value.map((item, index) => {
    if (!isRecord(item)) {
      throw new PlaywrightWebhookError(`The result category at position ${index + 1} is invalid.`);
    }
    const category = requireString(item.category, "category name");
    if (!Array.isArray(item.passed) || !item.passed.every((name) => typeof name === "string")) {
      throw new PlaywrightWebhookError(`The "${category}" results have an invalid passed-test list.`);
    }
    const failed = parseFailedTests(item.failed, category);
    return {
      category,
      total: item.passed.length + failed.length,
      passedCount: item.passed.length,
      failedCount: failed.length,
      skippedCount: 0,
      passed: item.passed,
      failed,
      skipped: [],
    };
  });
}

function parseNamedTests(value: unknown, field: string): NamedPlaywrightTest[] {
  if (!Array.isArray(value)) {
    throw new PlaywrightWebhookError(`The run response contains an invalid "${field}" list.`);
  }
  return value.map((item, index) => {
    if (!isRecord(item)) {
      throw new PlaywrightWebhookError(`The "${field}" test at position ${index + 1} is invalid.`);
    }
    return {
      category: requireString(item.category, `${field} category`),
      name: requireString(item.name, `${field} name`),
    };
  });
}

function parseDetailedFailedTests(value: unknown): FailedPlaywrightTest[] {
  if (!Array.isArray(value)) {
    throw new PlaywrightWebhookError('The run response contains an invalid "failedTests" list.');
  }
  return value.map((item, index) => {
    if (!isRecord(item)) {
      throw new PlaywrightWebhookError(`The failed test at position ${index + 1} is invalid.`);
    }
    return {
      category: requireString(item.category, "failed test category"),
      name: requireString(item.name, "failed test name"),
      reason: requireString(item.reason, "failure reason"),
      technicalDetails: optionalString(item.technicalDetails, "technical details"),
      expected: optionalString(item.expected, "expected value"),
      received: optionalString(item.received, "received value"),
    };
  });
}

function parseDetailedCategories(
  value: unknown,
  passedTests: NamedPlaywrightTest[],
  failedTests: FailedPlaywrightTest[],
  skippedTests: NamedPlaywrightTest[],
): PlaywrightCategoryResult[] {
  if (!Array.isArray(value)) {
    throw new PlaywrightWebhookError("The run response contains an invalid category breakdown.");
  }
  const categories = value.map((item, index) => {
    if (!isRecord(item)) {
      throw new PlaywrightWebhookError(`The result category at position ${index + 1} is invalid.`);
    }
    return {
      category: requireString(item.category, "category name"),
      total: requireCount(item.total, "category total"),
      passedCount: requireCount(item.passed, "category passed"),
      failedCount: requireCount(item.failed, "category failed"),
      skippedCount: requireCount(item.skipped, "category skipped"),
    };
  });
  const categoryNames = new Set(categories.map(({ category }) => category));
  const testCategoryNames = [
    ...passedTests.map(({ category }) => category),
    ...failedTests.map(({ category }) => category),
    ...skippedTests.map(({ category }) => category),
  ];
  if (testCategoryNames.some((category) => !categoryNames.has(category))) {
    throw new PlaywrightWebhookError("The run response contains a test for an unknown category.");
  }

  return categories.map((category) => ({
    ...category,
    passed: passedTests
      .filter((test) => test.category === category.category)
      .map(({ name }) => name),
    failed: failedTests.filter((test) => test.category === category.category),
    skipped: skippedTests
      .filter((test) => test.category === category.category)
      .map(({ name }) => name),
  }));
}

function parseRunResult(data: unknown, targetUrlFallback = ""): PlaywrightRunResult {
  if (Array.isArray(data)) {
    if (data.length !== 1) {
      throw new PlaywrightWebhookError("The run webhook returned an unexpected number of results.");
    }
    data = data[0];
  }
  if (!isRecord(data)) {
    throw new PlaywrightWebhookError("The run webhook returned an invalid response.");
  }

  if (typeof data.status === "string") {
    if (data.status !== "passed" && data.status !== "failed") {
      throw new PlaywrightWebhookError("The run response contains an invalid status.");
    }
    if (!isRecord(data.summary)) {
      throw new PlaywrightWebhookError("The run webhook response is missing its summary.");
    }
    const passedTests = parseNamedTests(data.passedTests, "passedTests");
    const failedTests = parseDetailedFailedTests(data.failedTests);
    const skippedTests = parseNamedTests(data.skippedTests, "skippedTests");
    const summary = {
      total: requireCount(data.summary.total, "total"),
      passed: requireCount(data.summary.passed, "passed"),
      failed: requireCount(data.summary.failed, "failed"),
      skipped: requireCount(data.summary.skipped, "skipped"),
      passRate: optionalString(data.summary.passRate, "passRate"),
    };
    return {
      success: data.status === "passed",
      status: data.status,
      headline: optionalString(data.headline, "headline"),
      fileName: requireString(data.fileName, "fileName"),
      targetUrl: optionalString(data.targetUrl, "targetUrl") ?? targetUrlFallback,
      jobId: optionalString(data.jobId, "jobId"),
      startedAt: optionalString(data.startedAt, "startedAt"),
      duration: optionalString(data.duration, "duration"),
      summary,
      resultsByCategory: parseDetailedCategories(
        data.categories,
        passedTests,
        failedTests,
        skippedTests,
      ),
    };
  }

  if (data.success !== true) {
    const message = typeof data.message === "string" ? data.message : "The Playwright run was not successful.";
    throw new PlaywrightWebhookError(message);
  }
  if (!isRecord(data.summary)) {
    throw new PlaywrightWebhookError("The run webhook response is missing its summary.");
  }
  const summary = {
    total: requireCount(data.summary.total, "total"),
    passed: requireCount(data.summary.passed, "passed"),
    failed: requireCount(data.summary.failed, "failed"),
    skipped: 0,
  };
  return {
    success: summary.failed === 0,
    status: summary.failed === 0 ? "passed" : "failed",
    fileName: requireString(data.fileName, "fileName"),
    targetUrl: optionalString(data.targetUrl, "targetUrl") ?? targetUrlFallback,
    summary,
    resultsByCategory: parseLegacyCategories(data.resultsByCategory),
  };
}

async function responseError(response: Response, webhookName: string): Promise<string> {
  const text = await response.text();
  if (!text) return `The ${webhookName} webhook returned HTTP ${response.status}.`;
  try {
    const data: unknown = JSON.parse(text);
    if (isRecord(data)) {
      const message = data.message ?? data.error;
      if (typeof message === "string") return message;
    }
  } catch {
    // Keep a useful excerpt for plain-text webhook errors.
  }
  return text.slice(0, 300);
}

export async function runPlaywrightSpecViaWebhook(
  input: RunPlaywrightSpecInput,
): Promise<PlaywrightRunResponse> {
  if (!isAllowedPlaywrightTargetUrl(input.targetUrl)) {
    throw new PlaywrightWebhookError(
      `Target URL must use an authorized host (${getAllowedPlaywrightTargetHostnames().join(", ")}) over HTTP or HTTPS.`,
    );
  }

  let response: Response;
  try {
    response = await fetch(PLAYWRIGHT_WEBHOOK_URL, {
      method: "POST",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    });
  } catch (reason) {
    throw new PlaywrightWebhookError(
      reason instanceof Error
        ? `Could not reach the Playwright webhook: ${reason.message}`
        : "Could not reach the Playwright webhook. Check the network and webhook CORS settings.",
    );
  }

  if (!response.ok) {
    throw new PlaywrightWebhookError(await responseError(response, "run"), response.status);
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new PlaywrightWebhookError("The run webhook returned a response that was not valid JSON.", response.status);
  }

  const resultData = Array.isArray(data) && data.length === 1 ? data[0] : data;
  const completedResult = isRecord(resultData)
    && (
      ((resultData.status === "passed" || resultData.status === "failed") && isRecord(resultData.summary))
      || (resultData.success === true && isRecord(resultData.summary))
    );
  const executionId = extractExecutionId(resultData);
  if (executionId && !completedResult) {
    if (!isRecord(resultData)) {
      throw new PlaywrightWebhookError("The run webhook returned an invalid started response.");
    }
    return {
      status: "started",
      executionId,
      fileName: requireString(resultData.fileName, "fileName"),
      targetUrl: optionalString(resultData.targetUrl, "targetUrl") ?? input.targetUrl,
    };
  }
  return parseRunResult(data, input.targetUrl);
}

export async function getPlaywrightResultForFile(
  fileName: string,
  signal: AbortSignal,
): Promise<PlaywrightRunResult | null> {
  const trimmedFileName = fileName.trim();
  if (!trimmedFileName) {
    throw new PlaywrightWebhookError("A spec file name is required to fetch its saved results.");
  }

  let response: Response;
  try {
    response = await fetch(PLAYWRIGHT_RESULT_WEBHOOK_URL, {
      method: "POST",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ fileName: trimmedFileName }),
      signal,
    });
  } catch (reason) {
    if (signal.aborted) throw reason;
    throw new PlaywrightWebhookError(
      reason instanceof Error
        ? `Could not reach the result webhook: ${reason.message}`
        : "Could not reach the result webhook. Check the network and webhook CORS settings.",
    );
  }

  if (response.status === 204) return null;
  if (!response.ok) {
    throw new PlaywrightWebhookError(await responseError(response, "result"), response.status);
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new PlaywrightWebhookError(
      "The result webhook returned a response that was not valid JSON.",
      response.status,
    );
  }
  if (Array.isArray(data) && data.length === 0) return null;
  const resultData = Array.isArray(data) && data.length === 1 ? data[0] : data;
  if (isRecord(resultData) && resultData.found === false) return null;
  const result = parseRunResult(data);
  if (result.fileName.toLowerCase() !== trimmedFileName.toLowerCase()) {
    throw new PlaywrightWebhookError(
      `The result webhook returned "${result.fileName}" instead of "${trimmedFileName}".`,
    );
  }
  return result;
}
