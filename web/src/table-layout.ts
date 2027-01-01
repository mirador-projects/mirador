/// Markdown 表格列宽规则（预览、离线 HTML、离线包和图片导出共用）。
///
/// - 唯一换行阈值：一列单行内容宽度超过 `WRAP_LIMIT` 就视为长列。
/// - 列宽保底：任何列不低于 `MIN_COL`，避免短列被压得太窄。
/// - 短列按内容宽度保持窄；长列分剩余宽度，仍放不下时在列内换行。
/// - 表格能放进正文时铺满正文；所有列按最短宽度排完仍超宽时才横向滚动。

export const TABLE_MIN_COL_PX = 96;
export const TABLE_WRAP_LIMIT_PX = 320;

import {
  DOM_SELECTORS,
  MARKDOWN_BODY_SELECTOR,
  TABLE_GENERATED_COLS_ATTR,
  TABLE_LAYOUT_ATTR,
  TABLE_NOWRAP_ATTR,
} from './contracts/dom';

interface TablePlan {
  widths: number[];
  long: boolean[];
  tableWidth: number;
}

let installed = false;
let scheduled = false;
let resizeObserver: ResizeObserver | null = null;
const observedArticles = new WeakSet<Element>();

function roundPx(value: number): number {
  return Math.round(value * 100) / 100;
}

function ensureTableWrap(table: HTMLTableElement): HTMLElement | null {
  const parent = table.parentElement;
  if (!parent) return null;
  if (parent.classList.contains('table-scroll')) return parent;
  const wrap = document.createElement('div');
  wrap.className = 'table-scroll';
  parent.insertBefore(wrap, table);
  wrap.appendChild(table);
  return wrap;
}

function isComplexTable(table: HTMLTableElement): boolean {
  for (const child of Array.from(table.children)) {
    if (child.tagName === 'COLGROUP' && !child.hasAttribute(TABLE_GENERATED_COLS_ATTR)) return true;
  }
  const rows = Array.from(table.rows);
  const first = rows[0];
  if (!first || first.cells.length === 0) return true;
  const count = first.cells.length;
  for (const row of rows) {
    if (row.cells.length !== count) return true;
    for (const cell of Array.from(row.cells)) {
      if (cell.colSpan > 1 || cell.rowSpan > 1) return true;
    }
  }
  return false;
}

function clearTableLayout(table: HTMLTableElement): void {
  table.querySelectorAll(':scope > colgroup[' + TABLE_GENERATED_COLS_ATTR + ']').forEach((node) => node.remove());
  table.removeAttribute(TABLE_LAYOUT_ATTR);
  table.style.removeProperty('width');
  table.querySelectorAll<HTMLElement>('th,td').forEach((cell) => {
    cell.removeAttribute(TABLE_NOWRAP_ATTR);
  });
}

/// 在离屏副本里把表格按“单行不换行”量一遍，得到每列的自然宽度。
function measureNaturalWidths(table: HTMLTableElement): number[] | null {
  const clone = table.cloneNode(true) as HTMLTableElement;
  clone.querySelectorAll(':scope > colgroup[' + TABLE_GENERATED_COLS_ATTR + ']').forEach((node) => node.remove());
  clone.removeAttribute(TABLE_LAYOUT_ATTR);
  clone.removeAttribute('style');
  clone.style.display = 'table';
  clone.style.tableLayout = 'auto';
  clone.style.width = 'max-content';
  clone.style.minWidth = '0';
  clone.style.maxWidth = 'none';
  clone.style.margin = '0';
  clone.querySelectorAll<HTMLElement>('th,td').forEach((cell) => {
    cell.removeAttribute(TABLE_NOWRAP_ATTR);
    cell.style.whiteSpace = 'nowrap';
  });
  const host = document.createElement('div');
  host.className = 'markdown-body';
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-100000px;top:0;visibility:hidden;pointer-events:none;width:max-content;max-width:none;padding:0;margin:0;';
  host.appendChild(clone);
  document.body.appendChild(host);
  try {
    const firstRow = clone.rows[0];
    if (!firstRow) return null;
    return Array.from(firstRow.cells).map((cell) => Math.ceil(cell.getBoundingClientRect().width));
  } finally {
    host.remove();
  }
}

function computeTablePlan(natural: number[], available: number): TablePlan {
  const long = natural.map((width) => width > TABLE_WRAP_LIMIT_PX);
  const widths = natural.map((width, index) => (
    long[index] ? TABLE_MIN_COL_PX : Math.max(TABLE_MIN_COL_PX, width)
  ));
  const longCount = long.filter(Boolean).length;
  if (longCount === 0) {
    const sum = widths.reduce((total, width) => total + width, 0);
    if (sum <= available) {
      const extra = (available - sum) / widths.length;
      return { widths: widths.map((width) => width + extra), long, tableWidth: available };
    }
    return { widths, long, tableWidth: sum };
  }
  const shortTotal = widths.reduce((total, width, index) => total + (long[index] ? 0 : width), 0);
  const remaining = available - shortTotal;
  if (remaining >= longCount * TABLE_MIN_COL_PX) {
    const share = remaining / longCount;
    return {
      widths: widths.map((width, index) => (long[index] ? share : width)),
      long,
      tableWidth: available,
    };
  }
  return {
    widths: widths.map((width, index) => (long[index] ? TABLE_MIN_COL_PX : width)),
    long,
    tableWidth: shortTotal + longCount * TABLE_MIN_COL_PX,
  };
}

