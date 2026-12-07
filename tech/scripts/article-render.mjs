import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertInlineFormatting, renderArticleFigures } from './article-html.mjs';
import { todayInSeoul } from './content.mjs';
import { decodePandocText } from './html-entities.mjs';
import { highlightShaderBlocks } from './shader-highlighting.mjs';

const require = createRequire(import.meta.url);
const katex = require('../assets/vendor/katex/katex.min.cjs');

export async function articleAssetVersions(project, issue, assets) {
  return new Map(await Promise.all(assets.map(async name => {
    const bytes = await readFile(join(project, issue.assetDirectory, name));
    return [name, createHash('sha256').update(bytes).digest('hex').slice(0, 12)];
  })));
}

export async function renderArticle(project, issue, document, { assetVersions } = {}) {
  assetVersions ??= await articleAssetVersions(project, issue, document.assets);
  const temporary = await mkdtemp(join(tmpdir(), 'frame-pandoc-'));
  let body;
  try {
    const inputFile = join(temporary, 'article.md');
    const outputFile = join(temporary, 'article.html');
    await writeFile(inputFile, document.body);
    const converted = spawnSync(process.env.PANDOC_PATH || 'pandoc', [inputFile, '--from=markdown-implicit_figures', '--to=html5', '--section-divs', '--katex', '--wrap=none', '--output', outputFile], { encoding: 'utf8', timeout: 30000 });
    if (converted.status !== 0) throw new Error(`Pandoc failed for ${issue.id}: ${converted.error?.message || converted.stderr}`);
    body = highlightShaderBlocks(await readFile(outputFile, 'utf8'));
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
  const toc = [...body.matchAll(/<section id="([^"]+)" class="level2">\s*<h2>([\s\S]*?)<\/h2>/g)].map((match) => ({ id: match[1], title: match[2].replace(/^\d+\.\s*/, '') }));
  if (!toc.length) throw new Error(`No article headings converted for ${issue.id}`);
  body = body.replace(/<h2>(\d+)\.\s*([\s\S]*?)<\/h2>/g, '<h2><span class="section-number">$1</span>$2</h2>');
  body = body.replace(/src="assets\/([^"/]+)"/g, (_, name) => `src="/${issue.assetDirectory}/${name}?v=${assetVersions.get(name)}"`);
  body = renderArticleFigures(body, issue.id);
  body = body.replace(/<table\b[\s\S]*?<\/table>/g, (table) => `<div class="table-scroll" tabindex="0" role="region" aria-label="가로로 이동할 수 있는 표">${table}</div>`);
  body = body.replace(/<pre([^>]*)>/g, '<pre$1 tabindex="0" aria-label="가로로 이동할 수 있는 코드">');
  body = body.replace(/<a href="(https?:[^"<>]+)"/g, '<a href="$1" target="_blank" rel="noopener noreferrer"');
  const headings = [...body.matchAll(/<h[2-6]\b[^>]*>([\s\S]*?)<\/h[2-6]>/g)];
  let formula = 0, headingIndex = -1;
  body = body.replace(/<span class="math (display|inline)">([\s\S]*?)<\/span>/g, (_, mode, tex, offset) => {
    formula++;
    while (headings[headingIndex + 1]?.index < offset) headingIndex++;
    const decoded = decodePandocText(tex).trim().replace(/^\\[([]/, '').replace(/\\[)\]]$/, '');
    try {
      const math = katex.renderToString(decoded, { displayMode: mode === 'display', throwOnError: true, output: 'htmlAndMathml', strict: 'warn' });
      return `<span class="math ${mode}">${math}</span>`;
    } catch (error) {
      const section = headings[headingIndex]?.[1].replace(/<[^>]*>/g, '').trim() || 'article start';
      const detail = String(error.message).replace(/\s+/g, ' ').slice(0, 240);
      throw new Error(`Math rendering failed for ${issue.id}, section "${section}", formula ${formula}: ${detail}`);
    }
  });
  assertInlineFormatting(body, issue.id);
  return { body, toc };
}

// Render candidates in memory and their Pandoc temporary folder only. Keep the
// normal public issue list and every dist file independent of this selection.
export async function preflightScheduled(project, allIssues, documents, { today = todayInSeoul(), issueId } = {}) {
  const candidates = issueId === undefined
    ? allIssues.filter(issue => issue.status === 'scheduled' && issue.date >= today)
    : allIssues.filter(issue => issue.id === issueId && ['scheduled', 'published'].includes(issue.status));
  if (issueId !== undefined && candidates.length !== 1) throw new Error(`No scheduled or published preflight issue: ${issueId}`);
  for (const issue of candidates) await renderArticle(project, issue, documents.get(issue.id));
  return candidates.map(issue => issue.id);
}
