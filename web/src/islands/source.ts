import { whenHljsReady } from "../utils";
import { formatInWorker, formatOnServer, type FormatAttempt, type FormatFailureInfo } from "../format";
import { conservativeFormat } from "../format/conservative";
import { preservesContent } from "../format/content";
import { showLoading, type LoadingHandle } from "../ui/loading";
import { SOURCE_FORMAT_CHANGE_EVENT } from "./island-events";
import { initSoftWrap } from "./source-softwrap";
import {
  highlightFormatted,
  highlightSmallSource,
  lazyHighlightChunks,
  mountChunkedSource,
  mountSmallLineTarget,
} from "./source-highlight";
import type { IslandCleanup } from "../types";
import { HIGHLIGHT_SKIP_CHARS } from "../ui/limits";

const CHUNK_MARGIN = 1500;
const MAX_HIGHLIGHT_CHARS = HIGHLIGHT_SKIP_CHARS;

function sourceText(source: HTMLElement): string {
  const chunks = source.querySelectorAll<HTMLElement>(
    ".source-chunk .code code",
  );
  const text = chunks.length
    ? Array.from(chunks)
        .map((code) => code.textContent || "")
        .join("")
    : source.querySelector<HTMLElement>(".source .code code")?.textContent ||
      "";
  // 服务端渲染每个 split('\n') 片段后都追加了 '\n'（含末尾空段），所以 DOM 里的
  // textContent 恒为「原文 + 一个换行」。格式化前去掉这个渲染换行，否则
  // properties 末尾空行、YAML 块标量后的空行会被当作原文内容参与格式化。
  return text.endsWith("\n") ? text.slice(0, -1) : text;
}

const FORMAT_OVERLAY_DELAY = 180;
const FORMAT_CHUNK_LINES = 500;
const FORMAT_LARGE_CHARS = 256 * 1024;
const FORMAT_LARGE_LINES = 5000;

function buildLargeFormattedView(
  source: HTMLElement,
  lines: string[],
  codeClass: string,
): { view: HTMLElement; cleanup: () => void } {
  const view = document.createElement("div");
  view.className = "source-wrap source-format-view source-chunked";
  view.dataset.sourceFormatView = "1";
  const digits = String(lines.length).length;
  view.style.setProperty("--gutter-width", `calc(26px + ${digits}ch)`);
  const chunks: HTMLElement[] = [];
  for (let start = 0; start < lines.length; start += FORMAT_CHUNK_LINES) {
    const chunk = lines.slice(start, start + FORMAT_CHUNK_LINES);
    const section = document.createElement("section");
    section.className = "source-chunk";
    section.dataset.start = String(start + 1);
    section.dataset.rows = String(chunk.length);
    section.style.setProperty("--rows", String(chunk.length));
    const gutter = document.createElement("pre");
    gutter.className = "gutter";
    const numbers: string[] = [];
    for (let i = 0; i < chunk.length; i += 1)
      numbers.push(String(start + i + 1));
    gutter.textContent = numbers.join("\n");
    const pre = document.createElement("pre");
    pre.className = "code";
    const code = document.createElement("code");
    if (codeClass) code.className = codeClass;
    code.textContent = chunk.join("\n");
    pre.appendChild(code);
    section.appendChild(gutter);
    section.appendChild(pre);
    view.appendChild(section);
    chunks.push(section);
  }
  source.insertAdjacentElement("afterend", view);
  const cleanup = lazyHighlightChunks(
    view,
    chunks,
    CHUNK_MARGIN,
    MAX_HIGHLIGHT_CHARS,
  );
  return { view, cleanup };
}

function buildFormattedView(
  source: HTMLElement,
  formatted: string,
  codeClass: string,
): { view: HTMLElement; cleanup: (() => void) | null } {
  // Prettier 以单个结尾换行收尾；直接 split('\n') 会把它变成末尾多一行（行号、
  // 分块与复制文本都不一致）。显示前只去掉这一个结尾换行。
  const body = formatted.replace(/\r?\n$/, "");
  const lines = body.split("\n");
  if (
    formatted.length > FORMAT_LARGE_CHARS ||
    lines.length > FORMAT_LARGE_LINES
  ) {
    return buildLargeFormattedView(source, lines, codeClass);
  }
  const view = document.createElement("div");
  view.className = "source-wrap source-format-view";
  view.dataset.sourceFormatView = "1";
  const inner = document.createElement("div");
  inner.className = "source";
  const gutter = document.createElement("pre");
  gutter.className = "gutter";
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < lines.length; i += 1) {
    const line = i + 1;
    const anchor = document.createElement("a");
    anchor.id = `L${line}`;
    anchor.href = `#L${line}`;
    anchor.textContent = String(line);
    fragment.appendChild(anchor);
  }
  gutter.appendChild(fragment);
  const pre = document.createElement("pre");
  pre.className = "code";
  const code = document.createElement("code");
  if (codeClass) code.className = codeClass;
  code.textContent = lines.join("\n");
  pre.appendChild(code);
  inner.appendChild(gutter);
  inner.appendChild(pre);
  view.appendChild(inner);
  source.insertAdjacentElement("afterend", view);
  highlightFormatted(code);
  return { view, cleanup: null };
}

