const FIELD = '분야';
const TECHNIQUE = '기법·원리';
const ENGINE = '엔진·언어';
const ROOT = 'all';
const FAMILY_THRESHOLD = 3;
// Keep the three starting points from the concept map at the top level.
const focalHubs = new Map([['gpu', 'GPU'], ['texture', '텍스처'], ['movement', '움직임']]);
const focalOrder = new Map([...focalHubs.keys()].map((id, order) => [`family:${id}`, order]));

// Curated names and relationships come from the actual topics in the archive.
// Matchers can place new tag IDs in an existing family using recognizable terms
// within the corresponding field. An ambiguous match stays at field level.
const families = [
  { id: 'gpu', field: 'rendering', label: 'GPU', hub: 'gpu',
    members: ['gpu-readback', 'gpu-instancing', 'wave-divergence', 'resource-barriers', 'indirect-drawing', 'frames-in-flight'],
    match: /(?:^|-)(?:gpu|graphics-queue|render-pass|render-target|command-buffer|compute-dispatch|wave-intrinsics)(?:-|$)/ },
  { id: 'texture', field: 'rendering', label: '텍스처', hub: 'texture',
    members: ['mipmapping', 'astc-texture-compression'],
    match: /(?:^|-)(?:texture|textures|mipmap|mipmapping|anisotropic-filtering|astc|sampler)(?:-|$)/ },
  { id: 'depth-projection', field: 'rendering', label: '깊이와 투영',
    members: ['depth-buffer', 'reversed-z', 'perspective-projection'],
    match: /(?:^|-)(?:depth|projection|reversed-z|z-buffer|z-fighting)(?:-|$)/ },
  { id: 'shader-lighting', field: 'rendering', label: '셰이더와 조명',
    members: ['shaders', 'lighting', 'normal-matrix'],
    match: /(?:^|-)(?:shaders?|lighting|normal-matrix|normal-map|shadow-map|brdf)(?:-|$)/ },
  { id: 'visibility', field: 'rendering', label: '가시성 판정',
    members: ['culling', 'bounding-volumes'],
    match: /(?:^|-)(?:culling|frustum|occlusion-query|bounding-volume)(?:-|$)/ },
  { id: 'color', field: 'rendering', label: '색 공간과 합성',
    members: ['linear-light-blending', 'srgb'],
    match: /(?:^|-)(?:srgb|color-space|colour-space|blending|tone-mapping|gamma-correction)(?:-|$)/ },
  { id: 'navigation', field: 'game-ai', label: '경로 탐색과 조향', hub: 'movement',
    members: ['a-star-search', 'arrival-steering', 'navmesh', 'funnel-algorithm'],
    match: /(?:^|-)(?:navmesh|navigation|pathfinding|path-finding|path-planning|steering|waypoint|flow-field)(?:-|$)/ },
  { id: 'behavior', field: 'game-ai', label: '행동 결정',
    members: ['behavior-trees', 'observer-aborts'],
    match: /(?:^|-)(?:behavior-tree|behaviour-tree|blackboard|observer-abort|behavior-selection)(?:-|$)/ },
  { id: 'state-sync', field: 'game-networking', label: '이동 상태 동기화', hub: 'movement',
    members: ['client-side-prediction', 'server-reconciliation', 'resimulation', 'rollback-netcode', 'lag-compensation', 'snapshot-interpolation', 'interpolation-buffer'],
    match: /(?:^|-)(?:snapshot-interpolation|client-side-prediction|position-sync|movement-sync|network-movement|network-rewind)(?:-|$)/ },
  { id: 'message-transport', field: 'game-networking', label: '메시지 전송',
    members: ['head-of-line-blocking', 'reliable-ordered-messages'],
    match: /(?:^|-)(?:reliable|retransmission|packet-loss|message-order|head-of-line-blocking)(?:-|$)/ },
  { id: 'collision', field: 'physics', label: '충돌과 접촉',
    members: ['broad-phase-collision', 'spatial-partitioning', 'continuous-collision-detection', 'contact-impulse-warm-start'],
    match: /(?:^|-)(?:collision|contact|broad-phase|narrow-phase|penetration|raycast)(?:-|$)/ },
  { id: 'animation-rotation', field: 'animation', label: '회전과 자세',
    members: ['quaternion-rotation', 'slerp', 'two-bone-ik'],
    match: /(?:^|-)(?:rotation|quaternion|slerp|kinematics|pose|ik)(?:-|$)/ },
  { id: 'animation-updates', field: 'animation', label: '애니메이션 갱신',
    members: ['animation-budgeting', 'animation-update-rate'],
    match: /(?:^|-)(?:animation-budget|animation-update|animation-tick|animation-throttling)(?:-|$)/ },
  { id: 'memory-layout', field: 'optimization', label: '메모리와 데이터 배치',
    members: ['memory-management', 'data-layout', 'boxing'],
    match: /(?:^|-)(?:memory|allocation|data-layout|cache-line|boxing)(?:-|$)/ },
  { id: 'profiling', field: 'optimization', label: '프로파일링과 측정',
    members: ['profiling', 'profiler-sample-hierarchy'],
    match: /(?:^|-)(?:profiling|profiler|flame-graph|benchmark|performance-counter)(?:-|$)/ },
];

