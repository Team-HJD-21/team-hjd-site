import { createNoteSearch, readSearchState, searchParams } from './search-index.js';

const root = document.querySelector('[data-search-page]');
const get = selector => root.querySelector(selector);
const index = JSON.parse(document.getElementById('content-index').textContent);
const search = createNoteSearch(index);
const form = get('.search-form');
const queryInput = get('#tag-query');
const active = get('[data-search-active]');
const chips = get('[data-search-chips]');
const facets = get('[data-search-facets]');
const count = get('#search-count');
const cards = [...root.querySelectorAll('[data-search-item]')];
const empty = get('[data-search-empty]');
const recovery = get('[data-search-recovery]');
const more = get('[data-search-more]');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const pageSize = 12;
const groups = [['topic', '분야'], ['platform', '엔진·API'], ['language', '언어'], ['detail', '세부 기술']];
const featuredTags = new Set(['rendering', 'unity', 'shaders']);

const getState = () => readSearchState(new URLSearchParams(location.search), search.tagById);
let state = getState();
let limit = pageSize;
const railChips = new Map();

function element(name, className, label) {
  const node = document.createElement(name);
  if (className) node.className = className;
  if (label) node.textContent = label;
  return node;
}

function action(className, label, perform) {
  const button = element('button', className, label);
  button.type = 'button';
  button.addEventListener('click', perform);
  return button;
}

function apply(next) {
  if (searchParams(state).toString() !== searchParams(next).toString()) {
    const url = new URL(location.href);
    url.search = searchParams(next).toString();
    history.pushState(null, '', url);
    if (state.query !== next.query) queryInput.value = next.query;
    state = next;
    limit = pageSize;
  }
  render();
}

function toggle(id) {
  const tags = state.tags.includes(id) ? state.tags.filter(selected => selected !== id) : [...state.tags, id];
  apply({ ...state, tags });
}

function appendRail(id, label) {
  const tags = index.tags.filter(tag => tag.group === id).sort((a, b) =>
    Number(featuredTags.has(b.id)) - Number(featuredTags.has(a.id)) || a.ko.localeCompare(b.ko, 'ko'));
  if (!tags.length) return;

  const row = element('div', 'search-rail');
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', label);
  const viewport = element('div', 'search-rail-viewport');
  const track = element('div', 'search-rail-track');
  track.id = `search-rail-${id}`;
  for (const tag of tags) {
    const chip = action('search-rail-chip', tag.ko, () => toggle(tag.id));
    railChips.set(tag.id, chip);
    track.append(chip);
  }

  const scroll = direction => track.scrollBy({
    left: direction * track.clientWidth * .8,
    behavior: reduceMotion.matches ? 'instant' : 'smooth',
  });
  const previous = action('search-rail-arrow', '‹', () => scroll(-1));
  const next = action('search-rail-arrow', '›', () => scroll(1));
  previous.setAttribute('aria-label', `${label} 이전 태그`);
  next.setAttribute('aria-label', `${label} 다음 태그`);
  for (const arrow of [previous, next]) arrow.setAttribute('aria-controls', track.id);
  const arrows = element('div', 'search-rail-arrows');
  arrows.append(previous, next);
  viewport.append(track);
  row.append(element('span', 'search-rail-label', label), viewport, arrows);
  facets.append(row);

  const updateArrows = () => {
    const end = track.scrollWidth - track.clientWidth;
    previous.disabled = track.scrollLeft <= 2;
    next.disabled = track.scrollLeft >= end - 2;
    row.dataset.overflow = String(end > 2);
    viewport.dataset.more = String(!next.disabled);
  };
  track.addEventListener('scroll', updateArrows, { passive: true });
  new ResizeObserver(updateArrows).observe(track);
}

function showChips() {
  const selected = state.tags.map((id, position) => {
    const tag = search.tagById.get(id);
    const button = action('search-chip', `${tag.ko} ×`, () => {
      toggle(id);
      const nearby = chips.querySelectorAll('button');
      (nearby[Math.min(position, nearby.length - 1)] || railChips.get(id) || queryInput).focus();
    });
    button.setAttribute('aria-label', `${tag.ko} 필터 제거`);
    const item = element('li');
    item.append(button);
    return item;
  });
  chips.replaceChildren(...selected);
  active.hidden = !selected.length;
}

function showRecovery() {
  const suggestions = [];
  if (state.query && search.find({ ...state, query: '' }).length) {
    suggestions.push(action('search-text-button', '검색어 지우기', () => {
      apply({ ...state, query: '' });
      queryInput.focus();
    }));
  }
  for (const id of state.tags) {
    const next = { ...state, tags: state.tags.filter(selected => selected !== id) };
    const matches = search.find(next).length;
    if (matches) suggestions.push(action('search-text-button', `${search.tagById.get(id).ko} 빼고 ${matches}편 보기`, () => {
      apply(next);
      count.focus();
    }));
  }
  recovery.replaceChildren(...suggestions.slice(0, 3));
}

function render() {
  const results = search.find(state);
  const visible = new Set(results.slice(0, limit));
  for (const card of cards) card.hidden = !visible.has(card.dataset.searchItem);
  const label = `글 ${results.length}편`;
  if (count.textContent !== label) count.textContent = label;
  more.hidden = results.length <= limit;
  more.textContent = more.hidden ? '글 더 보기' : `글 더 보기 (${results.length - limit}편 남음)`;
  empty.hidden = results.length > 0;
  if (!results.length) showRecovery();
  showChips();
  for (const [id, chip] of railChips) chip.setAttribute('aria-pressed', String(state.tags.includes(id)));
}

form.addEventListener('submit', event => {
  event.preventDefault();
  const query = queryInput.value.trim().slice(0, 120);
  queryInput.value = query;
  apply({ ...state, query });
});
get('[data-search-results]').addEventListener('click', event => {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const tag = event.target.closest('[data-search-tag]');
  if (!tag || !search.tagById.has(tag.dataset.searchTag)) return;
  event.preventDefault();
  toggle(tag.dataset.searchTag);
  count.focus();
});
get('[data-search-reset]').addEventListener('click', () => {
  apply({ ...state, tags: [] });
  queryInput.focus();
});
get('[data-search-show-all]').addEventListener('click', () => {
  queryInput.value = '';
  apply({ query: '', tags: [] });
  queryInput.focus();
});
more.addEventListener('click', () => {
  const next = search.find(state)[limit];
  limit += pageSize;
  render();
  cards.find(card => card.dataset.searchItem === next)?.querySelector('h2 a')?.focus();
});
addEventListener('popstate', () => {
  state = getState();
  limit = pageSize;
  queryInput.value = state.query;
  render();
});

for (const [id, label] of groups) appendRail(id, label);
queryInput.value = state.query;
render();
form.hidden = false;
facets.hidden = !railChips.size;