interface FormatCandidate {
  provider: string;
  engine: string;
  worker: string;
  language: string;
  filename: string;
}

function formatCandidates(
  source: HTMLElement,
  fallback: FormatCandidate,
): FormatCandidate[] {
  const raw = source.dataset.formatCandidates;
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const list = parsed.filter((item): item is FormatCandidate => {
          if (!item || typeof item !== "object") return false;
          const candidate = item as Record<string, unknown>;
          return (
            typeof candidate.provider === "string" &&
            typeof candidate.engine === "string" &&
            typeof candidate.worker === "string" &&
            typeof candidate.language === "string" &&
            typeof candidate.filename === "string"
          );
        });
        if (list.length > 0) return list;
      }
    } catch {
      // Fall back to the single-provider data attributes below.
    }
  }
  return fallback.provider ? [fallback] : [];
}

/** Format toggle on a source page: swap between the original and a
 * formatted view, keeping the loading overlay and content-preservation gate. */
class FormatController {
  private readonly source: HTMLElement;
  private readonly button: HTMLElement;
  private readonly label: Element | null;
  private readonly candidates: FormatCandidate[];
  private view: HTMLElement | null = null;
  private formatted: string | null = null;
  private busy = false;
  private overlay: LoadingHandle | null = null;
  private abort: AbortController | null = null;
  private cleanupHighlight: (() => void) | null = null;
  private originalAnchors: Array<{ element: HTMLElement; id: string }> = [];
  private failureDialog: HTMLDialogElement | null = null;
  private disposed = false;
  private startFrame = 0;
  private startTimer = 0;
  private focusTimer = 0;

  constructor(
    source: HTMLElement,
    button: HTMLElement,
    label: Element | null,
    candidates: FormatCandidate[],
  ) {
    this.source = source;
    this.button = button;
    this.label = label;
    this.candidates = candidates;
  }

  private finishOverlay(): void {
    this.overlay?.close();
    this.overlay = null;
  }

  private hideOriginalLineIds(): void {
    if (this.originalAnchors.length > 0) return;
    this.originalAnchors = Array.from(
      this.source.querySelectorAll<HTMLElement>('[id^="L"]'),
    ).map((element) => {
      const id = element.id;
      element.removeAttribute("id");
      return { element, id };
    });
  }

  private restoreOriginalLineIds(): void {
    for (const { element, id } of this.originalAnchors) {
      if (!element.id) element.id = id;
    }
    this.originalAnchors = [];
  }

  private notifyFormatChange(): void {
    document.dispatchEvent(new CustomEvent(SOURCE_FORMAT_CHANGE_EVENT));
  }

  private paint(active: boolean): void {
    const { button, label } = this;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
    button.dataset.tip = active ? "原文" : "格式化";
    button.setAttribute("aria-label", active ? "显示原文" : "临时格式化代码");
    if (label) label.textContent = active ? "原文" : "格式化";
  }

  private show(text: string): void {
    const source = this.source;
    const rawClass =
      source.querySelector<HTMLElement>(
        ".source .code code, .source-chunk .code code",
      )?.className || "";
    const codeClass = rawClass.replace(/\bhljs\b/g, "").trim();
    this.cleanupHighlight?.();
    source.hidden = true;
    this.hideOriginalLineIds();
    const built = buildFormattedView(source, text, codeClass);
    this.view = built.view;
    this.cleanupHighlight = built.cleanup;
    document.body.dataset.sourceFormatted = "1";
    this.paint(true);
    this.notifyFormatChange();
  }

