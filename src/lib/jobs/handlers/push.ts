import "server-only";
import { loadOpenMilestoneForRepo, recordEvidenceAndEvaluate, type EvidenceInput } from "@/lib/validation/collect";
import { extractCriterionCodes } from "@/lib/validation/junit";
import type { JobPayload } from "../types";

/**
 * Push na branch padrão: commits que citam "[AC-x.y]" viram evidência
 * dos critérios 'repository' correspondentes (rastreabilidade commit → critério).
 */
export async function handlePush(payload: JobPayload<"github_push">): Promise<void> {
  const ctx = await loadOpenMilestoneForRepo(payload.repoId);
  if (!ctx) return;
  if (payload.ref !== `refs/heads/${ctx.defaultBranch}`) return;

  const repoCriteria = new Map(ctx.criteria.filter((c) => c.evidence_kind === "repository").map((c) => [c.code, c.id]));
  if (repoCriteria.size === 0) return;

  const items: EvidenceInput[] = [];
  for (const commit of payload.commits) {
    for (const code of extractCriterionCodes(commit.message)) {
      const criterionId = repoCriteria.get(code);
      if (!criterionId) continue;
      items.push({
        criterionId,
        kind: "repository",
        passed: true,
        source: `commit:${commit.id}`,
        payload: { sha: commit.id, url: commit.url, message: commit.message.slice(0, 500) },
      });
    }
  }

  await recordEvidenceAndEvaluate(ctx.milestoneId, items);
}
