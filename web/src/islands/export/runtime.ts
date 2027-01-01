/** Inline copy and navigation runtime scripts embedded in exported HTML. */
import { COPY_FEEDBACK_MS } from '../../contracts/export-rules';
import EXPORT_COPY_RUNTIME from '../../contracts/export-copy-runtime.txt';
import { DATA_ATTRS, DOM_SELECTORS, attrSelector } from '../../contracts/dom';

const ROOT_MARKDOWN_SELECTOR = attrSelector(DATA_ATTRS.miradorMarkdown) + ' ' + DOM_SELECTORS.markdownBody;

export const EXPORT_COPY_SCRIPT = `<script>${EXPORT_COPY_RUNTIME.replace(/__MIRADOR_COPY_FEEDBACK_MS__/g, String(COPY_FEEDBACK_MS))}</script>`;
export const EXPORT_NAVIGATION_SCRIPT = `(function () {
  document.documentElement.classList.remove('no-export-js');
  var rootMarkdown = document.querySelector('${ROOT_MARKDOWN_SELECTOR}');
  if (rootMarkdown) {
    for (var rp = 0; rp < __MIRADOR_PAGES_LIST.length; rp += 1) {
      if (__MIRADOR_PAGES_LIST[rp].id === 1 && !__MIRADOR_PAGES_LIST[rp].html) {
        __MIRADOR_PAGES_LIST[rp].html = rootMarkdown.outerHTML;
      }
    }
  }
  var PAGES = {};
  for (var p = 0; p < __MIRADOR_PAGES_LIST.length; p += 1) {
    PAGES[String(__MIRADOR_PAGES_LIST[p].id)] = __MIRADOR_PAGES_LIST[p];
  }
  var currentPage = 1;
  var currentKind = 'markdown';
  function copyAttributes(target, source) {
    while (target.attributes.length) target.removeAttribute(target.attributes[0].name);
    for (var i = 0; i < source.length; i += 1) {
      var attr = source[i];
      var name = attr.name !== undefined ? attr.name : attr[0];
      var value = attr.value !== undefined ? attr.value : attr[1];
      target.setAttribute(name, value);
    }
  }
  function attrPairs(element) {
    var pairs = [];
    for (var i = 0; i < element.attributes.length; i += 1) {
      pairs.push([element.attributes[i].name, element.attributes[i].value]);
    }
    return pairs;
  }
  function cloneAttributes(target, sourceElement) {
    while (target.attributes.length) target.removeAttribute(target.attributes[0].name);
    for (var i = 0; i < sourceElement.attributes.length; i += 1) {
      target.setAttribute(sourceElement.attributes[i].name, sourceElement.attributes[i].value);
    }
  }
  var initialHtmlAttrs = attrPairs(document.documentElement);
  var initialBodyAttrs = attrPairs(document.body);
  var initialHeadNodes = [];
  for (var h = 0; h < document.head.childNodes.length; h += 1) {
    initialHeadNodes.push(document.head.childNodes[h].cloneNode(true));
  }
  function mountNode(parent, source) {
    if (source.nodeType === 3 || source.nodeType === 8) {
      parent.appendChild(source.cloneNode(false));
      return;
    }
    if (source.nodeType !== 1) return;
    var tag = source.tagName.toUpperCase();
    if (tag === 'SCRIPT') {
      var script = document.createElement('script');
      for (var a = 0; a < source.attributes.length; a += 1) {
        script.setAttribute(source.attributes[a].name, source.attributes[a].value);
      }
      script.textContent = source.textContent || '';
      parent.appendChild(script);
      return;
    }
    if (tag === 'TEMPLATE') {
      parent.appendChild(source.cloneNode(true));
      return;
    }
    var clone = source.cloneNode(false);
    parent.appendChild(clone);
    var children = source.childNodes;
    for (var c = 0; c < children.length; c += 1) mountNode(clone, children[c]);
  }
  function mountChildren(parent, nodes) {
    for (var i = 0; i < nodes.length; i += 1) mountNode(parent, nodes[i]);
  }
  function scrollToAnchor(anchor) {
    if (!anchor) {
      window.scrollTo(0, 0);
      return;
    }
    var target = document.getElementById(anchor);
    if (!target) {
      try { target = document.getElementById(decodeURIComponent(anchor)); } catch (error) { target = null; }
    }
    if (target && typeof target.scrollIntoView === 'function') target.scrollIntoView();
    else window.scrollTo(0, 0);
  }
  function parseRoute(hash) {
    var raw = hash || '';
    if (raw.charAt(0) === '#') raw = raw.slice(1);
    if (!raw || raw.charAt(0) !== 'p') return null;
    var rest = raw.slice(1);
    var dash = rest.indexOf('-');
    var digits = dash >= 0 ? rest.slice(0, dash) : rest;
    if (!digits) return null;
    for (var i = 0; i < digits.length; i += 1) {
      var code = digits.charCodeAt(i);
      if (code < 48 || code > 57) return null;
    }
    var anchor = dash >= 0 ? rest.slice(dash + 1) : '';
    if (anchor) {
      try { anchor = decodeURIComponent(anchor); } catch (error) {}
    }
    return { id: Number(digits), anchor: anchor };
  }
  function showMarkdown(page, anchor) {
    copyAttributes(document.documentElement, initialHtmlAttrs);
    copyAttributes(document.body, initialBodyAttrs);
    document.head.textContent = '';
    document.body.textContent = '';
    for (var i = 0; i < initialHeadNodes.length; i += 1) {
      document.head.appendChild(initialHeadNodes[i].cloneNode(true));
    }
    document.documentElement.classList.remove('no-export-js');
    var wrapper = document.createElement('div');
    wrapper.className = 'doc-prose';
    wrapper.setAttribute('${DATA_ATTRS.miradorMarkdown}', '1');
    var parsed = new DOMParser().parseFromString(page.html, 'text/html');
    mountChildren(wrapper, parsed.body.childNodes);
    document.body.appendChild(wrapper);
    currentPage = page.id;
    currentKind = 'markdown';
    try { document.dispatchEvent(new Event('DOMContentLoaded')); } catch (error) {}
    scrollToAnchor(anchor);
  }
  function showHtml(page, anchor) {
    var parsed = new DOMParser().parseFromString(page.html, 'text/html');
    cloneAttributes(document.documentElement, parsed.documentElement);
    document.head.textContent = '';
    document.body.textContent = '';
    cloneAttributes(document.body, parsed.body);
    mountChildren(document.head, parsed.head.childNodes);
    mountChildren(document.body, parsed.body.childNodes);
    currentPage = page.id;
    currentKind = 'html';
    try {
      document.dispatchEvent(new Event('DOMContentLoaded'));
      var loadEvent = document.createEvent('Event');
      loadEvent.initEvent('load', false, false);
      window.dispatchEvent(loadEvent);
    } catch (error) {}
    scrollToAnchor(anchor);
  }
  function renderPage(id, anchor) {
    var page = PAGES[String(id)];
    if (!page) return false;
    if (currentPage === id && currentKind === page.kind) {
      scrollToAnchor(anchor);
      return true;
    }
    if (page.kind === 'html') showHtml(page, anchor);
    else showMarkdown(page, anchor);
    return true;
  }
  function syncFromHash() {
    var route = parseRoute(window.location.hash);
    if (route) {
      renderPage(route.id, route.anchor);
    } else if (!window.location.hash || window.location.hash === '#') {
      renderPage(1, '');
    }
  }
  window.addEventListener('hashchange', syncFromHash);
  var initialRoute = parseRoute(window.location.hash);
  if (initialRoute) {
    if (initialRoute.id === 1) {
      currentPage = 1;
      currentKind = 'markdown';
      scrollToAnchor(initialRoute.anchor);
    } else {
      renderPage(initialRoute.id, initialRoute.anchor);
    }
  }
})();`;

export function exportRuntimeScript(pages: unknown[]): string {
  const json = JSON.stringify(pages)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const copyBody = EXPORT_COPY_SCRIPT.replace(/^<script>/, '').replace(/<\/script>$/, '');
  return `<script>var __MIRADOR_PAGES_LIST = ${json};\n${EXPORT_NAVIGATION_SCRIPT}\n${copyBody}</script>`;
}