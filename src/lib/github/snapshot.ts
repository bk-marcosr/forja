import { unzipSync } from "fflate";

export type RepoFile = { path: string; content: string };

const SKIP_DIRS = /(^|\/)(node_modules|dist|build|out|\.next|\.nuxt|vendor|coverage|target|bin|obj|\.git|\.venv|venv|__pycache__|\.turbo|\.vercel)\//;
const SKIP_FILES = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|poetry\.lock|Cargo\.lock|go\.sum|composer\.lock|Gemfile\.lock)$/;
const TEXT_EXT =
  /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|rb|php|cs|swift|dart|ex|exs|sql|prisma|graphql|gql|json|ya?ml|toml|md|html|css|scss|vue|svelte|sh|env\.example)$|(^|\/)(Dockerfile|Makefile|README[^/]*)$/i;

const MAX_FILE_CHARS = 20_000;

/** Prioridade: arquivos que citam critérios, README/config, depois código e testes menores primeiro. */
function priority(file: RepoFile): number {
  if (file.content.includes("[AC-")) return 0;
  if (/(^|\/)README/i.test(file.path)) return 1;
  if (/(^|\/)(package\.json|pyproject\.toml|go\.mod|Cargo\.toml|docker-compose\.ya?ml|Dockerfile|\.github\/workflows\/[^/]+)$/.test(file.path)) return 2;
  if (/\.(sql|prisma)$/.test(file.path) || /migrations?\//.test(file.path)) return 3;
  return 4;
}

/**
 * Converte o zipball do GitHub num recorte do repositório que cabe no orçamento de
 * contexto. O zipball vem com um diretório raiz "<owner>-<repo>-<sha>/" que é removido.
 */
export function snapshotFromZip(zip: Uint8Array, budgetChars = 300_000): { files: RepoFile[]; omitted: string[] } {
  const entries = unzipSync(zip, {
    filter: (f) => f.originalSize > 0 && f.originalSize <= 200_000 && !f.name.endsWith("/"),
  });
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const all: RepoFile[] = [];
  for (const [name, data] of Object.entries(entries)) {
    const path = name.replace(/^[^/]+\//, "");
    if (!path || SKIP_DIRS.test(path) || SKIP_FILES.test(path) || !TEXT_EXT.test(path)) continue;
    const content = decoder.decode(data);
    if (content.includes("\u0000")) continue; // binário disfarçado
    all.push({ path, content: content.length > MAX_FILE_CHARS ? `${content.slice(0, MAX_FILE_CHARS)}\n/* ...truncado... */` : content });
  }

  all.sort((a, b) => priority(a) - priority(b) || a.content.length - b.content.length || a.path.localeCompare(b.path));

  const files: RepoFile[] = [];
  const omitted: string[] = [];
  let used = 0;
  for (const f of all) {
    if (used + f.content.length > budgetChars) {
      omitted.push(f.path);
      continue;
    }
    files.push(f);
    used += f.content.length;
  }
  return { files, omitted };
}

/** Lista de arquivos no formato que o modelo lê melhor (tags com caminho). */
export function renderSnapshot(files: RepoFile[]): string {
  return files.map((f) => `<file path="${f.path.replace(/"/g, "'")}">\n${f.content}\n</file>`).join("\n");
}
