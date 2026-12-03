export const PLAYWRIGHT_WEBHOOK_URL = "https://ai-automation-stage.oomnieye.com/webhook/run-playwright";
const ALLOWED_TARGET_HOSTNAME = "dt-app-v2-qa.oomnieye.com";

export interface RunPlaywrightSpecInput {
  fileName: string;
  targetUrl: string;
  code: string;
}

export interface FailedPlaywrightTest {
  name: string;
  reason: string;
}

export interface PlaywrightCategoryResult {
  category: string;
  passed: string[];
  failed: FailedPlaywrightTest[];
}

export interface PlaywrightRunResult {
  success: boolean;
  fileName: string;
  targetUrl: string;
  summary: {
    total: number;
    passed: number;
    failed: number;
  };
  resultsByCategory: PlaywrightCategoryResult[];
}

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
      url.hostname.toLowerCase() === ALLOWED_TARGET_HOSTNAME &&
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
    };
  });
}

function parseCategories(value: unknown): PlaywrightCategoryResult[] {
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
    return {
      category,
      passed: item.passed,
      failed: parseFailedTests(item.failed, category),
    };
  });
}

function parseRunResult(data: unknown): PlaywrightRunResult {
  if (!isRecord(data)) {
    throw new PlaywrightWebhookError("The run webhook returned an invalid response.");
  }
  if (data.success !== true) {
    const message = typeof data.message === "string" ? data.message : "The Playwright run was not successful.";
    throw new PlaywrightWebhookError(message);
  }
  if (!isRecord(data.summary)) {
    throw new PlaywrightWebhookError("The run webhook response is missing its summary.");
  }
  return {
    success: true,
    fileName: requireString(data.fileName, "fileName"),
    targetUrl: requireString(data.targetUrl, "targetUrl"),
    summary: {
      total: requireCount(data.summary.total, "total"),
      passed: requireCount(data.summary.passed, "passed"),
      failed: requireCount(data.summary.failed, "failed"),
    },
    resultsByCategory: parseCategories(data.resultsByCategory),
  };
}

async function responseError(response: Response): Promise<string> {
  const text = await response.text();
  if (!text) return `The run webhook returned HTTP ${response.status}.`;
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
): Promise<PlaywrightRunResult> {
  if (!isAllowedPlaywrightTargetUrl(input.targetUrl)) {
    throw new PlaywrightWebhookError(
      `Target URL must use the authorized host ${ALLOWED_TARGET_HOSTNAME} over HTTP or HTTPS.`,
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
    throw new PlaywrightWebhookError(await responseError(response), response.status);
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new PlaywrightWebhookError("The run webhook returned a response that was not valid JSON.", response.status);
  }
  return parseRunResult(data);
}
