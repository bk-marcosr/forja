import { XMLParser } from "fast-xml-parser";
import { unzipSync } from "fflate";

export type TestCaseResult = { name: string; classname: string; status: "passed" | "failed" | "skipped" };

export type CriterionResult = { code: string; passed: boolean; tests: TestCaseResult[] };

/** Nome do artifact que o workflow do projeto precisa publicar. */
export const REPORT_ARTIFACT_NAME = "forja-report";

const CODE_RE = /\[AC-(\d+\.\d+)\]/g;
const MAX_XML_FILES = 50;
const MAX_UNZIPPED_BYTES = 20 * 1024 * 1024;

/** Extrai códigos de critério ("[AC-1.2]") de um texto (nome de teste ou mensagem de commit). */
export function extractCriterionCodes(text: string): string[] {
  return [...new Set([...text.matchAll(CODE_RE)].map((m) => m[1]))];
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  isArray: (name) => name === "testsuite" || name === "testcase",
  processEntities: true,
});

type RawCase = { name?: string; classname?: string; failure?: unknown; error?: unknown; skipped?: unknown };
type RawSuite = { testcase?: RawCase[]; testsuite?: RawSuite[] };

function collectCases(suites: RawSuite[] | undefined, out: TestCaseResult[]): void {
  for (const suite of suites ?? []) {
    for (const tc of suite.testcase ?? []) {
      const status =
        tc.failure !== undefined || tc.error !== undefined ? "failed" : tc.skipped !== undefined ? "skipped" : "passed";
      out.push({ name: String(tc.name ?? ""), classname: String(tc.classname ?? ""), status });
    }
    collectCases(suite.testsuite, out);
  }
}

/** Aceita <testsuites> ou <testsuite> na raiz (formatos de Vitest, Jest, pytest, JUnit, Go). */
export function parseJUnitXml(xml: string): TestCaseResult[] {
  const doc = parser.parse(xml) as { testsuites?: RawSuite; testsuite?: RawSuite[] };
  const out: TestCaseResult[] = [];
  if (doc.testsuites) {
    collectCases(doc.testsuites.testsuite, out);
    collectCases([{ testcase: doc.testsuites.testcase }], out);
  }
  collectCases(doc.testsuite, out);
  return out;
}

/** Descompacta o zip do artifact e parseia todos os .xml (com limites contra zip bomb). */
export function parseReportArchive(zip: Uint8Array): TestCaseResult[] {
  let total = 0;
  let files = 0;
  const entries = unzipSync(zip, {
    filter: (file) => {
      if (!file.name.toLowerCase().endsWith(".xml")) return false;
      files++;
      total += file.originalSize;
      if (files > MAX_XML_FILES || total > MAX_UNZIPPED_BYTES) {
        throw new Error("Relatório de testes excede os limites (50 arquivos / 20 MB).");
      }
      return true;
    },
  });
  const decoder = new TextDecoder();
  return Object.values(entries).flatMap((data) => parseJUnitXml(decoder.decode(data)));
}

/**
 * Um critério passa quando existe ao menos um teste marcado com o código dele
 * e nenhum desses testes falhou. Testes só pulados não contam como evidência.
 */
export function evaluateCriteria(cases: TestCaseResult[], codes: string[]): CriterionResult[] {
  return codes.flatMap((code) => {
    const tests = cases.filter((tc) => extractCriterionCodes(`${tc.classname} ${tc.name}`).includes(code));
    const ran = tests.filter((t) => t.status !== "skipped");
    if (ran.length === 0) return [];
    return [{ code, passed: ran.every((t) => t.status === "passed"), tests }];
  });
}