  /** Run the candidates through the content-preservation gate. */
  private async requestFormat(signal: AbortSignal): Promise<FormatAttempt | null> {
    const text = sourceText(this.source);
    if (this.disposed || signal.aborted) return null;
    let contentRejected: FormatCandidate | null = null;
    let firstFailure: FormatFailureInfo | null = null;
    for (const candidate of this.candidates) {
      if (this.disposed || signal.aborted) return null;
      const result =
        candidate.engine === "system"
          ? await formatOnServer(
              text,
              candidate.provider,
              candidate.filename,
              signal,
            )
          : await formatInWorker(
              text,
              candidate.language,
              candidate.worker,
              signal,
            );
      if (this.disposed || signal.aborted) return null;
      if (!result.ok) {
        if ("cancelled" in result) return null;
        firstFailure ??= result.failure;
        continue;
      }
      // 所有候选（含系统工具）都过同一道内容保持门：只要改写了非空白内容就
      // 丢弃该候选，继续降级；绝不把改过注释/引号/分号的结果交给用户。
      if (preservesContent(text, result.text, candidate.language)) {
        return { ok: true, text: result.text };
      }
      contentRejected = candidate;
    }
    // 有候选产出但都改写了内容：用内容保持的保守排版兜底（其内部仍会校验，
    // 不通过时返回原文）。
    if (contentRejected != null) {
      return { ok: true, text: conservativeFormat(text, contentRejected.language) };
    }
    return {
      ok: false,
      failure:
        firstFailure ??
        {
          kind: "unknown",
          message: "格式化器没有返回结果。",
          hint: "可在设置页检查工具配置。",
        },
    };
  }

  private toggleOff(): void {
    this.cleanupHighlight?.();
    this.cleanupHighlight = null;
    this.view?.remove();
    this.view = null;
    this.source.hidden = false;
    this.restoreOriginalLineIds();
    delete document.body.dataset.sourceFormatted;
    this.finishOverlay();
    this.paint(false);
    this.notifyFormatChange();
  }

  private startFormat(): void {
    const { button, label } = this;
    this.busy = true;
    const abort = new AbortController();
    this.abort = abort;
    // Immediate active feedback stays synchronous; the shared loading card is
    // only shown if formatting is still running after a short delay, so tiny
    // files never flash an overlay.
    this.paint(true);
    button.setAttribute("aria-disabled", "true");
    button.dataset.tip = "格式化中…";
    if (label) label.textContent = "格式化中…";
    this.overlay = showLoading({
      scene: "format",
      message: "正在格式化…",
      delay: FORMAT_OVERLAY_DELAY,
      cancelLabel: "取消",
      onCancel: () => this.cancelFormat(),
    });
    this.startFrame = window.requestAnimationFrame(() => {
      this.startFrame = 0;
      this.startTimer = window.setTimeout(() => {
        this.startTimer = 0;
        void this.requestFormat(abort.signal).then((result) => {
          if (this.abort !== abort) return;
          this.abort = null;
          this.busy = false;
          if (this.disposed || !result) return;
          button.removeAttribute("aria-disabled");
          this.finishOverlay();
          if (!result.ok) {
            this.paint(false);
            if (!("cancelled" in result)) this.showFailure(result.failure);
            return;
          }
          this.formatted = result.text;
          this.show(result.text);
        });
      }, 0);
    });
  }

  /** User cancelled formatting: drop the worker/request and restore silently. */
  private cancelFormat(): void {
    const abort = this.abort;
    if (!abort) {
      this.finishOverlay();
      return;
    }
    this.abort = null;
    abort.abort();
    this.busy = false;
    this.button.removeAttribute("aria-disabled");
    this.paint(false);
    this.finishOverlay();
  }