// These tags have a useful home even when the publisher picks complementary
// metadata, for example 성능 최적화 without 엔진 내부 on a UI note.
const curatedFields = new Map([
  ['asset-streaming', 'engine-internals'], ['determinism', 'engine-internals'],
  ['generational-handles', 'engine-internals'], ['ui-canvas-rebuild', 'engine-internals'],
  ['physics-interpolation', 'physics'], ['incremental-compilation', 'tools'],
  ['multithreading', 'optimization'], ['dsp-clock-scheduling', 'game-audio'],
]);
const familyByMember = new Map(families.flatMap(family => family.members.map(id => [id, family])));
const hubByTechnique = new Map([['physics-interpolation', 'movement']]);
const fallbackEngine = 'meta:engines-and-languages';
const fallbackField = 'meta:other-topics';
const fieldId = tagId => tagId ? `field:${tagId}` : fallbackField;
const conceptId = tagId => `concept:${tagId}`;
const familyId = id => `family:${id}`;

const compareIssues = (a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id, 'en');
const compareNodes = (a, b) => (focalOrder.get(a.id) ?? focalOrder.size) - (focalOrder.get(b.id) ?? focalOrder.size)
  || a.label.localeCompare(b.label, 'ko') || a.id.localeCompare(b.id, 'en');

function explicitFieldFor(tagId) {
  return familyByMember.get(tagId)?.field ?? curatedFields.get(tagId);
}

function fieldEvidence(issueTags) {
  const tagged = issueTags.filter(tag => tag.group === FIELD).map(tag => tag.id);
  if (tagged.length) return tagged;
  return [...new Set(issueTags.map(tag => explicitFieldFor(tag.id)).filter(Boolean))];
}

function classifyTechniques(releases) {
  const evidenceByTechnique = new Map();
  for (const { tags } of releases) {
    const fields = fieldEvidence(tags);
    for (const { id } of tags.filter(tag => tag.group === TECHNIQUE)) {
      if (!evidenceByTechnique.has(id)) evidenceByTechnique.set(id, new Map());
      const evidence = evidenceByTechnique.get(id);
      for (const field of fields) evidence.set(field, (evidence.get(field) ?? 0) + 1);
    }
  }

  const techniques = new Map();
  const activeChildren = new Map();
  for (const [id, evidence] of evidenceByTechnique) {
    const fieldsByUse = [...evidence].sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b, 'en'));
    const matched = families.filter(family => evidence.has(family.field) && family.match.test(id));
    const explicitField = explicitFieldFor(id);
    const family = familyByMember.get(id) ?? (!explicitField && matched.length === 1 ? matched[0] : undefined);
    const field = family?.field ?? explicitField ?? fieldsByUse[0]?.[0];
    techniques.set(id, { family, field });
    if (family) activeChildren.set(family.id, (activeChildren.get(family.id) ?? 0) + 1);
  }
  return { techniques, activeChildren };
}

export function buildConceptIndex(issues, tags) {
  const tagById = new Map(tags.map(tag => [tag.id, tag]));
  const releases = issues.filter(issue => issue.status === 'published').sort(compareIssues).map(issue => ({
    issue,
    tags: [...new Set(issue.tags)].map(id => tagById.get(id)).filter(Boolean),
  }));
  const { techniques, activeChildren } = classifyTechniques(releases);
  const nodes = new Map();

  function addNode(id, label, parent) {
    if (!nodes.has(id)) nodes.set(id, { id, label, parent, issueIds: new Set(), children: [] });
    return id;
  }
  addNode(ROOT, '게임 개발', null);

  function ensureField(tagId) {
    return addNode(fieldId(tagId), tagById.get(tagId)?.ko ?? '기타 주제', ROOT);
  }
  function ensureTechnique(tag) {
    const { family, field } = techniques.get(tag.id);
    const fieldNode = ensureField(field);
    const hub = family?.hub ?? hubByTechnique.get(tag.id);
    let parent = hub ? addNode(familyId(hub), focalHubs.get(hub), ROOT) : fieldNode;
    if (family && family.id !== hub && activeChildren.get(family.id) >= FAMILY_THRESHOLD) {
      parent = addNode(familyId(family.id), family.label, parent);
    }
    // A focal hub names a topic across fields. Keep topical articles in the
    // original field's results while giving each technique one visible node.
    return [fieldNode, addNode(conceptId(tag.id), tag.ko, parent)];
  }

  for (const { issue, tags: issueTags } of releases) {
    const placements = issueTags.filter(tag => tag.group === FIELD || tag.group === TECHNIQUE).flatMap(tag => (
      tag.group === FIELD ? [ensureField(tag.id)] : ensureTechnique(tag)
    ));
    // A note with engine-only metadata still has a topic and a way to be found.
    if (!placements.length) {
      for (const tag of issueTags.filter(tag => tag.group === ENGINE)) {
        const parent = addNode(fallbackEngine, '엔진·언어', ROOT);
        placements.push(addNode(conceptId(tag.id), tag.ko, parent));
      }
    }
    if (!placements.length) placements.push(ensureField());

    for (const id of placements) {
      let node = nodes.get(id);
      while (node) {
        node.issueIds.add(issue.id);
        node = nodes.get(node.parent);
      }
    }
  }

  for (const node of nodes.values()) {
    if (node.parent) nodes.get(node.parent).children.push(node);
  }
  const publicNodes = [];
  function append({ id, label, parent, issueIds, children }) {
    publicNodes.push({ id, label, parent, issueIds: [...issueIds] });
    for (const child of children.sort(compareNodes)) append(child);
  }
  append(nodes.get(ROOT));

  return {
    rootId: ROOT,
    nodes: publicNodes,
    issues: releases.map(({ issue: { id, date, slug, title, description } }) => ({ id, date, slug, title, description })),
  };
}
