// Media dialog open/animate/close lifecycle and focus restoration.

import { useEffect } from "preact/hooks";
import { prefersReducedMotion } from "../../utils";
import type { MediaItem } from "../../contracts/media-contract";

export function useMediaDialog(
  item: MediaItem | null,
  dialogRef: { current: HTMLDialogElement | null },
  innerRef: { current: HTMLDivElement | null },
  reset: () => void,
  setPlaylist: (value: MediaItem[] | null) => void,
): void {
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    let frame = 0;
    let cancelled = false;
    let opening: Animation | null = null;
    if (item) {
      if (!dialog.open) {
        if (typeof dialog.showModal !== "function") {
          setPlaylist(null);
          return;
        }
        dialog.showModal();
        if (typeof dialog.animate === "function" && !prefersReducedMotion()) {
          // 只对 dialog 做位移/缩放，透明淡入交给内容层：
          // 给带 backdrop-filter 的祖先做 opacity 动画会让 Chrome 推迟合成，
          // 现象就是动画结束后才“加载”模糊。
          opening = dialog.animate(
            [
              { transform: "translateY(10px) scale(.985)" },
              { transform: "none" },
            ],
            { duration: 220, easing: "cubic-bezier(.2, .8, .3, 1)" },
          );
          innerRef.current?.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: 180,
            easing: "cubic-bezier(.2, .8, .3, 1)",
          });
        }
      }
      dialog.focus();
      if (item.kind === "image") {
        // 对话框 display:none 期间图片可能已经完成加载，此时 stage 尺寸为 0，
        // onLoad 的 fit 计算会退化成 1；showModal 之后下一帧重新测量。
        frame = window.requestAnimationFrame(() => {
          if (!cancelled) reset();
        });
        // 入场动画结束后的 stage 尺寸才是最终布局尺寸；动画结束后再测一次 fit。
        opening?.finished.then(() => {
          if (!cancelled && dialog.open) reset();
        }).catch(() => {});
      }
    } else if (dialog.open) {
      dialog.close();
    }
    return () => {
      cancelled = true;
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [item]);
}

export function useMediaClose(options: {
  dialogRef: { current: HTMLDialogElement | null };
  panelRef: { current: HTMLDivElement | null };
  item: MediaItem | null;
  closingRef: { current: boolean };
  openGeneration: { current: number };
  dragRef: { current: { x: number; y: number; tx: number; ty: number } | null };
  setPlaylist: (value: MediaItem[] | null) => void;
  setIndex: (value: number) => void;
  setWebFull: (value: boolean) => void;
}): (restoreFocus?: boolean) => void {
  const {
    dialogRef,
    panelRef,
    item,
    closingRef,
    openGeneration,
    dragRef,
    setPlaylist,
    setIndex,
    setWebFull,
  } = options;

  function finishClose(restoreFocus: boolean, generation: number): void {
    if (generation !== openGeneration.current) return;
    const dialog = dialogRef.current;
    const focus = item?.lastFocus;
    closingRef.current = false;
    dragRef.current = null;
    dialogRef.current?.classList.remove("is-closing");
    panelRef.current?.classList.remove("is-closing");
    setPlaylist(null);
    setIndex(0);
    setWebFull(false);
    // 收尾前把焦点从工具栏按钮上移走，避免关闭后空格误触刚点过的按钮。
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
    if (dialog && typeof dialog.close === "function") dialog.close();
    if (restoreFocus && focus) {
      // 原始 HTML <img> 本身不可聚焦；关闭时补 tabindex=-1 让它能成为焦点
      // 归还目标（不进 Tab 顺序），与 a.zoom 一样把焦点还给打开它的元素。
      if (focus instanceof HTMLImageElement && !focus.hasAttribute("tabindex")) {
        focus.setAttribute("tabindex", "-1");
      }
      focus.focus?.();
    }
  }

  // 统一焦点策略：Esc/cancel、关闭按钮与背景点击关闭都把焦点还给当前条目的
  // lastFocus（目录行链接、a.zoom 或原始图片）。
  return (restoreFocus = true): void => {
    if (closingRef.current) return;
    closingRef.current = true;
    dragRef.current = null;
    const generation = openGeneration.current;
    const dialog = dialogRef.current;
    const panel = panelRef.current;
    // 关闭时直接改 DOM class，不走 Preact state，避免在动画第一帧重渲染整棵
    // 预览树造成掉帧；按钮点击的焦点也在开始动画前移走。
    if (
      document.activeElement instanceof HTMLElement &&
      dialog?.contains(document.activeElement)
    ) {
      document.activeElement.blur();
    }
    dialog?.classList.add("is-closing");
    panel?.classList.add("is-closing");
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (
      !dialog ||
      !dialog.open ||
      reduce ||
      typeof dialog.animate !== "function"
    ) {
      finishClose(restoreFocus, generation);
      return;
    }
    let done = false;
    let fallback = 0;
    const finish = (): void => {
      if (done) return;
      done = true;
      window.clearTimeout(fallback);
      finishClose(restoreFocus, generation);
    };
    // dialog 与 ::backdrop 同步淡出：只淡出内容层会留下半透明面板到最后一起
    // 消失，看起来像卡一下；backdrop-filter 的延迟合成只在入场淡入时出现，
    // 收场同步淡出不会闪。
    const animation = dialog.animate(
      [
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: "scale(.97)" },
      ],
      { duration: 140, easing: "cubic-bezier(.4, 0, 1, 1)" },
    );
    // 动画被系统降频/暂停时也要收尾，避免 dialog 卡在 is-closing。
    fallback = window.setTimeout(finish, 200);
    animation.finished.then(finish).catch(finish);
  };
}
