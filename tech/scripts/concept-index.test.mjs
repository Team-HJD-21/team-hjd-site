import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { indexContent, page } from '../src/templates.mjs';
import { buildConceptIndex } from './concept-index.mjs';

const data = file => JSON.parse(readFileSync(new URL(`../content/${file}.json`, import.meta.url), 'utf8'));
const getNodes = ({ nodes }) => new Map(nodes.map(node => [node.id, node]));
const tag = (id, ko, group = '기법·원리') => ({ id, ko, group });
const issue = (id, date, tags, status = 'published') => ({ id, date, tags, status, slug: id, title: id, description: '기술 글', source: 'private source example' });

test('all published archive issues are searchable, in order, with truthful linked concepts', () => {
  const issues = data('issues');
  const index = buildConceptIndex(issues, data('tags'));
  const nodes = getNodes(index);
  const ids = issues.filter(issue => issue.status === 'published').sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id, 'en')).map(issue => issue.id);
  assert.equal(index.rootId, 'all');
  assert.equal(index.nodes[0].parent, null);
  assert.equal(index.nodes.length, nodes.size);
  assert.deepEqual(index.nodes[0].issueIds, ids);
  assert.deepEqual(index.issues.map(issue => issue.id), ids);
  assert.deepEqual(Object.keys(index.issues[0]), ['id', 'date', 'slug', 'title', 'description']);

  const seen = new Set();
  for (const node of index.nodes) {
    assert.deepEqual(node.issueIds, ids.filter(id => node.issueIds.includes(id)));
    assert.ok(node.issueIds.length);
    if (node.parent) {
      assert.ok(seen.has(node.parent), `missing or unordered parent for ${node.id}`);
      for (const id of node.issueIds) assert.ok(nodes.get(node.parent).issueIds.includes(id));
    }
    seen.add(node.id);
  }
  for (const id of ids) assert.ok(index.nodes.some(node => node.parent && node.issueIds.includes(id)), `no concept placement for ${id}`);
  assert.equal(nodes.get('concept:gpu-readback').parent, 'family:gpu');
  assert.deepEqual(index.nodes.filter(node => node.parent === 'all').slice(0, 3).map(node => [node.id, node.label]), [
    ['family:gpu', 'GPU'], ['family:texture', '텍스처'], ['family:movement', '움직임'],
  ]);
  assert.ok(nodes.get('field:rendering').issueIds.includes('note-2026-11-10-gpu-readback-synchronization'));
  assert.ok(nodes.get('field:optimization').issueIds.includes('note-2026-11-10-gpu-readback-synchronization'));
  assert.ok(nodes.get('family:texture').issueIds.includes('note-2026-12-05-astc-texture-block-memory'));
  assert.equal(nodes.get('concept:navmesh').parent, 'family:navigation');
  assert.equal(nodes.get('family:navigation').parent, 'family:movement');
  assert.equal(nodes.get('family:state-sync').parent, 'family:movement');
  assert.equal(nodes.get('concept:physics-interpolation').parent, 'family:movement');
  assert.ok(nodes.get('field:physics').issueIds.includes('note-2026-11-06-fixed-step-interpolation'));
  assert.ok(nodes.get('field:game-networking').issueIds.includes('note-2026-11-17-snapshot-interpolation'));
  // A production family grows as new articles are published. Its ordered
  // membership must equal the published issues tagged with its child concepts.
  const navigationTags = new Set(index.nodes
    .filter(node => node.parent === 'family:navigation' && node.id.startsWith('concept:'))
    .map(node => node.id.slice('concept:'.length)));
  for (const id of ['a-star-search', 'arrival-steering', 'navmesh', 'funnel-algorithm']) {
    assert.ok(navigationTags.has(id), `missing curated navigation concept: ${id}`);
  }
  const expectedNavigation = issues.filter(issue => issue.status === 'published'
    && issue.tags.some(id => navigationTags.has(id)))
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id, 'en'))
    .map(issue => issue.id);
  assert.deepEqual(nodes.get('family:navigation').issueIds, expectedNavigation);
  assert.ok(nodes.get('family:movement').issueIds.includes('frame-2026-11-02'));
  const unpublished = issues.find(issue => issue.id === 'note-2026-11-29-two-bone-ik-reach' && issue.status !== 'published');
  if (unpublished) assert.ok(index.nodes.every(node => !node.issueIds.includes(unpublished.id)));
});

test('navigation membership grows with published matching concepts, not scheduled or unrelated issues', () => {
  const tags = [
    tag('game-ai', '게임 AI', '분야'), tag('optimization', '최적화', '분야'),
    tag('a-star-search', 'A*'), tag('arrival-steering', '도착 조향'),
    tag('navmesh', 'NavMesh'), tag('funnel-algorithm', '퍼널 알고리즘'),
    tag('flow-field-pathfinding', '흐름장'), tag('waypoint-navigation', '웨이포인트'),
    tag('memory-management', '메모리 관리'),
  ];
  const issues = [
    issue('astar', '2026-11-07', ['game-ai', 'a-star-search']),
    issue('arrival', '2026-11-19', ['game-ai', 'arrival-steering']),
    issue('navmesh', '2026-11-26', ['game-ai', 'navmesh', 'funnel-algorithm']),
    issue('flow', '2026-12-26', ['game-ai', 'optimization', 'flow-field-pathfinding'], 'scheduled'),
    issue('waypoint', '2026-12-28', ['game-ai', 'waypoint-navigation'], 'scheduled'),
    issue('unrelated', '2026-12-27', ['optimization', 'memory-management']),
  ];
  const navigation = () => getNodes(buildConceptIndex(issues, tags));
  assert.deepEqual(navigation().get('family:navigation').issueIds, ['navmesh', 'arrival', 'astar']);
  assert.ok(!navigation().has('concept:flow-field-pathfinding'));
  issues[3].status = 'published';
  assert.equal(navigation().get('concept:flow-field-pathfinding').parent, 'family:navigation');
  assert.deepEqual(navigation().get('family:navigation').issueIds, ['flow', 'navmesh', 'arrival', 'astar']);
  issues[4].status = 'published';
  assert.equal(navigation().get('concept:waypoint-navigation').parent, 'family:navigation');
  assert.deepEqual(navigation().get('family:navigation').issueIds, ['waypoint', 'flow', 'navmesh', 'arrival', 'astar']);
});

