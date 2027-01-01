// Pointer/wheel gestures, native fullscreen and resize refit for the media viewer.

import { useEffect, useState } from "preact/hooks";
import type { MediaItem } from "../../contracts/media-contract";

export function useMediaGestures(
  item: MediaItem | null,
  dragRef: { current: { x: number; y: number; tx: number; ty: number } | null },
  offset: { x: number; y: number },
  zoom: (factor: number, anchor?: { x: number; y: number }) => void,
  setOffset: (value: { x: number; y: number }) => void,
) {
  function onWheel(event: WheelEvent): void {
    if (!item || item.kind !== "image") return;
    event.preventDefault();
    const factor = Math.exp(-event.deltaY * 0.0015);
    zoom(factor, { x: event.clientX, y: event.clientY });
  }
  function onPointerDown(event: PointerEvent): void {
    if (!item || item.kind !== "image" || event.button !== 0) return;
    dragRef.current = {
      x: event.clientX,
      y: event.clientY,
      tx: offset.x,
      ty: offset.y,
    };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  }
  function onPointerMove(event: PointerEvent): void {
    const state = dragRef.current;
    if (!state) return;
    if (event.pointerType === "mouse" && (event.buttons & 1) === 0) {
      dragRef.current = null;
      return;
    }
    setOffset({
      x: state.tx + event.clientX - state.x,
      y: state.ty + event.clientY - state.y,
    });
  }
  function onPointerUp(): void {
    dragRef.current = null;
  }
  return { onWheel, onPointerDown, onPointerMove, onPointerUp };
}

export function useFullscreen(panelRef: { current: HTMLDivElement | null }) {
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    function onFullscreen(): void {
      setFullscreen(document.fullscreenElement === panelRef.current);
    }
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => document.removeEventListener("fullscreenchange", onFullscreen);
  }, []);
  async function toggleFullscreen(): Promise<void> {
    const panel = panelRef.current;
    if (!panel) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await panel.requestFullscreen();
    } catch {
      // 全屏可能被浏览器或策略拒绝，保持当前状态即可。
    }
  }
  return { fullscreen, toggleFullscreen };
}

/** Re-fit the image after a resize while an image item is open. */
export function useImageRefit(item: MediaItem | null, reset: () => void): void {
  useEffect(() => {
    function onResize(): void {
      if (item?.kind === "image") reset();
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [item]);
}
