/* 全局搜索浮层原型渲染器（实现前原型，不是已上线代码）。
   只负责把 window.__SEARCH_PROTO__ 里的状态数据渲染成拟议 DOM：
   - 所有文件文本（路径、片段）只用 textContent / 文本节点，高亮用 <mark> 包裹字面量；
   - 结果是真实 <a href> 链接，role=option；文件 header 与内容行链接名见 aria-label；
   - 输入框 role=combobox，aria-controls 指向结果区（有结果时即 role=listbox），
     用 aria-activedescendant 指向当前选中项；摘要用 role=status + aria-live=polite；
   - 空输入、加载、无结果、失败分别渲染状态块；桌面键盘提示只在有结果时出现。 */
(function () {
  'use strict';
  var config = window.__SEARCH_PROTO__ || {};
  var states = config.states || {};

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function icon(name, className) {
    var span = el('span', className ? 'icon material-symbols-rounded ' + className : 'icon material-symbols-rounded');
    span.setAttribute('data-icon', name);
    span.setAttribute('aria-hidden', 'true');
    return span;
  }

  function appendHighlighted(parent, text, query) {
    var source = String(text == null ? '' : text);
    var needle = String(query == null ? '' : query);
    if (!needle) {
      parent.appendChild(document.createTextNode(source));
      return;
    }
    var lowerSource = source.toLowerCase();
    var lowerNeedle = needle.toLowerCase();
    var cursor = 0;
    while (cursor < source.length) {
      var found = lowerSource.indexOf(lowerNeedle, cursor);
      if (found < 0) break;
      if (found > cursor) parent.appendChild(document.createTextNode(source.slice(cursor, found)));
      var mark = document.createElement('mark');
      mark.textContent = source.slice(found, found + needle.length);
      parent.appendChild(mark);
      cursor = found + needle.length;
    }
    if (cursor < source.length) parent.appendChild(document.createTextNode(source.slice(cursor)));
  }

  function buildHead() {
    var head = el('div', 'search-head');
    var title = el('h2', 'search-title', config.title || '搜索');
    title.id = 'search-title';
    head.appendChild(title);
    var close = el('button', 'search-close');
    close.type = 'button';
    close.setAttribute('aria-label', config.closeLabel || '关闭搜索');
    close.setAttribute('data-search-close', '');
    close.appendChild(icon('close'));
    head.appendChild(close);
    return head;
  }

  function buildField(state, activeId) {
    var field = el('div', 'search-field');
    field.appendChild(icon('search'));
    var input = el('input', 'search-input');
    input.id = 'search-input';
    input.type = 'search';
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-label', config.inputLabel || '搜索文件名和内容');
    input.setAttribute('placeholder', config.placeholder || '搜索文件名和内容');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', 'search-results');
    input.setAttribute('aria-expanded', state.expanded ? 'true' : 'false');
    if (state.expanded && activeId) input.setAttribute('aria-activedescendant', activeId);
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('spellcheck', 'false');
    input.setAttribute('maxlength', '100');
    input.value = state.query || '';
    field.appendChild(input);
    return field;
  }

  function buildOptionId(index) { return 'search-opt-' + (index + 1); }

  function buildGroup(group, query, state) {
    var wrap = el('div', 'search-group');
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', group.path);
    var header = el('a', 'search-item search-file');
    var headerId = buildOptionId(state.optionCount++);
    header.id = headerId;
    header.setAttribute('role', 'option');
    header.setAttribute('href', group.href);
    header.setAttribute('aria-label', '打开 ' + group.path);
    header.appendChild(icon('draft', 'search-file-icon'));
    var path = el('span', 'search-file-path');
    appendHighlighted(path, group.path, query);
    header.appendChild(path);
    if (group.lineCount > 0) {
      var count = el('span', 'search-file-count', group.lineCount + ' 行');
      count.setAttribute('aria-hidden', 'true');
      header.appendChild(count);
    }
    wrap.appendChild(header);
    var lines = group.lines || [];
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      var row = el('a', 'search-item search-line');
      var rowId = buildOptionId(state.optionCount++);
      row.id = rowId;
      row.setAttribute('role', 'option');
      row.setAttribute('href', line.href);
      row.setAttribute('aria-label', '打开 ' + group.path + ' 第 ' + line.line + ' 行');
      var no = el('span', 'search-line-no', String(line.line));
      no.setAttribute('aria-hidden', 'true');
      row.appendChild(no);
      var text = el('span', 'search-line-text');
      appendHighlighted(text, line.text, query);
      row.appendChild(text);
      wrap.appendChild(row);
    }
    if (group.lineCount > 3) {
      wrap.appendChild(el('p', 'search-more', config.moreLabel || '仅显示前 3 行'));
    }
    return wrap;
  }

  function buildList(entry) {
    var query = entry.query || '';
    var state = { optionCount: 0 };
    var list = el('div', 'search-list');
    list.setAttribute('role', 'presentation');
    var pathGroups = [];
    var contentGroups = [];
    var groups = entry.groups || [];
    for (var i = 0; i < groups.length; i += 1) {
      if (groups[i].pathMatch) pathGroups.push(groups[i]);
      else contentGroups.push(groups[i]);
    }
    function addSection(items) {
      if (!items.length) return;
      var section = el('div', 'search-section');
      section.setAttribute('role', 'presentation');
      for (var j = 0; j < items.length; j += 1) section.appendChild(buildGroup(items[j], query, state));
      list.appendChild(section);
    }
    addSection(pathGroups);
    addSection(contentGroups);
    var options = list.querySelectorAll('[role="option"]');
    var activeIndex = typeof entry.activeIndex === 'number' ? entry.activeIndex : 0;
    if (activeIndex < 0 || activeIndex >= options.length) activeIndex = 0;
    var activeId = options.length ? options[activeIndex].id : null;
    if (activeId) options[activeIndex].setAttribute('aria-selected', 'true');
    for (var k = 0; k < options.length; k += 1) {
      if (options[k].id !== activeId) options[k].setAttribute('aria-selected', 'false');
    }
    return { list: list, activeId: activeId };
  }

  function buildStateBlock(kind, entry) {
    if (kind === 'loading') {
      var loading = el('div', 'search-state search-state-loading');
      loading.setAttribute('role', 'status');
      loading.setAttribute('aria-live', 'polite');
      loading.appendChild(el('span', 'search-spinner'));
      loading.firstChild.setAttribute('aria-hidden', 'true');
      loading.appendChild(el('p', 'search-state-text', config.loadingLabel || '正在搜索…'));
      return loading;
    }
    if (kind === 'failure') {
      var failure = el('div', 'search-state search-state-error');
      failure.setAttribute('role', 'alert');
      var errorIcon = el('span', 'search-state-icon');
      errorIcon.setAttribute('aria-hidden', 'true');
      errorIcon.appendChild(icon('error'));
      failure.appendChild(errorIcon);
      failure.appendChild(el('p', 'search-state-text', config.failureLabel || '搜索失败，请重试。'));
      var retry = el('button', 'action primary search-retry');
      retry.type = 'button';
      retry.setAttribute('data-search-retry', '');
      retry.appendChild(icon('refresh'));
      retry.appendChild(document.createTextNode(config.retryLabel || '重试'));
      failure.appendChild(retry);
      return failure;
    }
    var noResults = kind === 'noResults' || kind === 'no-results';
    var block = el('div', 'search-state ' + (noResults ? 'search-state-no-results' : 'search-state-empty'));
    if (noResults) block.setAttribute('role', 'status');
    var stateIcon = el('span', 'search-state-icon');
    stateIcon.setAttribute('aria-hidden', 'true');
    stateIcon.appendChild(icon('search'));
    block.appendChild(stateIcon);
    block.appendChild(el('p', 'search-state-text', noResults ? (config.noResultsLabel || '没有找到匹配的文件或内容。') : (config.emptyLabel || '输入关键词，搜索文件名和文件内容。')));
    return block;
  }

  function buildOverlay(kind, entry) {
    var overlay = el('div', 'search-overlay');
    overlay.setAttribute('data-search-overlay', '');
    overlay.setAttribute('data-state', kind);
    var dialog = el('div', 'search-dialog');
    dialog.id = 'search-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'search-title');
    dialog.appendChild(buildHead());
    var results = el('div', 'search-results');
    var activeId = null;
    if (kind === 'results' || kind === 'partial') {
      var status = el('div', 'search-status');
      var summary = el('p', 'search-summary', entry.summary || '');
      summary.setAttribute('role', 'status');
      summary.setAttribute('aria-live', 'polite');
      status.appendChild(summary);
      if (entry.notice) {
        var notice = el('p', 'search-notice');
        notice.appendChild(icon('info'));
        notice.appendChild(el('span', 'search-notice-text', entry.notice));
        status.appendChild(notice);
      }
      results.appendChild(status);
      var built = buildList(entry);
      activeId = built.activeId;
      var listBody = el('div', 'search-body');
      listBody.id = 'search-results';
      listBody.setAttribute('role', 'listbox');
      listBody.setAttribute('aria-labelledby', 'search-title');
      listBody.appendChild(built.list);
      results.appendChild(listBody);
    } else {
      if (kind === 'loading') results.setAttribute('aria-busy', 'true');
      var body = el('div', 'search-body');
      body.id = 'search-results';
      body.appendChild(buildStateBlock(kind, entry));
      results.appendChild(body);
    }
    dialog.appendChild(buildField({ query: entry.query, expanded: kind === 'results' || kind === 'partial' }, activeId));
    dialog.appendChild(el('p', 'search-scope', config.scope || ''));
    dialog.appendChild(results);
    if (kind === 'results' || kind === 'partial') {
      dialog.appendChild(el('div', 'search-foot', config.keyboardHint || '↑↓ 选择 · Enter 打开 · Esc 关闭'));
    }
    overlay.appendChild(dialog);
    return overlay;
  }

  function dismiss() {
    var existing = document.querySelector('[data-search-overlay]');
    if (!existing) return;
    if (existing.parentNode) existing.parentNode.removeChild(existing);
    var trigger = document.getElementById('search-toggle');
    if (trigger) {
      trigger.setAttribute('aria-expanded', 'false');
      trigger.focus({ preventScroll: true });
    }
  }

  function mount(kind) {
    dismiss();
    var entry = states[kind] || {};
    var overlay = buildOverlay(kind, entry);
    document.body.appendChild(overlay);
    var trigger = document.getElementById('search-toggle');
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
    var input = overlay.querySelector('#search-input');
    if (input) input.focus({ preventScroll: true });
    return { state: kind, activeId: input ? input.getAttribute('aria-activedescendant') : null };
  }

  window.__searchProto = { mount: mount, dismiss: dismiss };
})();
