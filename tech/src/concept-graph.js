const page = document.querySelector('[data-concept-page]');
const index = JSON.parse(document.getElementById('concept-index').textContent);
const viewport = page.querySelector('.concept-viewport');
const plane = page.querySelector('.concept-plane');
const lines = page.querySelector('.concept-lines');
const points = page.querySelector('.concept-nodes');
const path = page.querySelector('.concept-path');
const heading = page.querySelector('[data-concept-heading]');
const count = page.querySelector('[data-concept-count]');
const reading = page.querySelector('[data-concept-reading]');
const more = page.querySelector('[data-concept-more]');
const expand = page.querySelector('.graph-expand');
let expanded = false;
const zoomButtons = [...page.querySelectorAll('[data-zoom]')];
const zoomOut = zoomButtons.find(button => button.dataset.zoom === 'out');
const zoomIn = zoomButtons.find(button => button.dataset.zoom === 'in');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const cards = new Map([...reading.querySelectorAll('[data-note-id]')].map(card => [card.dataset.noteId, card]));
const pageSize = 5;
const minZoom = 0.4;
const maxZoom = 2.5;
const svgNamespace = 'http://www.w3.org/2000/svg';

const issues = new Map(index.issues.map(issue => [issue.id, issue]));
const nodes = new Map(index.nodes.map(entry => [entry.id, {
  ...entry, children: [], level: 0, color: 0, x: 0, y: 0, vx: 0, vy: 0,
  tx: 0, ty: 0, r: 0, alpha: 0, visible: false,
}]));
const edges = [];
const world = { width: 0, height: 0 };
const size = { width: 0, height: 0 };
const camera = { x: 0, y: 0, scale: 1 };
let activeNodes = [];
let activeEdges = [];
let drawnNodes = [];
let drawnEdges = [];
let selected = selectedFromUrl();
let limit = pageSize;
let frame = 0;
let framesLeft = 0;
let drag = null;
let suppressClick = false;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function selectedFromUrl() {
  const id = new URLSearchParams(window.location.search).get('concept');
  return nodes.has(id) ? id : index.rootId;
}

function selectionUrl(id) {
  const url = new URL(window.location.href);
  if (id === index.rootId) url.searchParams.delete('concept');
  else url.searchParams.set('concept', id);
  return url;
}

function isDirectClick(event) {
  return event.button === 0 && !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
}

for (const node of nodes.values()) {
  const parent = nodes.get(node.parent);
  if (parent) parent.children.push(node);
}

// Categories inherit the color of their top-level field, independent of the current view.
const hierarchy = [nodes.get(index.rootId)];
const archiveScale = Math.sqrt(Math.max(2, issues.size));
for (const node of hierarchy) {
  node.children.forEach((child, position) => {
    child.level = node.level + 1;
    child.color = node.level ? node.color : position % 5;
    hierarchy.push(child);
  });
  // A square-root scale keeps the area tied to the number of unique published notes.
  node.r = clamp(29 * Math.sqrt(node.issueIds.length) / archiveScale, 7.5, 23);
  const button = el('button', 'concept-point');
  button.type = 'button';
  button.hidden = true;
  button.dataset.concept = node.id;
  button.dataset.level = String(Math.min(node.level, 3));
  button.dataset.color = String(node.color);
  const dot = el('span', 'concept-dot');
  dot.setAttribute('aria-hidden', 'true');
  button.append(dot, el('span', 'concept-label', node.label));
  button.addEventListener('click', event => {
    if (suppressClick && event.detail) return;
    const next = node.id === selected ? node.parent : node.id;
    if (next) navigate(next);
  });
  node.button = button;
  points.append(button);

  if (node.parent) {
    const line = document.createElementNS(svgNamespace, 'line');
    line.classList.add('concept-line');
    line.setAttribute('opacity', '0');
    lines.append(line);
    edges.push({ source: nodes.get(node.parent), target: node, line, distance: 0, strength: 0.055 });
  }
}

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

