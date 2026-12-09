import { mkdir, mkdtemp, readFile, writeFile, readdir, cp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { SITE_URL, SITE_NAME, issuePath, escapeHtml, page as renderPage, indexContent, searchContent, conceptContent, articleContent, subscribeContent } from '../src/templates.mjs';
import { buildSearchIndex } from '../src/search-index.js';
import { buildConceptIndex } from './concept-index.mjs';
import { loadContent } from './content.mjs';
import { publicationVersion } from './publication-version.mjs';
import { buildBrand } from './brand.mjs';
import { loadCompanyBrand } from './company-brand.mjs';
import { subscriptionPages, notesTerms } from '../src/subscription-pages.mjs';
import { articleAssetVersions, renderArticle, scheduledCandidates } from './article-render.mjs';
import { inspectPublication } from './inspect-live.mjs';

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(project, 'dist');
const [option, ...extraArgs] = process.argv.slice(2);
const exactCandidate = option?.match(/^--preflight-issue=([a-z0-9-]{1,80})$/)?.[1];
if (extraArgs.length || (option && option !== '--check-scheduled' && !exactCandidate)) {
  throw new Error('Use no flag, --check-scheduled, or --preflight-issue=<issue-id>.');
}
const { tags, allIssues, issues, documents } = await loadContent(project);
// A small deterministic ZIP writer keeps the downloadable source and figures in sync.
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function zip(entries) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const raw = Buffer.from(entry.data);
    const compressed = deflateRawSync(raw);
    const crc = crc32(raw);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6);
    header.writeUInt16LE(8, 8);
    header.writeUInt16LE(33, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(raw.length, 22);
    header.writeUInt16LE(name.length, 26);
    local.push(header, name, compressed);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(20, 4);
    record.writeUInt16LE(20, 6);
    record.writeUInt16LE(0x0800, 8);
    record.writeUInt16LE(8, 10);
    record.writeUInt16LE(33, 14);
    record.writeUInt32LE(crc, 16);
    record.writeUInt32LE(compressed.length, 20);
    record.writeUInt32LE(raw.length, 24);
    record.writeUInt16LE(name.length, 28);
    record.writeUInt32LE(offset, 42);
    central.push(record, name);
    offset += header.length + name.length + compressed.length;
  }
  const centralBuffer = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, centralBuffer, end]);
}

