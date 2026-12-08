import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { evaluateCriteria, extractCriterionCodes, parseJUnitXml, parseReportArchive } from "@/lib/validation/junit";

const VITEST_XML = `<?xml version="1.0" encoding="UTF-8" ?>
<testsuites name="vitest tests" tests="4" failures="1" errors="0">
  <testsuite name="produtos.test.ts" tests="4">
    <testcase classname="produtos.test.ts" name="[AC-1.2] cria produto" time="0.01"></testcase>
    <testcase classname="produtos.test.ts" name="[AC-1.2] valida preço &gt; 0" time="0.01"></testcase>
    <testcase classname="produtos.test.ts" name="[AC-1.3] lista produtos" time="0.01">
      <failure message="expected 2 to be 3" type="AssertionError">stack</failure>
    </testcase>
    <testcase classname="produtos.test.ts" name="[AC-1.4] pendente" time="0"><skipped/></testcase>
  </testsuite>
</testsuites>`;

const PYTEST_XML = `<?xml version="1.0" encoding="utf-8"?>
<testsuite name="pytest" tests="2" failures="0" errors="1">
  <testcase classname="tests.test_api" name="test_health_AC-x" time="0.1"/>
  <testcase classname="tests.test_api [AC-2.1]" name="test_login" time="0.1"><error message="boom"/></testcase>
</testsuite>`;

describe("extractCriterionCodes", () => {
  it("extrai códigos únicos", () => {
    expect(extractCriterionCodes("feat: x [AC-1.1] [AC-1.2] e de novo [AC-1.1]")).toEqual(["1.1", "1.2"]);
    expect(extractCriterionCodes("AC-1.1 sem colchetes")).toEqual([]);
  });
});

describe("parseJUnitXml", () => {
  it("lê formato com <testsuites> (Vitest/Jest)", () => {
    const cases = parseJUnitXml(VITEST_XML);
    expect(cases.map((c) => c.status)).toEqual(["passed", "passed", "failed", "skipped"]);
    expect(cases[1].name).toBe("[AC-1.2] valida preço > 0");
  });

  it("lê formato com <testsuite> na raiz (pytest) e trata <error> como falha", () => {
    const cases = parseJUnitXml(PYTEST_XML);
    expect(cases).toHaveLength(2);
    expect(cases[1]).toMatchObject({ status: "failed", classname: "tests.test_api [AC-2.1]" });
  });
});

describe("evaluateCriteria", () => {
  const cases = [...parseJUnitXml(VITEST_XML), ...parseJUnitXml(PYTEST_XML)];

  it("aprova quando todos os testes do código passam", () => {
    const [r] = evaluateCriteria(cases, ["1.2"]);
    expect(r).toMatchObject({ code: "1.2", passed: true });
    expect(r.tests).toHaveLength(2);
  });

  it("reprova quando algum teste falha (inclusive código no classname)", () => {
    expect(evaluateCriteria(cases, ["1.3", "2.1"]).map((r) => [r.code, r.passed])).toEqual([
      ["1.3", false],
      ["2.1", false],
    ]);
  });

  it("ignora critérios sem testes executados (só skipped ou ausentes)", () => {
    expect(evaluateCriteria(cases, ["1.4", "9.9"])).toEqual([]);
  });
});

describe("parseReportArchive", () => {
  it("descompacta e lê todos os XML do artifact, ignorando outros arquivos", () => {
    const zip = zipSync({
      "junit.xml": strToU8(VITEST_XML),
      "nested/pytest.xml": strToU8(PYTEST_XML),
      "coverage.json": strToU8("{}"),
    });
    expect(parseReportArchive(zip)).toHaveLength(6);
  });

  it("recusa artifact com XML demais", () => {
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 51; i++) files[`r${i}.xml`] = strToU8(PYTEST_XML);
    expect(() => parseReportArchive(zipSync(files))).toThrow(/limites/);
  });
});