function advanceNetwork(nodes, links) {
  const bound = (value, span, radius) => clamp(value, radius + 10, span - radius - 10);
  const previous = nodes.map(node => [node.x, node.y]);
  for (const node of nodes) {
    if (Number.isFinite(node.fx)) node.x = bound(node.fx, world.width, node.r);
    if (Number.isFinite(node.fy)) node.y = bound(node.fy, world.height, node.r);
    node.vx += clamp((node.tx - node.x) * 0.027, -2.4, 2.4);
    node.vy += clamp((node.ty - node.y) * 0.027, -2.4, 2.4);
  }
  for (const { source, target, distance, strength } of links) {
    const dx = target.x - source.x;
    const dy = target.y - source.y;
    const length = Math.hypot(dx, dy);
    if (length < 0.001) continue;
    const force = clamp((length - distance) * strength, -3.6, 3.6) / length;
    source.vx += dx * force;
    source.vy += dy * force;
    target.vx -= dx * force;
    target.vy -= dy * force;
  }

  for (let i = 0; i < nodes.length; i += 1) {
    const a = nodes[i];
    for (let j = i + 1; j < nodes.length; j += 1) {
      const b = nodes[j];
      const clearance = a.r + b.r + 16;
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      if (Math.abs(dx) >= clearance || Math.abs(dy) >= clearance) continue;
      let length = Math.hypot(dx, dy);
      if (length >= clearance) continue;
      if (length < 0.001) {
        dx = 0.8;
        dy = (i + j) % 2 ? 0.6 : -0.6;
        length = 1;
      }
      const force = (clearance - length) * 0.16 / length;
      a.vx -= dx * force;
      a.vy -= dy * force;
      b.vx += dx * force;
      b.vy += dy * force;
    }
  }

  let maxSpeed = 0;
  for (const [position, node] of nodes.entries()) {
    const [lastX, lastY] = previous[position];
    node.vx = Number.isFinite(node.fx) ? 0 : clamp(node.vx * 0.73, -12, 12);
    node.vy = Number.isFinite(node.fy) ? 0 : clamp(node.vy * 0.73, -12, 12);
    const x = node.x + node.vx;
    const y = node.y + node.vy;
    node.x = bound(x, world.width, node.r);
    node.y = bound(y, world.height, node.r);
    if (node.x !== x) node.vx = 0;
    if (node.y !== y) node.vy = 0;
    maxSpeed = Math.max(maxSpeed, Math.hypot(node.x - lastX, node.y - lastY));
  }
  return maxSpeed;
}

function ancestry(node) {
  const chain = [];
  for (let item = node; item; item = nodes.get(item.parent)) chain.unshift(item);
  return chain;
}

function ringRadius(count, spacing) {
  return count < 2 ? 0 : spacing / (2 * Math.sin(Math.PI / count));
}

// Keep familiar topic groups close on the landing page. Unknown fields use the
// general layout so the index can grow without losing a route to any note.
const overviewPositions = new Map([
  ['family:gpu', [0.365, 0.15]], ['family:texture', [0.13, 0.23]],
  ['field:rendering', [0.265, 0.38]], ['field:optimization', [0.64, 0.24]],
  ['field:engine-internals', [0.845, 0.165]], ['field:tools', [0.88, 0.425]],
  ['field:game-networking', [0.73, 0.605]], ['field:game-audio', [0.835, 0.805]],
  ['field:game-ai', [0.55, 0.83]], ['family:movement', [0.35, 0.69]],
  ['field:physics', [0.175, 0.845]], ['field:animation', [0.132, 0.56]],
]);

// Small branches show the direct children of each topic without another layer
// of text. The same children become navigable when the topic is opened.
function overviewBranches(node) {
  const group = document.createElementNS(svgNamespace, 'g');
  group.setAttribute('class', 'concept-branches');
  group.dataset.color = String(node.color);
  lines.prepend(group);
  const children = node.children.slice(0, 10);
  children.forEach((child, i) => {
    // Leave the lower sector free for the topic name. The shortest outer
    // margins in the overview are 48 units, including on narrow screens.
    const arc = children.length === 1 ? 0 : Math.min(4, (children.length - 1) * 1.25);
    const angle = -Math.PI / 2 + (i / Math.max(1, children.length - 1) - 0.5) * arc + Math.sin(node.label.length + i) * 0.13;
    const spread = Math.min(41, node.r + 16 + (i * 11 + node.label.length * 5) % 21);
    const x = Math.cos(angle) * spread;
    const y = Math.sin(angle) * spread;
    const line = document.createElementNS(svgNamespace, 'line');
    line.setAttribute('x2', x);
    line.setAttribute('y2', y);
    const dot = document.createElementNS(svgNamespace, 'circle');
    dot.setAttribute('cx', x);
    dot.setAttribute('cy', y);
    dot.setAttribute('r', 2 + Math.min(3, Math.sqrt(child.issueIds.length)));
    group.append(line, dot);
  });
  return group;
}