test('three distinct published siblings create a family even when a future authored term joins it', () => {
  const tags = [tag('rendering', '렌더링', '분야'), tag('culling', '컬링'), tag('bounding-volumes', '경계 볼륨'), tag('portal-culling', '포털 컬링')];
  const issues = [
    issue('repeat-1', '2026-11-29', ['rendering', 'culling']),
    issue('repeat-2', '2026-11-30', ['rendering', 'culling']),
    issue('repeated-concept', '2026-12-01', ['rendering', 'culling', 'bounding-volumes', 'culling']),
    issue('future-concept', '2026-12-02', ['rendering', 'portal-culling'], 'scheduled'),
  ];
  const earlyNodes = getNodes(buildConceptIndex(issues, tags));
  assert.equal(earlyNodes.get('concept:culling').parent, 'field:rendering');
  assert.ok(!earlyNodes.has('family:visibility'));
  assert.ok(!earlyNodes.has('concept:portal-culling'));

  issues.at(-1).status = 'published';
  const later = buildConceptIndex(issues, tags);
  const laterNodes = getNodes(later);
  assert.deepEqual(later.nodes.filter(node => node.parent === 'family:visibility').map(node => node.id).sort(), [
    'concept:bounding-volumes', 'concept:culling', 'concept:portal-culling'
  ]);
  assert.deepEqual(laterNodes.get('family:visibility').issueIds, ['future-concept', 'repeated-concept', 'repeat-2', 'repeat-1']);
  assert.deepEqual(laterNodes.get('field:rendering').issueIds, laterNodes.get('family:visibility').issueIds);
  assert.deepEqual(buildConceptIndex([...issues].reverse(), [...tags].reverse()), later);
});

test('unseen concepts use field evidence and do not get forced into an ambiguous or unrelated family', () => {
  const tags = [
    tag('rendering', '렌더링', '분야'), tag('physics', '물리', '분야'), tag('tools', '개발 도구', '분야'),
    tag('all', '이름 충돌 확인'), tag('new-technique', '새 기법'), tag('gpu-occlusion-query', 'GPU 가림 검사'),
    tag('texture-constraint', '텍스처 기반 제약'), tag('cpp', 'C++', '엔진·언어'), tag('explainer', '기술 해설', '자료유형'),
  ];
  const issues = [
    issue('modern-tool', '2026-12-19', ['tools', 'new-technique', 'all']),
    issue('second-tool', '2026-12-18', ['tools', 'new-technique']),
    issue('another-use', '2026-12-17', ['physics', 'new-technique', 'texture-constraint']),
    issue('ambiguous', '2026-12-16', ['rendering', 'gpu-occlusion-query']),
    issue('engine-tag-only', '2026-12-15', ['cpp']),
    issue('no-topic', '2026-12-14', ['explainer']),
    issue('hidden-sample', '2026-12-13', ['cpp'], 'sample'),
    issue('secret-draft', '2026-12-12', ['rendering'], 'draft'),
  ];
  const nodes = getNodes(buildConceptIndex(issues, tags));
  assert.equal(nodes.get('concept:all').parent, 'field:tools');
  assert.equal(nodes.get('concept:new-technique').parent, 'field:tools');
  assert.equal(nodes.get('concept:gpu-occlusion-query').parent, 'field:rendering');
  assert.equal(nodes.get('concept:texture-constraint').parent, 'field:physics');
  assert.deepEqual(nodes.get('concept:cpp').issueIds, ['engine-tag-only']);
  assert.deepEqual(nodes.get('meta:other-topics').issueIds, ['no-topic']);
  assert.deepEqual(nodes.get('all').issueIds, issues.slice(0, 6).map(issue => issue.id));
});

test('home uses the published graph and exposes the same articles in order without JS', () => {
  const tags = [tag('rendering', '렌더링', '분야')];
  const releases = [
    issue('older', '2026-12-01', ['rendering']),
    issue('queued', '2026-12-03', ['rendering'], 'scheduled'),
    issue('newer', '2026-12-02', ['rendering']),
  ];
  const index = buildConceptIndex(releases, tags);
  const html = page({ active: 'index', title: '홈', data: index, content: indexContent(index, releases, tags) });
  assert.match(html, /id="concept-index"/);
  assert.match(html, /concept-graph[.]js/);
  assert.match(html, /전체 2편 보기/);
  assert.equal(html.match(/id="concept-graph"/g)?.length, 1);
  assert.match(html, /aria-controls="concept-graph"/);
  for (const active of ['index', 'tags', 'article', 'subscribe']) {
    const shell = page({ active, title: '메뉴', content: '' });
    const nav = shell.match(/<nav class="site-nav"[^>]*>([^]*?)<[/]nav>/)[1];
    assert.deepEqual([...nav.matchAll(/href="([^"]+)"/g)].map(match => match[1]), ['/', '/tags/', '/subscribe/']);
  }
  assert.deepEqual([...html.matchAll(/data-note-id="([^"]+)"/g)].map(match => match[1]), ['newer', 'older']);
  assert.match(html, /href="[/]2026-12-02[/]newer[/]"/);
  assert.doesNotMatch(html, /queued|private source example/);
});
