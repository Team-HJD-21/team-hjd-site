export const SITE_URL = 'https://tech.teamhjd.com';
export const SITE_NAME = '겜붕이의 노트';
export const issuePath = issue => `/${issue.date}/${issue.slug}/`;

export function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
}

export function safeJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

export function formatDate(value) {
  return value.replaceAll('-', '.');
}

export function tagLinks(ids, tags, { limit = ids.length } = {}) {
  return ids.slice(0, limit).map((id) => {
    const tag = tags.find((candidate) => candidate.id === id);
    if (!tag) return '';
    return `<a class="tag" href="/tags/?tag=${encodeURIComponent(tag.id)}" data-search-tag="${escapeHtml(tag.id)}" title="${escapeHtml(tag.en)}">${escapeHtml(tag.ko)}</a>`;
  }).join('');
}

export function issueCard(issue, tags) {
  return `<article class="issue-card">
    <div class="meta"><time datetime="${escapeHtml(issue.date)}">${formatDate(issue.date)}</time>${issue.status === 'sample' ? '<span class="sample-label">샘플</span>' : ''}</div>
    <h2><a href="${issuePath(issue)}">${escapeHtml(issue.title)}</a></h2>
    <p>${escapeHtml(issue.description)}</p>
    <div class="tags" aria-label="글의 태그">${tagLinks(issue.tags.filter(id => id !== 'technical-explainer'), tags, { limit: 3 })}</div>
  </article>`;
}