function homeAnchors(center, width, height, overview) {
  const positions = new Map([[center, { x: 0, y: 0 }]]);
  if (overview) {
    for (const node of center.children) {
      const [x, y] = overviewPositions.get(node.id);
      positions.set(node, { x: (x - 0.5) * width, y: (y - 0.5) * height });
      node.branches ??= overviewBranches(node);
    }
    return positions;
  }
  const neighbors = neighborsOf(center);
  // A wider ellipse leaves space for longer technique names on phones.
  const rx = width / 2 - 53;
  const ry = height / 2 - 49;
  const offset = neighbors.length > 6 ? 0 : 0.12;
  neighbors.forEach((node, i) => {
    const angle = (i + offset) * 2 * Math.PI / neighbors.length - Math.PI / 2;
    // Spread the bottom pair a little farther apart on densely labelled rings.
    const x = Math.cos(angle);
    const spread = neighbors.length > 6 ? Math.sign(x) * Math.abs(x) ** 0.8 : x;
    positions.set(node, { x: rx * spread, y: ry * Math.sin(angle) - 13 });
  });
  return positions;
}

function neighborsOf(center) {
  const parent = nodes.get(center.parent);
  return !center.children.length && parent ? [parent, ...parent.children.filter(child => child !== center)] : center.children;
}

function anchors(center) {
  const neighbors = neighborsOf(center);
  const positions = new Map([[center, { x: 0, y: 0 }]]);
  const leafCount = neighbors.reduce((total, node) => total + node.children.length, 0);
  const showPreview = center.children.length > 0 && size.width >= 690 && leafCount > 0 && neighbors.length + leafCount <= 16;
  const spacing = size.width < 520 ? 108 : 132;
  const radius = Math.max(112, ringRadius(neighbors.length, spacing));
  const step = Math.PI * 2 / Math.max(1, neighbors.length);
  const mostNotes = Math.max(1, ...neighbors.map(node => node.issueIds.length));
  const spread = size.width < 520 ? 34 : 66;
  // Each branch owns an angular sector. The outer radius keeps labels clear when siblings are close.
  const mostChildren = Math.max(1, ...neighbors.map(node => node.children.length));
  const leafAngle = step / (mostChildren + 1);
  const previewRadius = Math.max(radius + spread + 94, spacing / (2 * Math.sin(Math.min(Math.PI, leafAngle) / 2)));
  neighbors.forEach((node, position) => {
    const weight = Math.sqrt(node.issueIds.length / mostNotes);
    const distance = radius + (1 - weight) * spread;
    const angle = (position + 0.15 + (weight - 0.5) * 0.22) * step - Math.PI / 2;
    positions.set(node, { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance });
    if (!showPreview) return;
    node.children.forEach((child, index) => {
      const offset = (index - (node.children.length - 1) / 2) * leafAngle;
      positions.set(child, { x: Math.cos(angle + offset) * previewRadius, y: Math.sin(angle + offset) * previewRadius });
    });
  });
  return positions;
}