async function buildSite(dist, issues) {
  const contentVersions=new Map(await Promise.all(issues.map(async issue=>[issue.id,await publicationVersion(project,issue,documents.get(issue.id))])));
  const covers = new Map(await Promise.all(issues.filter(issue => issue.coverImage).map(async issue => {
    const version = (await articleAssetVersions(project, issue, [issue.coverImage])).get(issue.coverImage);
    return [issue.id, `/${issue.assetDirectory}/${issue.coverImage}?v=${version}`];
  })));
  const company = await loadCompanyBrand(project);
  const frontendSources = ['app.js', 'styles.css', 'search-index.js', 'search-ui.js', 'search-rails.css', 'concept-graph.js', 'concept-graph.css'];
  const assetHash = createHash('sha256').update(company.stylesheet);
  for (const name of frontendSources) assetHash.update(await readFile(join(project, 'src', name)));
  const assetVersion = assetHash.digest('hex').slice(0, 12);
  const page = (options) => renderPage({ ...options, footer: company.footer, assetVersion });

  // Rebuild only the generated directory. Source, hosting metadata and credentials stay untouched.
  await mkdir(dist, { recursive: true });
  // Keep the output directory itself stable for an already running static preview.
  for (const name of await readdir(dist)) await rm(join(dist, name), { recursive: true, force: true });
  await mkdir(join(dist, 'assets'), { recursive: true });
  // Only shared brand/vendor assets and each public issue are copied; drafts stay private.
  for (const directory of ['brand', 'vendor', 'favicons']) await cp(join(project, 'assets', directory), join(dist, 'assets', directory), { recursive: true });
  for (const issue of issues) if (documents.get(issue.id).assets.length) await cp(join(project, issue.assetDirectory), join(dist, issue.assetDirectory), { recursive: true });
  await rm(join(dist, 'assets/vendor/katex/katex.min.cjs'), { force: true });
  await buildBrand(project, join(dist, 'assets/brand'));
  for (const name of frontendSources) await cp(join(project, 'src', name), join(dist, 'assets', name));
  await writeFile(join(dist, 'assets/teamhjd.css'), company.stylesheet);
  await writeFile(join(dist, 'assets/brand/teamhjd-wordmark.png'), company.wordmark);
  await cp(join(dist, 'assets/brand/favicon.svg'), join(dist, 'favicon.svg'));

  async function writePage(path, html) {
    const target = join(dist, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, html);
  }

  await writePage('index.html', page({ title: SITE_NAME, description: '매일 12시에 읽는 노트들. 하루 10분의 호기심으로 게임 개발의 원리를 알아갑니다.', active: 'index', content: indexContent(issues, tags, covers) }));
  await writePage('tags/index.html', page({ title: '글 탐색', description: '검색어와 분야·엔진·언어 태그를 조합해 게임 개발 노트를 찾아보세요.', path: '/tags/', active: 'tags', content: searchContent(issues, tags), data: buildSearchIndex(issues, tags, documents) }));
  const conceptIndex = buildConceptIndex(issues, tags);
  await writePage('concepts/index.html', page({ title: '개념 그래프', description: '개념 사이를 따라가며 겜붕이의 노트에서 다룬 게임 개발 글을 찾아보세요.', path: '/concepts/', active: 'concepts', content: conceptContent(conceptIndex), data: conceptIndex }));
  await writePage('subscribe/index.html', page({title:'구독하기',description:'겜붕이의 노트를 이메일로 받아보세요.',path:'/subscribe/',active:'subscribe',content:subscribeContent()}));
  for (const [name, detail] of Object.entries(subscriptionPages)) await writePage(`subscription/${name}/index.html`, page({title:detail.title,description:detail.title,path:`/subscription/${name}/`,content:detail.content}));
  await writePage('terms/index.html',page({title:notesTerms.title,description:'겜붕이의 노트의 글 읽기, 이메일 구독과 글 반응 이용안내입니다.',path:'/terms/',content:notesTerms.content}));

  for (const issue of issues) {
    const document = documents.get(issue.id);
    const { markdown, assets } = document;
    const assetVersions = await articleAssetVersions(project, issue, assets);
    const { body, toc } = await renderArticle(project, issue, document, { assetVersions });
    await writePage(`${issue.date}/${issue.slug}/index.html`, page({ title: issue.title, description: issue.description, path: issuePath(issue), active: 'article', math: true, content: articleContent(issue, tags, body, toc, issues) }).replace('</head>',`<meta name="note-content-version" content="${contentVersions.get(issue.id)}"></head>`));
    const downloads = join(dist, 'downloads');
    await mkdir(downloads, { recursive: true });
    // Standalone Markdown works outside the ZIP; ZIP retains portable relative paths.
    await writeFile(join(downloads, `${issue.id}.md`), markdown.replace(/\]\(assets\/([^)]+)\)/g,(_,name)=>`](${SITE_URL}/${issue.assetDirectory}/${name}?v=${assetVersions.get(name)})`));
    const entries = [{ name: `${issue.id}/${issue.id}.md`, data: markdown }];
    const assetDir = join(project, issue.assetDirectory);
    for (const name of assets) entries.push({ name: `${issue.id}/assets/${name}`, data: await readFile(join(assetDir, name)) });
    await writeFile(join(downloads, `${issue.id}.zip`), zip(entries));
  }

  await writePage('404.html', page({ title: '글을 찾을 수 없습니다', description: '요청한 페이지를 찾을 수 없습니다.', path: '/404.html', content: '<div class="archive-shell not-found"><header class="archive-heading"><h1>글을 찾을 수 없습니다</h1><p>주소를 확인하거나 글 목록에서 찾아보세요.</p></header><a href="/">글 목록으로 돌아가기 →</a></div>' }));
  await writeFile(join(dist, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}/sitemap.xml\n`);
  await writeFile(join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['/', '/tags/', '/concepts/', '/subscribe/', '/terms/', ...issues.map(issuePath)].map((path) => `<url><loc>${SITE_URL}${path}</loc></url>`).join('')}</urlset>`);
  await writeFile(join(dist, '_redirects'), issues.map(issue=>`/articles/${issue.slug}/ ${issuePath(issue)} 301`).join('\n')+'\n');
  const published = issues.filter((issue) => issue.status === 'published');
  await writeFile(join(dist, 'publication.json'), JSON.stringify({ version: 1, issues: published.map((issue) => ({ id: issue.id, date: issue.date, title: issue.title, summary: issue.summary, url: `${SITE_URL}${issuePath(issue)}`,contentVersion:contentVersions.get(issue.id) })) }, null, 2));
  await writeFile(join(dist, 'feed.xml'), `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${SITE_NAME}</title><link>${SITE_URL}/</link><description>게임 클라이언트 개발자를 위한 기술 노트</description><language>ko</language>${published.map((issue) => `<item><title>${escapeHtml(issue.title)}</title><link>${SITE_URL}${issuePath(issue)}</link><guid>${SITE_URL}${issuePath(issue)}</guid><pubDate>${new Date(issue.publishedAt || issue.publishAt || `${issue.date}T12:00:00+09:00`).toUTCString()}</pubDate><description>${escapeHtml(issue.description)}</description></item>`).join('')}</channel></rss>`);
  await writeFile(join(dist, '_headers'), '/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  Cache-Control: no-cache\n  Content-Security-Policy: frame-ancestors \'self\'; object-src \'none\'; base-uri \'self\'\n/subscription/*\n  Referrer-Policy: no-referrer\n  X-Robots-Tag: noindex\n  Cache-Control: no-store\n');
}

// Use the same site builder as production, with an in-memory status change and
// a disposable directory. Scheduled files never enter the public build.
if (option) {
  const candidates = scheduledCandidates(allIssues, { issueId: exactCandidate });
  if (candidates.length) {
    const scheduled = candidates.filter(issue => issue.status === 'scheduled')
      .map(issue => ({ ...issue, status: 'published', publishedAt: issue.publishAt }));
    const previewIssues = [...issues, ...scheduled]
      .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
    const preview = await mkdtemp(join(tmpdir(), 'gambungi-publication-'));
    try {
      await buildSite(preview, previewIssues);
      const fetchPreview = async (url) => {
        const path = url.pathname.slice(1);
        const file = join(preview, path.endsWith('/') ? join(path, 'index.html') : path);
        return new Response(await readFile(file));
      };
      for (const issue of candidates) {
        const { issueId, date, article, markdown, zip, imagesVerified, rss } = await inspectPublication(
          project, preview, issue, documents.get(issue.id), fetchPreview
        );
        console.log(JSON.stringify({ check: 'publication_preview', issueId, date, article, markdown, zip, imagesVerified, rss }));
      }
    } finally {
      await rm(preview, { recursive: true, force: true });
    }
  }
  console.log(`Preflight rendered ${candidates.length} candidate(s) without adding them to public output${candidates.length ? `: ${candidates.map(issue => issue.id).join(', ')}` : '.'}`);
}

await buildSite(dist, issues);
console.log(`Built ${issues.length} article(s), tag search, concept graph and synchronized downloads in dist/.`);
