import { createNoteSearch, readSearchState, searchGroups, searchParams } from './search-index.js';

const root = document.querySelector('[data-search-page]');
const get = selector => root.querySelector(selector);
const index = JSON.parse(document.getElementById('content-index').textContent);
const search = createNoteSearch(index);
const queryInput = get('#tag-query');
const active = get('[data-search-active]');
const chips = get('[data-search-chips]');
const filterPanel = get('[data-search-filter-panel]');
const filterCount = get('[data-search-filter-count]');
const filterClose = get('[data-search-show-results]');
const count = get('#search-count');
const cards = [...root.querySelectorAll('[data-search-item]')];
const empty = get('[data-search-empty]');
const recovery = get('[data-search-recovery]');
const more = get('[data-search-more]');
const desktop = matchMedia('(min-width: 860px)');
const pageSize = 12;

const getState = () => readSearchState(new URLSearchParams(location.search), search.tagById);
let state = getState();
let limit = pageSize;
const optionViews = [];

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

function makeFieldset(group) {
  const fieldset = element('fieldset', 'search-facet');
  fieldset.append(element('legend', '', group.label));
  const tags = index.tags.filter(tag => tag.group === group.id).sort((a, b) => a.ko.localeCompare(b.ko, 'ko'));
  if (!tags.length) return null;
  for (const tag of tags) {
    const option = element('label', 'search-option');
    const check = element('input');
    check.type = 'checkbox';
    check.value = tag.id;
    check.addEventListener('change', () => toggle(tag.id));
    const number = element('span', 'search-option-count');
    number.setAttribute('aria-hidden', 'true');
    option.append(check, element('span', '', tag.ko), number);
    fieldset.append(option);
    optionViews.push({ check, number, tag });
  }
  return fieldset;
}

const facets = get('[data-search-facets]');
for (const group of searchGroups) {
  const fieldset = makeFieldset(group);
  if (!fieldset) continue;
  if (group.id === 'detail' || group.id === 'format') {
    const disclosure = element('details', 'search-extra');
    const label = group.mode === 'all' ? `${group.label} · 모두 일치` : group.label;
    disclosure.append(element('summary', '', label), fieldset);
    facets.append(disclosure);
  } else facets.append(fieldset);
}

function showChips() {
  const selected = state.tags.map((id, position) => {
    const tag = search.tagById.get(id);
    const button = action('search-chip', `${tag.ko} ×`, () => {
      toggle(id);
      const nearby = chips.querySelectorAll('button');
      (nearby[Math.min(position, nearby.length - 1)] || filterPanel.querySelector('summary')).focus();
    });
    button.setAttribute('aria-label', `${tag.ko} 필터 제거`);
    const item = element('li');
    item.append(button);
    return item;
  });
  chips.replaceChildren(...selected);
  active.hidden = !selected.length;
  filterCount.textContent = selected.length ? `${selected.length}개 선택` : '';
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
  filterClose.textContent = `${label} 보기`;
  more.hidden = results.length <= limit;
  more.textContent = more.hidden ? '글 더 보기' : `글 더 보기 (${results.length - limit}편 남음)`;
  empty.hidden = results.length > 0;
  if (!results.length) showRecovery();
  showChips();
  for (const { check, number, tag } of optionViews) {
    check.checked = state.tags.includes(tag.id);
    const related = search.countFor(tag, state);
    number.textContent = String(related);
    check.setAttribute('aria-label', `${tag.ko}, ${related}편`);
  }
}

get('.search-form').addEventListener('submit', event => {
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
  filterPanel.querySelector('summary').focus();
});
get('[data-search-show-all]').addEventListener('click', () => {
  queryInput.value = '';
  apply({ query: '', tags: [] });
  queryInput.focus();
});
filterClose.addEventListener('click', () => {
  filterPanel.open = false;
  count.focus();
});
more.addEventListener('click', () => {
  const next = search.find(state)[limit];
  limit += pageSize;
  render();
  cards.find(card => card.dataset.searchItem === next)?.querySelector('h2 a')?.focus();
});
desktop.addEventListener('change', ({ matches }) => { filterPanel.open = matches; });
addEventListener('popstate', () => {
  state = getState();
  limit = pageSize;
  queryInput.value = state.query;
  render();
});

filterPanel.open = desktop.matches;
filterPanel.hidden = false;
queryInput.value = state.query;
render();
