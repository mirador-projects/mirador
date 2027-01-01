// Keyboard handling for the media viewer: media keys (space/PageUp/PageDown),
// image zoom/rotate/fullscreen/web-fullscreen and arrow panning.

import { useEffect } from "preact/hooks";
import type { MediaItem } from "../../contracts/media-contract";
import { DOM_SELECTORS } from "../../contracts/dom";
import { STEP } from "./transform";

export function useMediaKeys(
  item: MediaItem | null,
  playlist: MediaItem[] | null,
  index: number,
  handlers: {
    dialogRef: { current: HTMLDialogElement | null };
    go: (delta: number) => void;
    zoom: (factor: number) => void;
    reset: () => void;
    rotate: () => void;
    toggleFullscreen: () => Promise<void>;
    setScale: (value: number) => void;
    setOffset: (value: { x: number; y: number }) => void;
    setWebFull: (updater: (current: boolean) => boolean) => void;
  },
): void {
  const {
    dialogRef,
    go,
    zoom,
    reset,
    rotate,
    toggleFullscreen,
    setScale,
    setOffset,
    setWebFull,
  } = handlers;
  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (!item || !dialogRef.current?.open) return;
      // Escape is owned by the native dialog `cancel` event so it always runs
      // the close animation and restores focus; keep only media keys here.
      if (
        (event.key === "PageUp" || event.key === "PageDown") &&
        playlist &&
        playlist.length > 1
      ) {
        event.preventDefault();
        if (!event.repeat) go(event.key === "PageUp" ? -1 : 1);
        return;
      }
      if (event.key === " " && item.kind !== "image") {
        // 工具栏按钮和表单控件优先：空格应激活获得焦点的按钮（关闭/全屏等）。
        const target = event.target as Element | null;
        if (
          target?.closest(
            'button, a, input, select, textarea, [role="button"], [contenteditable="true"]',
          )
        ) {
          return;
        }
        // 空格作用于音视频本身：切换播放/暂停，不让页面或焦点按钮截走。
        const media = dialogRef.current?.querySelector<HTMLMediaElement>(
          DOM_SELECTORS.mediaPlayable,
        );
        if (!media) return;
        // 媒体元素自身获得焦点时（用户点过画面/控件），原生控件已经处理空格，
        // 这里再切一次就会暂停又播放；直接交给原生。
        if (
          event.target === media ||
          (event.target instanceof Node && media.contains(event.target))
        )
          return;
        event.preventDefault();
        if (event.repeat) return;
        if (media.paused) {
          if (media.ended) media.currentTime = 0;
          void media.play().catch(() => {});
        } else {
          media.pause();
        }
        return;
      }
      if (item.kind !== "image") return;
      if (event.key === " " && event.target === dialogRef.current) {
        // 图片预览里空格不做任何动作，也不让页面在弹层背后滚动。
        event.preventDefault();
        return;
      }
      const step = event.shiftKey ? 60 : 20;
      switch (event.key) {
        case "+":
        case "=":
          event.preventDefault();
          zoom(STEP);
          break;
        case "-":
        case "_":
          event.preventDefault();
          zoom(1 / STEP);
          break;
        case "0":
          event.preventDefault();
          reset();
          break;
        case "1":
          event.preventDefault();
          setScale(1);
          setOffset({ x: 0, y: 0 });
          break;
        case "r":
        case "R":
          event.preventDefault();
          rotate();
          break;
        case "f":
        case "F":
          event.preventDefault();
          void toggleFullscreen();
          break;
        case "w":
        case "W":
          event.preventDefault();
          setWebFull((current) => !current);
          break;
        case "ArrowLeft":
          event.preventDefault();
          setOffset({ x: step, y: 0 });
          break;
        case "ArrowRight":
          event.preventDefault();
          setOffset({ x: -step, y: 0 });
          break;
        case "ArrowUp":
          event.preventDefault();
          setOffset({ x: 0, y: step });
          break;
        case "ArrowDown":
          event.preventDefault();
          setOffset({ x: 0, y: -step });
          break;
        default:
          break;
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [item, playlist, index]);
}