function applyTablePlan(table: HTMLTableElement, plan: TablePlan): void {
  const colgroup = document.createElement('colgroup');
  colgroup.setAttribute(TABLE_GENERATED_COLS_ATTR, '1');
  plan.widths.forEach((width) => {
    const col = document.createElement('col');
    col.style.width = `${roundPx(width)}px`;
    colgroup.appendChild(col);
  });
  const section = table.querySelector(':scope > thead, :scope > tbody, :scope > tfoot');
  table.insertBefore(colgroup, section ?? null);
  table.setAttribute(TABLE_LAYOUT_ATTR, '1');
  table.style.width = `${roundPx(plan.tableWidth)}px`;
  for (const row of Array.from(table.rows)) {
    for (const cell of Array.from(row.cells)) {
      const index = cell.cellIndex;
      if (index >= 0 && !plan.long[index]) cell.setAttribute(TABLE_NOWRAP_ATTR, '1');
      else cell.removeAttribute(TABLE_NOWRAP_ATTR);
    }
  }
}

function layoutTable(table: HTMLTableElement): void {
  const wrap = ensureTableWrap(table);
  if (!wrap) return;
  if (isComplexTable(table)) {
    clearTableLayout(table);
    return;
  }
  const available = wrap.getBoundingClientRect().width;
  if (available <= 0) return;
  clearTableLayout(table);
  const natural = measureNaturalWidths(table);
  if (!natural || natural.length === 0) return;
  applyTablePlan(table, computeTablePlan(natural, available));
}

/// PNG 是静态图片，没有横向滚动条：表格比正文宽时把外层展开到表格宽度，
/// 返回画布需要的总宽度（含正文左右内边距），让整张表完整显示。
export function expandTablesForImage(root: HTMLElement, baseWidth: number): number {
  const style = getComputedStyle(root);
  const paddingLeft = parseFloat(style.paddingLeft) || 0;
  const paddingRight = parseFloat(style.paddingRight) || 0;
  let width = baseWidth;
  for (const wrap of Array.from(root.querySelectorAll<HTMLElement>(DOM_SELECTORS.tableScroll))) {
    const table = wrap.querySelector<HTMLTableElement>(':scope > table');
    if (!table) continue;
    const contentWidth = wrap.getBoundingClientRect().width;
    const tableWidth = Math.ceil(Math.max(table.getBoundingClientRect().width, wrap.scrollWidth));
    if (tableWidth > contentWidth + 1) {
      wrap.style.width = `${tableWidth}px`;
      wrap.style.maxWidth = 'none';
      wrap.style.overflow = 'visible';
    }
    width = Math.max(width, tableWidth + paddingLeft + paddingRight);
  }
  return width;
}

function ensureResizeObserver(article: Element): void {
  if (!resizeObserver || observedArticles.has(article)) return;
  observedArticles.add(article);
  resizeObserver.observe(article);
}

/// 给当前文档（或指定根节点）里的所有 Markdown 表格重新算一次列宽。
export function layoutMarkdownTables(root: ParentNode = document): void {
  const articles: Element[] = [];
  if (root instanceof Element && root.matches(MARKDOWN_BODY_SELECTOR)) articles.push(root);
  else articles.push(...Array.from(root.querySelectorAll(MARKDOWN_BODY_SELECTOR)));
  for (const article of articles) {
    ensureResizeObserver(article);
    const tables = Array.from(article.querySelectorAll<HTMLTableElement>('table'));
    for (const table of tables) {
      if (table.parentElement?.closest('table')) continue;
      layoutTable(table);
    }
  }
}

function scheduleLayout(): void {
  if (scheduled) return;
  scheduled = true;
  const run = (): void => {
    scheduled = false;
    layoutMarkdownTables();
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
  else window.setTimeout(run, 0);
}

/// 安装一次监听；预览、离线 HTML、离线包和单文件导出都调用同一个入口。
export function installTableLayout(): void {
  if (installed) {
    if (document.readyState !== 'loading') layoutMarkdownTables();
    return;
  }
  installed = true;
  if (typeof ResizeObserver !== 'undefined') resizeObserver = new ResizeObserver(scheduleLayout);
  document.addEventListener('DOMContentLoaded', () => layoutMarkdownTables());
  window.addEventListener('load', scheduleLayout);
  window.addEventListener('resize', scheduleLayout);
  window.addEventListener('hashchange', scheduleLayout);
  document.addEventListener('load', (event) => {
    const target = event.target;
    if (target instanceof HTMLImageElement && target.closest(MARKDOWN_BODY_SELECTOR)) scheduleLayout();
  }, true);
  if (document.fonts?.ready) {
    document.fonts.ready.then(() => scheduleLayout()).catch(() => undefined);
  }
  if (document.readyState !== 'loading') layoutMarkdownTables();
}