function layout(animate) {
  if (!size.width || !size.height) return;
  const center = nodes.get(selected);
  const overview = !center.parent && center.children.every(node => overviewPositions.has(node.id));
  viewport.toggleAttribute('data-overview', overview);
  const width = Math.max(390, size.width);
  const height = Math.max(326, size.height, (size.height - 6) * width / Math.max(1, size.width - 12));
  const compact = neighborsOf(center).length <= 12;
  const positions = compact ? homeAnchors(center, width, height, overview) : anchors(center);
  const coordinates = [...positions.values()];
  // Keep the focused concept centered while reserving room under each point for its label.
  const halfWidth = compact ? width / 2 : Math.max(138, ...coordinates.map(({ x }) => Math.abs(x))) + 62;
  const halfHeight = compact ? height / 2 : Math.max(124, ...[...positions].map(([node, { y }]) => Math.abs(y) + node.r)) + 42;
  const deltaX = halfWidth - world.width / 2;
  const deltaY = halfHeight - world.height / 2;
  Object.assign(world, { width: 2 * halfWidth, height: 2 * halfHeight });
  plane.style.width = `${world.width}px`;
  plane.style.height = `${world.height}px`;
  lines.setAttribute('viewBox', `0 0 ${world.width} ${world.height}`);

  const previous = new Map();
  for (const node of nodes.values()) {
    if (node.visible) previous.set(node, { x: node.x + deltaX, y: node.y + deltaY });
  }
  for (const node of nodes.values()) {
    const position = positions.get(node);
    if (position) {
      node.tx = halfWidth + position.x;
      node.ty = halfHeight + position.y;
      const seed = previous.get(node) || previous.get(nodes.get(node.parent)) || previous.get(center);
      const current = animate && seed ? seed : { x: node.tx, y: node.ty };
      node.x = current.x;
      node.y = current.y;
      node.vx = 0;
      node.vy = 0;
    } else {
      node.x += deltaX;
      node.y += deltaY;
    }
    node.visible = Boolean(position);
    node.button.disabled = !node.visible;
    const radius = node === center ? Math.max(15, node.r) : node.r;
    node.button.style.setProperty('--concept-diameter', `${radius * 2}px`);
    if (!animate) node.alpha = Number(node.visible);
    if (node === center) node.button.setAttribute('aria-current', 'true');
    else node.button.removeAttribute('aria-current');
    const hint = node === center && center.parent ? ' · 선택하면 한 단계 위로 이동' : '';
    node.button.title = `${node.label} · 글 ${node.issueIds.length}편${hint}`;
    node.button.setAttribute('aria-description', `글 ${node.issueIds.length}편${hint}`);
  }
  activeNodes = [...positions.keys()];
  activeEdges = edges.filter(({ source, target }) => positions.has(source) && positions.has(target));
  for (const edge of activeEdges) edge.distance = Math.hypot(edge.source.tx - edge.target.tx, edge.source.ty - edge.target.ty);
  drawnNodes = [...nodes.values()].filter(node => node.visible || node.alpha > 0);
  const drawn = new Set(drawnNodes);
  drawnEdges = edges.filter(({ source, target }) => drawn.has(source) && drawn.has(target));
  for (const node of nodes.values()) if (!drawn.has(node)) node.button.hidden = true;
  for (const edge of edges) if (!drawn.has(edge.source) || !drawn.has(edge.target)) edge.line.setAttribute('opacity', '0');
  paint();
  fit();
  if (animate) kick();
}

function paint() {
  const center = nodes.get(selected);
  for (const node of drawnNodes) {
    node.button.hidden = !node.visible && node.alpha < 0.01;
    if (node.button.hidden) continue;
    node.button.style.transform = `translate(${node.x}px, ${node.y}px)`;
    node.button.style.opacity = node.alpha;
    if (node.branches) node.branches.setAttribute('transform', `translate(${node.x} ${node.y})`);
  }
  for (const { source, target, line } of drawnEdges) {
    const connected = source === center || target === center;
    const opacity = Math.min(source.alpha, target.alpha) * (connected ? 0.9 : 0.58);
    line.setAttribute('opacity', opacity);
    if (opacity < 0.01) continue;
    line.setAttribute('x1', source.x);
    line.setAttribute('y1', source.y);
    line.setAttribute('x2', target.x);
    line.setAttribute('y2', target.y);
    line.toggleAttribute('data-adjacent', connected);
  }
}

function tick() {
  frame = 0;
  framesLeft -= 1;
  const speed = advanceNetwork(activeNodes, activeEdges);
  let fading = false;
  for (const node of drawnNodes) {
    const goal = Number(node.visible);
    if (Math.abs(goal - node.alpha) < 0.012) node.alpha = goal;
    else {
      node.alpha += (goal - node.alpha) * 0.19;
      fading = true;
    }
    if (!node.visible && node.alpha > 0) {
      const parent = nodes.get(node.parent);
      const sink = parent?.visible ? parent : nodes.get(selected);
      node.x += (sink.x - node.x) * 0.16;
      node.y += (sink.y - node.y) * 0.16;
    }
  }
  paint();
  if (framesLeft > 0 && (fading || speed > 0.045)) frame = window.requestAnimationFrame(tick);
}

