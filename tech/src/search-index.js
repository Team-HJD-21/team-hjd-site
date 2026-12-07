const languages = {
  c: ['C'],
  cpp: ['C++', 'c++', 'cplusplus'],
  csharp: ['C#', 'cs', 'c#'],
  cmake: ['CMake'],
  gdscript: ['GDScript'],
  gdshader: ['Godot Shader'],
  glsl: ['GLSL'],
  hlsl: ['HLSL'],
  javascript: ['JavaScript', 'js'],
  python: ['Python', 'py', 'python3'],
  rust: ['Rust', 'rs'],
  shaderlab: ['ShaderLab', 'shader'],
  shell: ['Shell', 'bash', 'sh'],
  typescript: ['TypeScript', 'ts'],
  wgsl: ['WGSL'],
};
const languageByName = new Map(Object.entries(languages).flatMap(([id, names]) =>
  [id, ...names].map(name => [name.toLowerCase(), id])));
const plainText = new Set(['text', 'txt', 'plain', 'plaintext', 'console', 'output', 'none']);
const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[\s_-]+/g, '');
const tagWords = tag => [tag.id, tag.ko, tag.en, ...(tag.aliases || [])];

function fencedLanguages(body = '') {
  const found = new Set();
  let fence;
  for (const line of body.split('\n')) {
    const match = line.match(/^ {0,3}(`{3,}|~{3,})([^\r\n]*)/);
    if (!match) continue;
    const [, marker, rest] = match;
    if (fence) {
      if (marker[0] === fence[0] && marker.length >= fence.length && !rest.trim()) fence = undefined;
      continue;
    }
    fence = marker;
    const name = rest.trim().match(/^(?:\{\.)?([a-z0-9][a-z0-9+#_-]*)/i)?.[1].toLowerCase();
    if (name && !plainText.has(name)) found.add(languageByName.get(name) || name);
  }
  return [...found];
}

export function buildSearchIndex(issues, tags, documents) {
  const byId = new Map(tags.map(tag => [tag.id, {
    ...tag,
    group: tag.group === '분야' ? 'topic'
      : tag.group === '엔진·언어' ? (languageByName.has(tag.id) ? 'language' : 'platform')
      : tag.group === '자료유형' ? 'format' : 'detail',
  }]));
  const used = new Set();
  const searchableIssues = issues.map(issue => {
    const code = fencedLanguages(documents.get(issue.id)?.body);
    const facets = [...new Set([...issue.tags, ...code.map(id => {
      const existing = byId.get(id);
      if (existing?.group === 'language') return id;
      const key = `code-${id}`;
      const [label, ...aliases] = languages[id] ?? [id];
      byId.set(key, { id: key, group: 'language', ko: label, en: label, aliases: [id, ...aliases] });
      return key;
    })])];
    facets.forEach(id => used.add(id));
    return {
      id: issue.id,
      facets,
      keywords: [issue.title, issue.description, issue.summary, ...facets.flatMap(id => tagWords(byId.get(id)))],
    };
  });
  return { tags: [...byId.values()].filter(tag => used.has(tag.id)), issues: searchableIssues };
}

export function readSearchState(params, tagById) {
  return {
    query: (params.get('q') ?? '').trim().slice(0, 120),
    tags: [...new Set(params.getAll('tag').filter(id => tagById.has(id)))],
  };
}

export function searchParams({ query, tags }) {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  tags.forEach(id => params.append('tag', id));
  return params;
}

export function createNoteSearch(index) {
  const tagById = new Map(index.tags.map(tag => [tag.id, tag]));
  const notes = index.issues.map(issue => ({
    id: issue.id,
    facets: new Set(issue.facets),
    keywords: issue.keywords.map(keyword => ({
      full: normalize(keyword),
      words: new Set(keyword.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}+#]+/gu) ?? []),
    })),
  }));

  function find({ query, tags }) {
    const selected = tags.filter(id => tagById.has(id));
    const phrase = normalize(query);
    const terms = query.split(/\s+/u).map(normalize).filter(Boolean);
    const includes = (keywords, term) => keywords.some(({ full, words }) =>
      /^[a-z]$/u.test(term) ? words.has(term) : full.includes(term));

    return notes.filter(({ facets, keywords }) => {
      if (phrase && !includes(keywords, phrase) && !terms.every(term => includes(keywords, term))) return false;
      return selected.every(id => facets.has(id));
    }).map(({ id }) => id);
  }

  return { tagById, find };
}