export function page({ title, description, path = '/', active, content, math = false, data = null, footer = '', assetVersion = '1' }) {
  const canonical = `${SITE_URL}${path}`;
  const pageTitle = title === SITE_NAME ? SITE_NAME : `${title} · ${SITE_NAME}`;
  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(pageTitle)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <meta name="color-scheme" content="light dark">
  <meta name="theme-color" content="#fbfaf6" media="(prefers-color-scheme: light)">
  <meta name="theme-color" content="#0d161c" media="(prefers-color-scheme: dark)">
  <link rel="canonical" href="${escapeHtml(canonical)}">
  <meta property="og:type" content="${active === 'article' ? 'article' : 'website'}">
  <meta property="og:locale" content="ko_KR">
  <meta property="og:site_name" content="${SITE_NAME}">
  <meta property="og:title" content="${escapeHtml(pageTitle)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${escapeHtml(canonical)}">
  <meta property="og:image" content="${SITE_URL}/assets/brand/gambungi-share-v1.png">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="겜붕이의 노트 by TeamHJD · 매일 12시에 읽는 노트들">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(pageTitle)}">
  <meta name="twitter:description" content="${escapeHtml(description)}">
  <meta name="twitter:image" content="${SITE_URL}/assets/brand/gambungi-share-v1.png">
  <meta name="twitter:image:alt" content="겜붕이의 노트 by TeamHJD · 매일 12시에 읽는 노트들">
  <link rel="icon" href="/assets/favicons/v1/notes/favicon.ico" sizes="16x16 32x32 48x48">
  <link rel="icon" type="image/png" sizes="32x32" href="/assets/favicons/v1/notes/favicon-32.png">
  <link rel="icon" type="image/svg+xml" sizes="any" href="/assets/favicons/v1/notes/favicon.svg">
  <link rel="apple-touch-icon" sizes="180x180" href="/assets/favicons/v1/notes/apple-touch-icon.png">
  <link rel="alternate" type="application/rss+xml" title="겜붕이의 노트" href="/feed.xml">
  <script>document.documentElement.dataset.theme='dark';try{const t=localStorage.getItem('frame-theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}</script>
  <link rel="stylesheet" href="/assets/teamhjd.css?v=${assetVersion}">
  <link rel="stylesheet" href="/assets/styles.css?v=${assetVersion}">
  ${active === 'tags' ? `<link rel="stylesheet" href="/assets/search-rails.css?v=${assetVersion}">` : ''}
  ${active === 'concepts' ? `<link rel="stylesheet" href="/assets/concept-graph.css?v=${assetVersion}">` : ''}
  ${math ? '<link rel="stylesheet" href="/assets/vendor/katex/katex.min.css">' : ''}
  <script src="/assets/app.js?v=${assetVersion}" defer></script>
  ${active === 'tags' ? `<script type="module" src="/assets/search-ui.js?v=${assetVersion}"></script>` : ''}
  ${active === 'concepts' ? `<script type="module" src="/assets/concept-graph.js?v=${assetVersion}"></script>` : ''}
</head>
<body id="page-top">
  <a class="skip-link" href="#main-content">본문으로 건너뛰기</a>
  <header class="site-header">
    <a class="brand" href="/" aria-label="겜붕이의 노트 by TeamHJD, 글 목록"><img class="brand-wordmark" src="/assets/brand/gambungi-wordmark.svg" width="720" height="180" alt="겜붕이의 노트 by TeamHJD"></a>
    <nav class="site-nav" aria-label="주 메뉴">
      <a href="/"${active === 'index' ? ' aria-current="page"' : ''}>글 목록</a>
      <a href="/tags/"${active === 'tags' ? ' aria-current="page"' : ''}>글 탐색</a>
      <a href="/concepts/"${active === 'concepts' ? ' aria-current="page"' : ''}>개념 그래프</a>
      <a class="nav-subscribe" href="/subscribe/"${active === 'subscribe' ? ' aria-current="page"' : ''}>구독하기</a>
      <button class="theme-toggle" type="button" aria-label="화면 색상 바꾸기" title="화면 색상 바꾸기" data-theme-toggle>
        <svg class="theme-icon" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 0 0 16z" fill="currentColor" stroke="none"/></svg>
      </button>
    </nav>
  </header>
  <main id="main-content">${content}</main>
  ${footer}
  <dialog class="image-dialog" aria-label="그림 확대 보기" data-image-dialog>
    <div class="image-dialog-toolbar"><a href="#" target="_blank" rel="noopener noreferrer" data-image-original>원본 열기 ↗</a><form method="dialog"><button type="submit" autofocus aria-label="확대한 그림 닫기">닫기 ×</button></form></div>
    <div class="image-dialog-viewport"><img alt="" data-image-full></div>
    <p class="image-dialog-caption" data-image-caption></p>
  </dialog>
  ${data ? `<script type="application/json" id="${active === 'concepts' ? 'concept-index' : 'content-index'}">${safeJson(data)}</script>` : ''}
</body>
</html>
`;
}

export function indexContent(issues, tags, covers = new Map()) {
  const [latest, ...older] = issues;
  const topics = ['rendering', 'optimization', 'game-ai', 'networking', 'physics', 'engine-internals']
    .filter(id => issues.some(issue => issue.tags.includes(id)));
  const cover = latest && covers.get(latest.id);
  return `<div class="archive-shell notes-home">
    <header class="archive-heading home-intro"><h1>매일 하나씩 알아가는<br><em>호기심 가득한 게임 개발.</em></h1><p>하루 10분의 호기심이 쌓여, 게임 개발을 바라보는 깊이가 달라집니다.</p></header>
    ${latest ? `<section class="featured-note${cover ? ' has-cover' : ''}" aria-labelledby="latest-note-title">
      <div class="featured-note-copy"><div class="meta"><span class="latest-label">최신 노트</span><time datetime="${escapeHtml(latest.date)}">${formatDate(latest.date)}</time></div>
        <h2 id="latest-note-title"><a href="${issuePath(latest)}">${escapeHtml(latest.title)}</a></h2>
        <p>${escapeHtml(latest.description)}</p><a class="notes-primary-link" href="${issuePath(latest)}">최신 노트 읽기 <span aria-hidden="true">→</span></a>
      </div>
      ${cover ? `<img class="featured-note-image" src="${escapeHtml(cover)}" alt="" fetchpriority="high" decoding="async">` : ''}
    </section>` : ''}
    ${topics.length ? `<section class="home-topics" aria-labelledby="home-topics-title"><div class="home-section-heading"><h2 id="home-topics-title">주제로 둘러보기</h2><a href="/tags/">전체 글 탐색 →</a></div><div class="tags">${tagLinks(topics, tags)}</div></section>` : ''}
    <section class="home-newsletter" aria-labelledby="home-newsletter-title"><div><h2 id="home-newsletter-title">새 노트를 이메일로 받아보세요</h2><p>매일 낮 12시를 목표로 새로운 글을 보내드립니다.</p></div><a href="/subscribe/">구독하기 →</a></section>
    ${older.length ? `<section class="home-archive" aria-labelledby="home-archive-title"><div class="home-section-heading"><h2 id="home-archive-title">최근 노트</h2><a href="/tags/">전체 ${issues.length}편 보기 →</a></div><div class="issue-list">${older.slice(0, 6).map(issue => issueCard(issue, tags)).join('')}</div>${older.length > 6 ? `<details class="older-notes"><summary>이전 노트 ${older.length - 6}편 더 보기</summary><div class="issue-list">${older.slice(6).map(issue => issueCard(issue, tags)).join('')}</div></details>` : ''}</section>` : ''}
  </div>`;
}

export function subscribeContent() {
  return `<div class="archive-shell subscribe-shell">
    <header class="archive-heading"><h1>구독하기</h1><p>매일 낮 12시를 목표로, 새로운 게임 개발 이야기를 보내드립니다.</p></header>
    <ol class="subscribe-steps" aria-label="구독 신청 순서"><li>신청하기</li><li>메일에서 확인</li><li>구독 완료</li></ol>
    <section class="subscription-panel" aria-label="이메일 구독 신청">
      <form class="subscribe-form" action="/api/subscribe" method="post" data-subscribe-form>
        <input type="hidden" name="consentVersion" value="2026-11-03">
        <label for="subscriber-email">이메일 주소</label>
        <div class="subscribe-input-row"><input id="subscriber-email" name="email" type="email" maxlength="254" autocomplete="email" placeholder="you@example.com" required><button type="submit">구독하기</button></div>
        <div class="subscribe-consents">
          <label><input type="checkbox" name="privacyConsent" required><span><a href="/subscription/privacy/" target="_blank" rel="noopener noreferrer">개인정보 수집·이용</a>에 동의합니다. <small>필수</small></span></label>
          <label><input type="checkbox" name="emailConsent" required><span>겜붕이의 노트 이메일 수신에 동의합니다. <small>필수</small></span></label>
          <label><input type="checkbox" name="overseasConsent" required><span><a href="/subscription/privacy/#overseas" target="_blank" rel="noopener noreferrer">개인정보 국외 이전</a>에 동의합니다. <small>필수</small></span></label>
        </div>
        <div class="subscribe-trap" aria-hidden="true"><label>Website<input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
        <p class="subscribe-note">확인 메일의 버튼을 누르면 구독이 시작됩니다. 메일이 보이지 않으면 스팸함도 확인해 주세요.</p>
        <p class="subscribe-status" role="status" aria-live="polite" data-subscribe-status></p>
        <p data-subscribe-manage hidden><a href="/subscription/manage/">구독 관리·해지하기</a></p>
      </form>
      <p class="subscription-help">구독 중이신가요? <a href="/subscription/manage/">구독 관리·해지하기</a></p>
    </section>
  </div>`;
}

export function searchContent(issues, tags) {
  return `<div class="archive-shell search-shell" data-search-page>
    <header class="archive-heading"><h1>글 탐색</h1></header>
    <form class="search-form" action="/tags/" method="get" role="search" hidden>
      <label for="tag-query">검색어</label>
      <div class="search-row"><input id="tag-query" type="search" name="q" maxlength="120" autocomplete="off" placeholder="제목, 키워드, 코드 언어"><button class="search-submit" type="submit">검색</button></div>
    </form>
    <div class="search-rails" role="region" aria-label="태그 필터" data-search-facets hidden></div>
    <div class="search-active" data-search-active hidden>
      <ul class="search-chips" aria-label="선택한 필터" data-search-chips></ul>
      <button class="search-text-button" type="button" data-search-reset>필터 초기화</button>
    </div>
    <div class="search-layout">
      <section class="search-list" aria-label="검색 결과">
        <p id="search-count" class="archive-count" role="status" tabindex="-1">글 ${issues.length}편</p>
        <div class="search-results" data-search-results>${issues.map((issue) => `<div data-search-item="${escapeHtml(issue.id)}">${issueCard(issue, tags)}</div>`).join('')}</div>
        <div class="empty-results" data-search-empty hidden>
          <h2>이 조건에 맞는 글이 없습니다</h2>
          <div class="search-recovery" data-search-recovery></div>
          <button class="search-text-button" type="button" data-search-show-all>모든 글 보기</button>
        </div>
        <button class="search-more" type="button" data-search-more hidden>글 더 보기</button>
      </section>
    </div>
  </div>`;
}

export function conceptContent({ issues }) {
  return `<div class="archive-shell concept-shell" data-concept-page>
    <header class="archive-heading"><h1>개념 그래프</h1></header>
    <div class="concept-viewport" role="group" aria-label="개념 그래프" hidden>
      <div class="concept-plane"><svg class="concept-lines" aria-hidden="true"></svg><div class="concept-nodes"></div></div>
      <div class="concept-controls" role="group" aria-label="그래프 크기">
        <button type="button" data-zoom="out" aria-label="축소">−</button>
        <button type="button" data-zoom="in" aria-label="확대">+</button>
        <button type="button" data-zoom="fit">맞춤</button>
      </div>
    </div>
    <section class="concept-list" aria-labelledby="concept-list-title">
      <nav class="concept-path" aria-label="현재 개념 경로"></nav>
      <div class="concept-list-heading"><h2 id="concept-list-title" data-concept-heading>관련 노트</h2><p data-concept-count role="status">${issues.length}편</p></div>
      <div data-concept-reading>${issues.map(issue => `<article><time datetime="${escapeHtml(issue.date)}">${formatDate(issue.date)}</time><h3><a href="${issuePath(issue)}">${escapeHtml(issue.title)}</a></h3><p>${escapeHtml(issue.description)}</p></article>`).join('')}</div>
      <button class="concept-more" type="button" data-concept-more hidden>글 더 보기</button>
    </section>
  </div>`;
}

export function articleContent(issue, tags, body, toc, issues = []) {
  const relatedTags = new Set(issue.tags.filter(id => id !== 'technical-explainer'));
  const related = issues.filter(candidate => candidate.id !== issue.id && candidate.status === 'published')
    .map(candidate => ({ candidate, matches: candidate.tags.filter(id => relatedTags.has(id)).length }))
    .filter(item => item.matches > 0)
    .sort((a, b) => b.matches - a.matches || b.candidate.date.localeCompare(a.candidate.date))
    .slice(0, 3);
  return `<article class="reading-shell" aria-labelledby="issue-title">
    <header class="article-header">
      <div class="meta"><time datetime="${escapeHtml(issue.date)}">${formatDate(issue.date)}</time><span>${escapeHtml(issue.format || '기술 해설')}${issue.status === 'sample' ? ' · 샘플' : ''}</span></div>
      <h1 id="issue-title">${escapeHtml(issue.title)}</h1>
      <p class="article-deck">${escapeHtml(issue.summary)}</p>
      <div class="tags" aria-label="관련 태그">${tagLinks(issue.tags.filter((id) => id !== 'technical-explainer'), tags)}</div>
    </header>
    <details class="article-toc"><summary>이 글의 목차</summary><ol>${toc.map((item) => `<li><a href="#${escapeHtml(item.id)}">${item.title}</a></li>`).join('')}</ol></details>
    <div class="prose">${body}</div>
    <section class="downloads" aria-labelledby="downloads-title"><h2 id="downloads-title">파일로 읽기</h2><div class="download-links"><a href="/downloads/${escapeHtml(issue.id)}.md" download>Markdown ↓</a><a href="/downloads/${escapeHtml(issue.id)}.zip" download>본문과 그림 ZIP ↓</a></div></section>
    <section class="article-feedback" data-feedback-issue="${escapeHtml(issue.id)}" aria-labelledby="feedback-title">
      <h2 id="feedback-title">오늘의 노트는 어땠나요?</h2>
      <div class="feedback-options" role="group" aria-label="글 반응 한 가지 선택"><button type="button" data-feedback-choice="useful" aria-pressed="false" disabled>유용해요</button><button type="button" data-feedback-choice="curious" aria-pressed="false" disabled>더 궁금해요</button><button type="button" data-feedback-choice="hard" aria-pressed="false" disabled>어려워요</button><button type="button" data-feedback-choice="easy" aria-pressed="false" disabled>좀 쉬워요</button></div>
      <p class="feedback-status" role="status" aria-live="polite" data-feedback-status></p><button type="button" class="feedback-undo" data-feedback-undo hidden>반응 취소</button>
      <noscript><p>반응을 남기려면 JavaScript를 켜 주세요.</p></noscript>
    </section>
    ${related.length ? `<section class="related-notes" aria-labelledby="related-notes-title"><h2 id="related-notes-title">함께 읽기</h2><ul>${related.map(({ candidate }) => `<li><time datetime="${escapeHtml(candidate.date)}">${formatDate(candidate.date)}</time><a href="${issuePath(candidate)}">${escapeHtml(candidate.title)}</a></li>`).join('')}</ul></section>` : ''}
    <nav class="article-bottom-nav" aria-label="다음 읽기"><a href="/">← 글 목록</a><a href="/tags/">주제·엔진으로 글 찾기 →</a></nav>
  </article>`;
}
