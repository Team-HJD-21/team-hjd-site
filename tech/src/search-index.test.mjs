import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadContent } from '../scripts/content.mjs';
import { buildSearchIndex, createNoteSearch, readSearchState, searchParams } from './search-index.js';

const tag = (id, group, ko, en = ko, aliases = []) => ({ id, group, ko, en, aliases });
const tags = [
  tag('rendering', '분야', '렌더링', 'Rendering', ['그래픽스']),
  tag('optimization', '분야', '최적화'),
  tag('unity', '엔진·언어', 'Unity', 'Unity', ['유니티']),
  tag('unreal', '엔진·언어', 'Unreal'),
  tag('cpp', '엔진·언어', 'C++', 'C++', ['cplusplus']),
  tag('csharp', '엔진·언어', 'C#'),
  tag('shaders', '기법·원리', '셰이더'),
  tag('normals', '기법·원리', '법선'),
];
const issue = (id, title, tagIds, summary = '') => ({ id, title, tags: tagIds, summary, description: '' });
const issues = [
  issue('normals-unity', '가로로 늘린 모델', ['rendering', 'unity', 'shaders', 'normals'], '역전치 행렬'),
  issue('shader-unreal', '픽셀 연산', ['rendering', 'unreal', 'shaders']),
  issue('unity-optimization', '메모리', ['optimization', 'unity', 'csharp']),
  issue('cpp-lighting', '조명', ['rendering', 'cpp', 'normals']),
];
const documents = new Map([
  ['normals-unity', { body: '```hlsl\nfloat4 main(){}\n```\n~~~{.python}\npass\n~~~' }],
  ['shader-unreal', { body: '````text\n```hlsl\nnot actual shader\n```\n````\n```cpp\nint main() {}\n```' }],
]);

test('search indexes titles, summaries, aliases and fenced languages without indexing raw sample text', () => {
  const search = createNoteSearch(buildSearchIndex(issues, tags, documents));
  const find = query => search.find({ query, tags: [] });
  assert.deepEqual(find('모델'), ['normals-unity']);
  assert.deepEqual(find('역전치 행렬'), ['normals-unity']);
  assert.deepEqual(find('그래픽스 유니티 HLSL'), ['normals-unity']);
  assert.deepEqual(find('Python'), ['normals-unity']);
  assert.deepEqual(find('not actual shader'), []);
  assert.deepEqual(find('C#'), ['unity-optimization']);
  assert.deepEqual(find('C++'), ['shader-unreal', 'cpp-lighting']);
});

test('general facets use OR within their group while specific tags and different groups narrow the result', () => {
  const search = createNoteSearch(buildSearchIndex(issues, tags, documents));
  const find = (...selected) => search.find({ query: '', tags: selected });
  assert.deepEqual(find('rendering', 'unity'), ['normals-unity']);
  assert.deepEqual(find('rendering', 'unity', 'unreal'), ['normals-unity', 'shader-unreal']);
  assert.deepEqual(find('rendering', 'normals', 'shaders'), ['normals-unity']);
  assert.deepEqual(find('rendering', 'unity', 'code-hlsl', 'cpp'), ['normals-unity']);
  assert.equal(search.countFor(search.tagById.get('unreal'), { query: '모델', tags: ['rendering', 'unity'] }), 0);
  assert.equal(search.countFor(search.tagById.get('unreal'), { query: '', tags: ['rendering', 'unity'] }), 1);
});

test('existing q URLs and repeated tag IDs preserve C++ and restore valid selections only', () => {
  const { tagById } = createNoteSearch(buildSearchIndex(issues, tags, documents));
  const tagParams = new URLSearchParams('q=C%2B%2B&tag=rendering&tag=unity&tag=unknown&tag=unity');
  const state = readSearchState(tagParams, tagById);
  assert.deepEqual(state, { query: 'C++', tags: ['rendering', 'unity'] });
  assert.equal(searchParams(state).toString(), 'q=C%2B%2B&tag=rendering&tag=unity');
  assert.deepEqual(readSearchState(new URLSearchParams('q=%EC%85%B0%EC%9D%B4%EB%8D%94'), tagById), { query: '셰이더', tags: [] });
});

test('published archive supports the original shader article and omits scheduled notes from the public index', async () => {
  const project = fileURLToPath(new URL('../', import.meta.url));
  const { issues: publicIssues, tags: realTags, documents: realDocuments, allIssues } = await loadContent(project);
  const publicIndex = buildSearchIndex(publicIssues, realTags, realDocuments);
  const search = createNoteSearch(publicIndex);
  const target = 'note-2026-12-07-inverse-transpose-normals';
  const results = search.find({ query: '모델 HLSL', tags: ['rendering', 'unity', 'shaders'] });
  assert.ok(results.includes(target));
  for (const issue of allIssues.filter(issue => issue.status === 'scheduled')) {
    assert.ok(!publicIndex.issues.some(candidate => candidate.id === issue.id));
  }
});