  /** Short failure dialog: message as subtitle, with no body copy. */
  private showFailure(failure: FormatFailureInfo): void {
    this.failureDialog?.remove();
    const text = sourceText(this.source);
    const language = this.candidates[0]?.language || "";
    const conservative = conservativeFormat(text, language);
    const canConservative = conservative !== text;
    const dialog = document.createElement("dialog");
    dialog.className = "format-failure-dialog";
    dialog.id = "format-failure-dialog";
    dialog.setAttribute("aria-labelledby", "format-failure-title");
    dialog.innerHTML =
      '<div class="format-failure-form">' +
      '<div class="format-failure-head">' +
      '<span class="format-failure-icon" aria-hidden="true"><span class="icon material-symbols-rounded" data-icon="error"></span></span>' +
      '<div class="format-failure-heading">' +
      '<h2 class="format-failure-title" id="format-failure-title">格式化未完成</h2>' +
      '<p class="format-failure-desc" id="format-failure-desc"></p>' +
      "</div></div>" +
      '<div class="format-failure-actions">' +
      '<button type="button" class="action" data-format-failure="keep">确定</button>' +
      (canConservative
        ? '<button type="button" class="action primary" data-format-failure="conservative">简单格式化</button>'
        : "") +
      "</div></div>";
    dialog.querySelector("#format-failure-desc")!.textContent = failure.message;
    dialog.addEventListener("close", () => {
      if (this.failureDialog === dialog) this.failureDialog = null;
      dialog.remove();
      if (this.disposed) return;
      // The browser's native dialog close restores focus after this event;
      // defer once so the trigger wins that handoff.
      this.focusTimer = window.setTimeout(() => {
        if (!this.disposed && this.button.isConnected) this.button.focus();
      }, 0);
    });
    dialog.querySelector('[data-format-failure="keep"]')?.addEventListener("click", () => {
      dialog.close();
    });
    dialog.querySelector('[data-format-failure="conservative"]')?.addEventListener("click", () => {
      dialog.close();
      this.formatted = conservative;
      this.show(conservative);
    });
    document.body.appendChild(dialog);
    this.failureDialog = dialog;
    dialog.showModal();
    dialog
      .querySelector<HTMLElement>(
        canConservative
          ? '[data-format-failure="conservative"]'
          : '[data-format-failure="keep"]',
      )
      ?.focus();
  }

  private readonly onClick = (): void => {
    if (this.disposed || this.busy) return;
    if (this.view) {
      this.toggleOff();
      return;
    }
    if (this.formatted != null) {
      this.show(this.formatted);
      return;
    }
    this.startFormat();
  };

  destroy(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.busy = false;
    const abort = this.abort;
    this.abort = null;
    abort?.abort();
    window.cancelAnimationFrame(this.startFrame);
    window.clearTimeout(this.startTimer);
    window.clearTimeout(this.focusTimer);
    this.finishOverlay();
    this.cleanupHighlight?.();
    this.cleanupHighlight = null;
    this.view?.remove();
    this.view = null;
    this.source.hidden = false;
    this.restoreOriginalLineIds();
    delete document.body.dataset.sourceFormatted;
    this.paint(false);
    this.button.removeAttribute("aria-disabled");
    const dialog = this.failureDialog;
    if (dialog) {
      if (dialog.open) dialog.close();
      dialog.remove();
      this.failureDialog = null;
    }
  }

  bind(): IslandCleanup {
    this.button.addEventListener("click", this.onClick);
    return () => {
      this.button.removeEventListener("click", this.onClick);
      this.destroy();
    };
  }
}

function setupFormat(source: HTMLElement): IslandCleanup {
  const button = document.getElementById("format-toggle");
  const engine = source.dataset.formatEngine || "prettier";
  const provider = source.dataset.formatProvider || "";
  const worker = source.dataset.formatWorker || "core";
  const parser = source.dataset.formatLanguage || "";
  const filename = source.dataset.formatFilename || "source.txt";
  if (!button || (engine === "prettier" && !parser)) return () => {};
  const candidates = formatCandidates(source, {
    provider,
    engine,
    worker,
    language: parser,
    filename,
  });
  const label = button.querySelector("span:not(.icon)");
  return new FormatController(source, button, label, candidates).bind();
}

export function mountSource(): IslandCleanup {
  const source = document.querySelector<HTMLElement>(".source-wrap");
  if (!source || source.hasAttribute("data-source-lite")) return () => {};
  const cleanups: IslandCleanup[] = [];
  cleanups.push(setupFormat(source));
  if (source.dataset.softWrap === "1") cleanups.push(initSoftWrap(source));
  const card = document.querySelector<HTMLElement>(".content-card");
  const wrap = source.classList.contains("source-chunked")
    ? source
    : source.querySelector<HTMLElement>(".source-chunked");
  if (!wrap) {
    cleanups.push(mountSmallLineTarget(source));
    let disposed = false;
    whenHljsReady(() => {
      if (!disposed) {
        highlightSmallSource(source, MAX_HIGHLIGHT_CHARS, () => disposed);
      }
    });
    cleanups.push(() => {
      disposed = true;
    });
  } else {
    cleanups.push(
      mountChunkedSource(wrap, card, CHUNK_MARGIN, MAX_HIGHLIGHT_CHARS),
    );
  }
  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    for (let index = cleanups.length - 1; index >= 0; index -= 1) {
      cleanups[index]();
    }
  };
}
