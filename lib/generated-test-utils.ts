import type { TestFileInfo } from "@/lib/types";

const CATEGORY_PATTERNS = [
  { label: "Security", expression: /security/ },
  { label: "Performance", expression: /performance|perf/ },
  { label: "UI/UX", expression: /ui[\s._/-]*ux|uiux|ux/ },
  { label: "Design", expression: /design/ },
  { label: "Functional", expression: /functional|functionality/ },
] as const;

export const TEST_CATEGORY_NAMES = [
  "Functional",
  "Security",
  "Performance",
  "UI/UX",
  "Design",
  "Other / Uncategorized",
] as const;

export type TestCategoryName = (typeof TEST_CATEGORY_NAMES)[number];

export interface TestCategoryCount {
  category: TestCategoryName;
  count: number;
}

export interface TestCategorySummary {
  total: number;
  categories: TestCategoryCount[];
}

const CATEGORY_PREFIX = /^(?:\[(?:security|performance|perf|ui[\s._/-]*ux|uiux|ux|design|functional|functionality)\]\s*|(?:security|performance|perf|ui[\s._/-]*ux|uiux|ux|design|functional|functionality)[\s._-]+)/i;
const GENERATED_TEST_EXTENSION = /\.(?:spec|test)\.(?:tsx?|jsx?|mjs|cjs)$|\.feature$/i;
const MATCH_SUFFIXES = new Set(["video", "recording", "recorded", "test", "spec"]);
const TEST_DECLARATION_PATTERN = /\b(?:test|it|specify)(?:\.(?:skip|only|fixme|fail|slow))?\s*\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|`((?:\\.|[^`\\])*)`)/g;
const DESCRIBE_PATTERN = /\b(?:(?:test|it)\.)?describe(?:\.(?:serial|parallel))?\s*\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|`((?:\\.|[^`\\])*)`)/g;
const CATEGORY_MATCHERS: Array<{ category: Exclude<TestCategoryName, "Other / Uncategorized">; expression: RegExp }> = [
  { category: "Functional", expression: /\bfunctional(?:ity)?\b/i },
  { category: "Security", expression: /\bsecurity\b/i },
  { category: "Performance", expression: /\bperformance\b|\bperf\b/i },
  { category: "UI/UX", expression: /\bui[\s._/-]*ux\b|\buiux\b|\bux\b/i },
  { category: "Design", expression: /\bdesign\b/i },
];

function basename(filename: string): string {
  return filename.split(/[\\/]/).pop() ?? filename;
}

function getStem(filename: string, generatedTest: boolean): string | null {
  let stem = basename(filename);
  if (generatedTest) {
    if (!GENERATED_TEST_EXTENSION.test(stem)) return null;
    stem = stem.replace(GENERATED_TEST_EXTENSION, "");
    stem = stem.replace(/^(?:(?:generated|test|spec)[\s._-]+)+/i, "");
  } else {
    stem = stem.replace(/\.[^.]+$/, "");
  }

  stem = stem.replace(CATEGORY_PREFIX, "");
  return stem;
}

function getMatchKeys(stem: string): Set<string> {
  const words = stem.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const keys = new Set<string>();
  while (words.length > 0) {
    keys.add(words.join(""));
    if (words.length === 1 || !MATCH_SUFFIXES.has(words[words.length - 1])) break;
    words.pop();
  }
  return keys;
}

export function findMatchingTestFile(videoName: string, files: TestFileInfo[]): TestFileInfo | null {
  const videoStem = getStem(videoName, false);
  if (!videoStem) return null;
  const videoKeys = getMatchKeys(videoStem);

  return files.find((file) => {
    const testStem = getStem(file.name, true);
    if (!testStem) return false;
    const testKeys = getMatchKeys(testStem);
    return [...videoKeys].some((key) => testKeys.has(key));
  }) ?? null;
}

export function getTestCategories(filename: string, content = ""): string[] {
  const file = basename(filename).toLowerCase();
  return CATEGORY_PATTERNS
    .filter(({ expression }) => {
      if (new RegExp(`(?:^|[^a-z0-9])(?:${expression.source})(?:$|[^a-z0-9])`, "i").test(file)) return true;
      const marker = new RegExp(
        `(?:@|\\bcategory\\s*[:=]\\s*|\\b(?:describe|test|it)\\s*\\(\\s*["'\`])\\s*(?:${expression.source})\\b`,
        "i",
      );
      return marker.test(content);
    })
    .map(({ label }) => label);
}

function getCapturedTitle(match: RegExpMatchArray): string {
  return match[1] ?? match[2] ?? match[3] ?? "";
}

function findClosingBrace(source: string, openingIndex: number): number {
  let depth = 0;
  let quote: "'" | '"' | "`" | null = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  for (let index = openingIndex; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];

    if (lineComment) {
      if (character === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (character === "*" && next === "/") {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (quote) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = null;
      continue;
    }
    if (character === "/" && next === "/") {
      lineComment = true;
      index += 1;
    } else if (character === "/" && next === "*") {
      blockComment = true;
      index += 1;
    } else if (character === "'" || character === '"' || character === "`") {
      quote = character;
    } else if (character === "{") {
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return source.length;
}

function getCategoryFromText(text: string): Exclude<TestCategoryName, "Other / Uncategorized"> | null {
  return CATEGORY_MATCHERS.find(({ expression }) => expression.test(text))?.category ?? null;
}

function getTestCases(content: string): Array<{ title: string; index: number; context: string }> {
  const declarations = [...content.matchAll(TEST_DECLARATION_PATTERN)];
  if (declarations.length > 0) {
    const describeScopes = [...content.matchAll(DESCRIBE_PATTERN)].flatMap((match) => {
      const title = getCapturedTitle(match);
      const category = getCategoryFromText(title);
      if (!category || match.index === undefined) return [];
      const openingIndex = content.indexOf("{", match.index + match[0].length);
      if (openingIndex < 0) return [];
      return [{ category, openingIndex, closingIndex: findClosingBrace(content, openingIndex) }];
    });

    return declarations.flatMap((match) => {
      if (match.index === undefined) return [];
      const scopes = describeScopes
        .filter((scope) => scope.openingIndex < match.index && scope.closingIndex > match.index)
        .sort((a, b) => (a.closingIndex - a.openingIndex) - (b.closingIndex - b.openingIndex));
      const describeCategory = scopes[0]?.category;
      return [{ title: getCapturedTitle(match), index: match.index, context: describeCategory ?? "" }];
    });
  }

  const scenarios = [...content.matchAll(/^\s*Scenario(?: Outline)?\s*:\s*(.+)$/gim)];
  if (scenarios.length > 0) {
    return scenarios.flatMap((match) => {
      if (match.index === undefined) return [];
      const beforeScenario = content.slice(0, match.index);
      const feature = [...beforeScenario.matchAll(/^\s*(?:Feature|Rule)\s*:\s*(.+)$/gim)].pop();
      return [{
        title: match[1].trim(),
        index: match.index,
        context: feature?.[1] ?? "",
      }];
    });
  }

  return [];
}

export function summarizeTestCategories(filename: string, content: string): TestCategorySummary {
  const counts = new Map<TestCategoryName, number>(
    TEST_CATEGORY_NAMES.map((category) => [category, 0]),
  );
  const cases = getTestCases(content);
  const filenameCategories = getTestCategories(filename);
  const filenameCategory = filenameCategories.length === 1
    ? getCategoryFromText(filenameCategories[0])
    : null;

  for (const testCase of cases) {
    const category =
      getCategoryFromText(testCase.title)
      ?? getCategoryFromText(testCase.context)
      ?? filenameCategory
      ?? "Other / Uncategorized";
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }

  return {
    total: cases.length,
    categories: TEST_CATEGORY_NAMES.map((category) => ({
      category,
      count: counts.get(category) ?? 0,
    })),
  };
}