function kick() {
  framesLeft = 120;
  if (!frame) frame = window.requestAnimationFrame(tick);
}

function updateCamera() {
  // Keep the graph recoverable by panning or resetting, even after dragging past the last point.
  camera.x = clamp(camera.x, -world.width * camera.scale + 60, size.width - 60);
  camera.y = clamp(camera.y, -world.height * camera.scale + 60, size.height - 60);
  plane.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
  const minimum = size.width < 430 ? 12 : 13.5;
  const labelSize = Math.max(13, minimum / camera.scale);
  plane.style.setProperty('--concept-label-size', `${labelSize}px`);
  zoomOut.disabled = camera.scale <= minZoom;
  zoomIn.disabled = camera.scale >= maxZoom;
}

function fit() {
  const availableHeight = Math.max(1, size.height - 6);
  const scale = clamp(Math.min((size.width - 12) / world.width, availableHeight / world.height), minZoom, 1.15);
  Object.assign(camera, { scale, x: (size.width - world.width * scale) / 2, y: (availableHeight - world.height * scale) / 2 });
  updateCamera();
}

function zoom(factor, x = size.width / 2, y = size.height / 2) {
  const next = clamp(camera.scale * factor, minZoom, maxZoom);
  const ratio = next / camera.scale;
  Object.assign(camera, { x: x - (x - camera.x) * ratio, y: y - (y - camera.y) * ratio, scale: next });
  updateCamera();
}

function displayReading() {
  const center = nodes.get(selected);
  const matching = [...new Set(center.issueIds)].map(id => issues.get(id)).filter(Boolean);
  const root = selected === index.rootId;
  heading.textContent = root ? '최근 노트' : `${center.label} · ${matching.length}편`;
  count.href = root ? '/tags/' : selectionUrl(index.rootId);
  count.textContent = root ? `전체 ${matching.length}편 보기 →` : '전체로 돌아가기';
  reading.replaceChildren(...matching.slice(0, limit).map(issue => cards.get(issue.id)));
  if (!matching.length) reading.append(el('p', 'concept-empty', '이 개념에 연결된 노트가 아직 없습니다.'));
  more.hidden = matching.length <= limit;
  if (!more.hidden) more.textContent = '노트 더 보기 ↓';
}

count.addEventListener('click', event => {
  if (selected === index.rootId || !isDirectClick(event)) return;
  event.preventDefault();
  navigate(index.rootId);
});

function displayPath() {
  const steps = ancestry(nodes.get(selected)).map(node => {
    if (node.id === selected) {
      const current = el('span', '', node.label);
      current.setAttribute('aria-current', 'location');
      return [current];
    }
    const link = el('a', '', node.label);
    link.href = selectionUrl(node.id);
    link.addEventListener('click', event => {
      if (!isDirectClick(event)) return;
      event.preventDefault();
      navigate(node.id);
    });
    const arrow = el('span', 'concept-separator', '›');
    arrow.setAttribute('aria-hidden', 'true');
    return [link, arrow];
  });
  path.replaceChildren(...steps.flat());
}

function navigate(id, updateHistory = true) {
  if (id === selected || !nodes.has(id)) return;
  const focus = page.contains(document.activeElement);
  selected = id;
  limit = pageSize;
  if (updateHistory) window.history.pushState(null, '', selectionUrl(id));
  layout(!reducedMotion.matches);
  displayPath();
  displayReading();
  if (focus) nodes.get(id).button.focus({ preventScroll: true });
}

function measure() {
  const width = viewport.clientWidth;
  const height = viewport.clientHeight;
  if (!width || !height || width === size.width && height === size.height) return;
  Object.assign(size, { width, height });
  layout(false);
}

