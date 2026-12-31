/* BRW-10 全局搜索分页：实现前原型的拟议分页层（不是已上线代码）。
   在真实搜索浮层 DOM 上做三件事：
   1) 用拟议分页摘要替换当前摘要并移除旧的「部分结果」提示条（退休文案）；
   2) 在 .gs-results 内、.gs-body（role=listbox 的滚动容器）之后注入固定 footer .gs-more-wrap，
      加载区不在 listbox 内，也不随列表滚动；
   3) 复用/驱动加载区状态：more / loading / error / end，演示摘要、aria-busy、焦点与按钮状态。
   不连真实分页接口；第 2 页数据由 build.mjs 以真实 /_search?q=续页 取回后传入。 */
(function () {
  'use strict';
  var config = window.__GS_PROTO_CONFIG__ || {};
  var copy = config.copy || {};
  var query = config.query || '';
  var loadingButtonMode = config.loadingButton || 'disabled';
  var state = { loaded: 0, patched: false, appended: false, hadFocus: false };
  var nextOptionNumber = 1;

  function fmt(template, n) {
    return String(template).replace('{n}', String(n));
  }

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

  function appendHighlighted(parent, text, needle) {
    var source = String(text == null ? '' : text);
    var q = String(needle == null ? '' : needle);
    if (!q) {
      parent.appendChild(document.createTextNode(source));
      return;
    }
    var lowerSource = source.toLowerCase();
    var lowerQuery = q.toLowerCase();
    var cursor = 0;
    while (cursor < source.length) {
      var found = lowerSource.indexOf(lowerQuery, cursor);
      if (found < 0) break;
      if (found > cursor) parent.appendChild(document.createTextNode(source.slice(cursor, found)));
      var mark = document.createElement('mark');
      mark.textContent = source.slice(found, found + q.length);
      parent.appendChild(mark);
      cursor = found + q.length;
    }
    if (cursor < source.length) parent.appendChild(document.createTextNode(source.slice(cursor)));
  }

  function makeOption(href, label, className) {
    var link = el('a', className);
    link.id = 'gs-opt-' + (nextOptionNumber++);
    link.setAttribute('role', 'option');
    link.setAttribute('href', href);
    link.setAttribute('aria-label', label);
    link.setAttribute('aria-selected', 'false');
    link.setAttribute('data-loading-scene', 'generic');
    return link;
  }

  function buildGroup(item) {
    var group = el('div', 'gs-group');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', item.path);
    var header = makeOption(item.href, '打开 ' + item.path, 'gs-item gs-file');
    header.appendChild(icon('draft', 'gs-file-icon'));
    var path = el('span', 'gs-file-path');
    appendHighlighted(path, item.path, query);
    header.appendChild(path);
    if (item.lineCount > 0) {
      var count = el('span', 'gs-file-count', item.lineCount + ' 行');
      count.setAttribute('aria-hidden', 'true');
      header.appendChild(count);
    }
    group.appendChild(header);
    var lines = item.lines || [];
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      var row = makeOption(line.href, '打开 ' + item.path + ' 第 ' + line.line + ' 行', 'gs-item gs-line');
      var number = el('span', 'gs-line-no', String(line.line));
      number.setAttribute('aria-hidden', 'true');
      row.appendChild(number);
      var text = el('span', 'gs-line-text');
      appendHighlighted(text, line.text, query);
      row.appendChild(text);
      group.appendChild(row);
    }
    if (item.lineCount > 3) group.appendChild(el('p', 'gs-more', copy.moreLine || '仅显示前 3 行'));
    return group;
  }

  // 按 pathMatch 追加到对应 section，保持服务端「路径命中在前、内容命中在后」的全局顺序。
  function appendPageItems(items) {
    var list = document.querySelector('.gs-body .gs-list');
    var pathSection = list.querySelector('.gs-section[data-gs-section="path"]');
    var contentSection = list.querySelector('.gs-section[data-gs-section="content"]');
    if (!contentSection) {
      contentSection = el('div', 'gs-section');
      contentSection.setAttribute('role', 'presentation');
      contentSection.setAttribute('data-gs-section', 'content');
      list.appendChild(contentSection);
    }
    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      var group = buildGroup(item);
      if (item.pathMatch) {
        if (!pathSection) {
          pathSection = el('div', 'gs-section');
          pathSection.setAttribute('role', 'presentation');
          pathSection.setAttribute('data-gs-section', 'path');
          list.insertBefore(pathSection, list.firstChild);
        }
        pathSection.appendChild(group);
      } else {
        contentSection.appendChild(group);
      }
    }
    state.appended = true;
  }

  // 加载区是 .gs-results 的固定 footer：位于 .gs-body（listbox 滚动容器）之后，
  // 与 .gs-foot 同级顺序在后；复用实现中的 .gs-more-wrap / [data-gs-more] / [data-gs-more-status] 钩子。
  function ensureFooter(results) {
    var body = results.querySelector('.gs-body');
    var wrap = results.querySelector('.gs-more-wrap');
    if (!wrap) {
      wrap = el('div', 'gs-more-wrap');
      wrap.hidden = true;
      results.appendChild(wrap);
    }
    if (body && body.nextSibling !== wrap) results.insertBefore(wrap, body.nextSibling);
    var status = wrap.querySelector('.gs-more-status');
    if (!status) {
      status = el('span', 'gs-more-status');
      status.setAttribute('data-gs-more-status', '');
      wrap.insertBefore(status, wrap.firstChild);
    }
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    var btn = wrap.querySelector('[data-gs-more]');
    if (!btn) {
      btn = el('button', 'action gs-more-btn', copy.loadMore || '加载更多');
      btn.type = 'button';
      btn.setAttribute('data-gs-more', '');
      wrap.appendChild(btn);
    }
    return { wrap: wrap, status: status, btn: btn, body: body };
  }

  function footerMode(mode) {
    var results = document.querySelector('.gs-results');
    var parts = ensureFooter(results);
    var wrap = parts.wrap;
    var status = parts.status;
    var btn = parts.btn;
    var body = parts.body;
    wrap.setAttribute('data-gs-more-state', mode);
    status.textContent = '';
    btn.textContent = '';
    btn.removeAttribute('aria-disabled');
    if (mode === 'none') {
      wrap.hidden = true;
      status.hidden = true;
      btn.hidden = true;
      btn.disabled = false;
      if (body) body.removeAttribute('aria-busy');
      return;
    }
    wrap.hidden = false;
    if (mode === 'more') {
      status.hidden = true;
      btn.hidden = false;
      btn.disabled = false;
      btn.textContent = copy.loadMore || '加载更多';
      if (body) body.removeAttribute('aria-busy');
    } else if (mode === 'loading') {
      status.hidden = false;
      var spinner = el('span', 'gs-spinner gs-more-spinner');
      spinner.setAttribute('aria-hidden', 'true');
      status.appendChild(spinner);
      status.appendChild(el('span', 'gs-more-text', copy.loadingMore || '正在加载更多…'));
      btn.disabled = true;
      btn.textContent = copy.loadMore || '加载更多';
      btn.hidden = loadingButtonMode === 'hidden';
      if (body) body.setAttribute('aria-busy', 'true');
    } else if (mode === 'error') {
      status.hidden = false;
      var errorIcon = icon('error', 'gs-more-icon');
      status.appendChild(errorIcon);
      status.appendChild(el('span', 'gs-more-text', copy.loadError || '加载更多失败，请重试'));
      btn.hidden = false;
      btn.disabled = false;
      btn.textContent = copy.retry || '重试';
      if (body) body.removeAttribute('aria-busy');
    }
  }

  function scrollBottom() {
    var body = document.querySelector('.gs-body');
    body.scrollTop = body.scrollHeight;
    return {
      scrollTop: Math.round(body.scrollTop),
      scrollHeight: body.scrollHeight,
      clientHeight: body.clientHeight,
      distanceToBottom: Math.round(body.scrollHeight - body.scrollTop - body.clientHeight),
    };
  }

  function patchBase() {
    var results = document.querySelector('.gs-results');
    var body = results.querySelector('.gs-body');
    // 原型层接管滚动：克隆 .gs-body 去掉真实实现的 scroll 监听，避免截图滚动时触发真实分页请求，
    // 保证 more / loading / error / end 状态由本层按拟议设计稳定演示（真实实现仍由实现侧测试覆盖）。
    var freshBody = body.cloneNode(true);
    body.parentNode.replaceChild(freshBody, body);
    body = freshBody;
    var list = body.querySelector('.gs-list');
    var summary = results.querySelector('.gs-summary');
    var notice = results.querySelector('.gs-notice');
    if (notice && notice.parentNode) notice.parentNode.removeChild(notice);
    var sections = list.querySelectorAll('.gs-section');
    if (sections.length === 1) {
      sections[0].setAttribute('data-gs-section', 'content');
    } else if (sections.length >= 2) {
      sections[0].setAttribute('data-gs-section', 'path');
      sections[sections.length - 1].setAttribute('data-gs-section', 'content');
    }
    nextOptionNumber = list.querySelectorAll('[role="option"]').length + 1;
    body.removeAttribute('aria-busy');
    results.setAttribute('data-state', 'results');
    results.setAttribute('data-gs-has-more', 'true');
    state.loaded = list.querySelectorAll('.gs-group').length;
    summary.textContent = fmt(copy.summaryDisplayed || '已显示 {n} 个文件', state.loaded);
    ensureFooter(results);
    footerMode('more');
    state.patched = true;
    state.hadFocus = false;
    return {
      loaded: state.loaded,
      nextOptionNumber: nextOptionNumber,
      footerInsideBody: body.contains(results.querySelector('.gs-more-wrap')),
      summary: summary.textContent,
    };
  }

  function setState(kind, items) {
    if (!state.patched) throw new Error('prototype base not patched');
    var results = document.querySelector('.gs-results');
    var body = results.querySelector('.gs-body');
    var list = body.querySelector('.gs-list');
    var wrap = results.querySelector('.gs-more-wrap');
    var summary = results.querySelector('.gs-summary');
    var input = document.getElementById('gs-input');
    results.setAttribute('data-state', 'results');
    if (kind === 'more') {
      state.loaded = list.querySelectorAll('.gs-group').length;
      results.setAttribute('data-gs-has-more', 'true');
      summary.textContent = fmt(copy.summaryDisplayed || '已显示 {n} 个文件', state.loaded);
      body.removeAttribute('aria-busy');
      footerMode('more');
      if (input) input.setAttribute('aria-expanded', 'true');
      return scrollBottom();
    }
    if (kind === 'loading') {
      var hadFocus = Boolean(wrap && document.activeElement && wrap.contains(document.activeElement));
      state.hadFocus = hadFocus;
      if (hadFocus && input) input.focus({ preventScroll: true });
      summary.textContent = fmt(copy.summaryDisplayed || '已显示 {n} 个文件', state.loaded);
      results.setAttribute('data-gs-has-more', 'true');
      footerMode('loading');
      return { kind: kind, hadFocus: hadFocus, loaded: state.loaded };
    }
    if (kind === 'error') {
      summary.textContent = fmt(copy.summaryDisplayed || '已显示 {n} 个文件', state.loaded);
      results.setAttribute('data-gs-has-more', 'true');
      footerMode('error');
      if (state.hadFocus) {
        var retry = results.querySelector('[data-gs-more]');
        if (retry) retry.focus({ preventScroll: true });
      }
      state.hadFocus = false;
      return { kind: kind, loaded: state.loaded };
    }
    if (kind === 'end') {
      var active = document.activeElement;
      var focusWasInLoadArea = Boolean(wrap && active && wrap.contains(active));
      var before = {
        scrollTop: Math.round(body.scrollTop),
        scrollHeight: body.scrollHeight,
        options: list.querySelectorAll('[role="option"]').length,
        selectedId: input.getAttribute('aria-activedescendant'),
        selectedLabel: (function () {
          var selected = document.querySelector('.gs-body [role="option"][aria-selected="true"]');
          return selected ? selected.getAttribute('aria-label') : null;
        })(),
      };
      if (items && items.length && !state.appended) appendPageItems(items);
      var loaded = list.querySelectorAll('.gs-group').length;
      state.loaded = loaded;
      var afterAppend = {
        scrollTop: Math.round(body.scrollTop),
        scrollHeight: body.scrollHeight,
        options: list.querySelectorAll('[role="option"]').length,
      };
      results.setAttribute('data-gs-has-more', 'false');
      summary.textContent = fmt(copy.summaryAll || '已显示全部 {n} 个文件', loaded);
      footerMode('none');
      if (focusWasInLoadArea && input) input.focus({ preventScroll: true });
      if (input) input.setAttribute('aria-expanded', 'true');
      body.scrollTop = body.scrollHeight;
      return {
        loaded: loaded,
        before: before,
        afterAppend: afterAppend,
        focusWasInLoadArea: focusWasInLoadArea,
        activeAfter: document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : null,
        scrollTopAfter: Math.round(body.scrollTop),
        scrollHeightAfter: body.scrollHeight,
      };
    }
    throw new Error('unknown prototype state: ' + kind);
  }

  window.__gsProto = {
    patchBase: patchBase,
    setState: setState,
    scrollBottom: scrollBottom,
    state: state,
  };
})();