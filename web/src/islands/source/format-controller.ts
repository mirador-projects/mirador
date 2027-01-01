// Format toggle controller: swaps the original source with a formatted view,
// keeps the loading overlay and enforces the content-preservation gate.

import {
  FORMAT_CONTENT_FAILURE,
  formatInWorker,
  formatOnServer,
  type FormatAttempt,
  type FormatFailureInfo,
} from "../../format";
import { preservesContent } from "../../format/content";
import { isFormatFamily, type FormatFamily } from "../../format/families";
import { showLoading, type LoadingHandle } from "../../ui/loading";
import { SOURCE_FORMAT_CHANGE_EVENT } from "../../contracts/island-events";
import type { IslandCleanup } from "../../types";
import { attrSelector, DATA_ATTRS, DOM_SELECTORS, queryDom } from "../../contracts/dom";
import { formatCandidates, type FormatCandidate } from "./format-candidates";
import { buildFormattedView, sourceText } from "./format-view";

const FORMAT_OVERLAY_DELAY = 180;

/** Format toggle on a source page: swap between the original and a
 * formatted view, keeping the loading overlay and content-preservation gate. */
export class FormatController {
  private readonly source: HTMLElement;
  private readonly button: HTMLElement;
  private readonly label: Element | null;
  private readonly candidates: FormatCandidate[];
  private readonly limits: { chunkMargin: number; maxHighlightChars: number };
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
    limits: { chunkMargin: number; maxHighlightChars: number },
  ) {
    this.source = source;
    this.button = button;
    this.label = label;
    this.candidates = candidates;
    this.limits = limits;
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
    button.setAttribute(DATA_ATTRS.tip, active ? "原文" : "格式化");
    button.setAttribute("aria-label", active ? "显示原文" : "临时格式化代码");
    if (label) label.textContent = active ? "原文" : "格式化";
  }

  private show(text: string): void {
    const source = this.source;
    const rawClass =
      queryDom<HTMLElement>(source, DOM_SELECTORS.sourceAnyCode)?.className || "";
    const codeClass = rawClass.replace(/\bhljs\b/g, "").trim();
    this.cleanupHighlight?.();
    source.hidden = true;
    this.hideOriginalLineIds();
    const built = buildFormattedView(
      source,
      text,
      codeClass,
      this.limits.chunkMargin,
      this.limits.maxHighlightChars,
    );
    this.view = built.view;
    this.cleanupHighlight = built.cleanup;
    document.body.setAttribute(DATA_ATTRS.sourceFormatted, "1");
    this.paint(true);
    this.notifyFormatChange();
  }

  /** Run the candidates through the content-preservation gate; never fall back. */
  private async requestFormat(signal: AbortSignal): Promise<FormatAttempt | null> {
    const text = sourceText(this.source);
    if (this.disposed || signal.aborted) return null;
    let contentRejected = false;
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
              candidate.family,
              candidate.language,
              candidate.worker,
              signal,
            );
      if (this.disposed || signal.aborted) return null;
      if (!result.ok) {
        if ("cancelled" in result) return null;
        if (result.failure.kind === "content") {
          contentRejected = true;
          continue;
        }
        firstFailure ??= result.failure;
        continue;
      }
      // 所有候选（含系统工具）都过同一道内容保持门：只要改写了非空白内容或
      // 不确定，就丢弃该候选，继续下一个；绝不把改写结果交给用户。
      if (preservesContent(text, result.text, candidate.family)) {
        return { ok: true, text: result.text };
      }
      contentRejected = true;
    }
    // 候选产出但都被内容门拒绝：保持原文并报 content 失败，绝不展示兜底排版。
    if (contentRejected) {
      return { ok: false, failure: FORMAT_CONTENT_FAILURE };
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
    document.body.removeAttribute(DATA_ATTRS.sourceFormatted);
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
    button.setAttribute(DATA_ATTRS.tip, "格式化中…");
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
      "</div></div>";
    dialog.querySelector(DOM_SELECTORS.formatFailureDesc)!.textContent = failure.message;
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
    dialog.querySelector(attrSelector(DATA_ATTRS.formatFailure, 'keep'))?.addEventListener("click", () => {
      dialog.close();
    });
    document.body.appendChild(dialog);
    this.failureDialog = dialog;
    dialog.showModal();
    dialog.querySelector<HTMLElement>(attrSelector(DATA_ATTRS.formatFailure, 'keep'))?.focus();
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
    document.body.removeAttribute(DATA_ATTRS.sourceFormatted);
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

export function setupFormat(
  source: HTMLElement,
  limits: { chunkMargin: number; maxHighlightChars: number },
): IslandCleanup {
  const button = document.getElementById("format-toggle");
  const engine = source.getAttribute(DATA_ATTRS.formatEngine) || "prettier";
  const provider = source.getAttribute(DATA_ATTRS.formatProvider) || "";
  const worker = source.getAttribute(DATA_ATTRS.formatWorker) || "core";
  const parser = source.getAttribute(DATA_ATTRS.formatLanguage) || "";
  const filename = source.getAttribute(DATA_ATTRS.formatFilename) || "source.txt";
  const familyRaw = source.getAttribute(DATA_ATTRS.formatFamily) || "";
  const family: FormatFamily | "" = isFormatFamily(familyRaw) ? familyRaw : "";
  if (!button || (engine === "prettier" && !parser)) return () => {};
  const candidates = formatCandidates(source, {
    provider,
    engine,
    worker,
    language: parser,
    family,
    filename,
  });
  if (candidates.length === 0) return () => {};
  const label = button.querySelector(DOM_SELECTORS.actionLabel);
  return new FormatController(source, button, label, candidates, limits).bind();
}