function setExpanded(value) {
  // A drag in the expanded map must not suppress clicks after collapsing.
  suppressClick = false;
  expanded = value;
  page.toggleAttribute('data-expanded', expanded);
  expand.setAttribute('aria-expanded', String(expanded));
  expand.title = expanded ? '개념 그래프 접기' : '개념 그래프 크게 보기';
  expand.setAttribute('aria-label', expand.title);
  measure();
  fit();
  expand.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

expand.addEventListener('click', () => setExpanded(!expanded));
page.addEventListener('keydown', event => {
  if (expanded && event.key === 'Escape') {
    setExpanded(false);
    expand.focus({ preventScroll: true });
  }
});

for (const button of zoomButtons) button.addEventListener('click', () => {
  if (button.dataset.zoom === 'fit') fit();
  else zoom(button.dataset.zoom === 'in' ? 1.2 : 1 / 1.2);
});
more.addEventListener('click', () => {
  const firstNew = limit;
  limit += pageSize;
  displayReading();
  reading.children[firstNew]?.querySelector('a').focus({ preventScroll: true });
});
window.addEventListener('popstate', () => navigate(selectedFromUrl(), false));

viewport.addEventListener('wheel', event => {
  if (!expanded || (!event.ctrlKey && !event.metaKey)) return;
  event.preventDefault();
  const panel = viewport.getBoundingClientRect();
  zoom(Math.exp(-event.deltaY * 0.008), event.clientX - panel.left, event.clientY - panel.top);
}, { passive: false });

viewport.addEventListener('pointerdown', event => {
  if (!expanded || !event.isPrimary || event.button !== 0) return;
  suppressClick = false;
  const node = nodes.get(event.target.closest('.concept-point')?.dataset.concept);
  drag = {
    pointer: event.pointerId, node, moved: false, x: event.clientX, y: event.clientY,
    viewX: camera.x, viewY: camera.y, nodeX: node?.x, nodeY: node?.y,
  };
});

viewport.addEventListener('pointermove', event => {
  if (!drag || event.pointerId !== drag.pointer) return;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  if (!drag.moved) {
    if (Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    suppressClick = true;
    viewport.setPointerCapture(event.pointerId);
    viewport.dataset.dragging = '';
  }
  if (drag.node) {
    drag.node.fx = drag.nodeX + dx / camera.scale;
    drag.node.fy = drag.nodeY + dy / camera.scale;
    if (reducedMotion.matches) {
      advanceNetwork([drag.node], []);
      paint();
    } else kick();
  } else {
    Object.assign(camera, { x: drag.viewX + dx, y: drag.viewY + dy });
    updateCamera();
  }
});

function endDrag(event) {
  if (!drag || event.pointerId !== drag.pointer) return;
  const { node, moved } = drag;
  drag = null;
  delete viewport.dataset.dragging;
  if (!node || !moved) return;
  const labelSpace = node.button.offsetWidth / 2 + 6;
  node.tx = clamp(node.fx, labelSpace, world.width - labelSpace);
  node.ty = clamp(node.fy, 18, world.height - 44);
  for (const edge of activeEdges) {
    if (edge.source !== node && edge.target !== node) continue;
    edge.distance = Math.hypot(edge.source.tx - edge.target.tx, edge.source.ty - edge.target.ty);
  }
  delete node.fx;
  delete node.fy;
  if (reducedMotion.matches) {
    node.x = node.tx;
    node.y = node.ty;
    paint();
  } else kick();
}

for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) viewport.addEventListener(type, endDrag);

points.addEventListener('focusin', event => {
  const button = event.target;
  if (!expanded || !button.matches(':focus-visible')) return;
  const item = button.getBoundingClientRect();
  const panel = viewport.getBoundingClientRect();
  camera.x += Math.max(0, panel.left + 6 - item.left) - Math.max(0, item.right - panel.right + 6);
  camera.y += Math.max(0, panel.top + 6 - item.top) - Math.max(0, item.bottom - panel.bottom + 6);
  updateCamera();
});

reducedMotion.addEventListener('change', () => {
  if (!reducedMotion.matches) return;
  window.cancelAnimationFrame(frame);
  frame = 0;
  layout(false);
});

page.querySelector('.home-graph').hidden = false;
measure();
displayPath();
displayReading();
new ResizeObserver(measure).observe(viewport);
