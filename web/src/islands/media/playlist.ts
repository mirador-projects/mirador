// Playlist and index state for the media viewer (single or multi item).

import { useRef, useState } from "preact/hooks";
import type { MediaItem } from "../../contracts/media-contract";
import { DOM_SELECTORS } from "../../contracts/dom";

export function useMediaPlaylist(
  dialogRef: { current: HTMLDialogElement | null },
  panelRef: { current: HTMLDivElement | null },
  canShowModal: () => boolean,
  resetView: () => void,
) {
  const [playlist, setPlaylist] = useState<MediaItem[] | null>(null);
  const [index, setIndexState] = useState(0);
  // Synchronous mirror of `index`: rapid PageDown/PageUp events can arrive
  // before React re-renders and re-attaches the key listener, so `go()` must
  // read the latest index instead of its render closure's stale value.
  const indexRef = useRef(0);
  function setIndex(value: number): void {
    indexRef.current = value;
    setIndexState(value);
  }
  const item =
    playlist && playlist.length > 0 ? (playlist[index] ?? null) : null;
  const dragRef = useRef<{
    x: number;
    y: number;
    tx: number;
    ty: number;
  } | null>(null);
  const closingRef = useRef(false);
  const openGeneration = useRef(0);

  function open(next: MediaItem, list?: MediaItem[], startIndex = 0): void {
    if (!canShowModal()) return;
    // 先把触发行/图片的焦点交还给 body，避免关闭时浏览器自动把焦点还原成
    // 一圈蓝色 focus ring；需要键盘恢复时由 close(true) 自己 focus。
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
    openGeneration.current += 1;
    closingRef.current = false;
    dragRef.current = null;
    dialogRef.current?.classList.remove("is-closing");
    panelRef.current?.classList.remove("is-closing");
    resetView();
    const entries = list && list.length > 0 ? list : [next];
    setPlaylist(entries);
    setIndex(Math.min(Math.max(0, startIndex), entries.length - 1));
  }

  function go(delta: number): void {
    if (!playlist || playlist.length < 2) return;
    const next = indexRef.current + delta;
    if (next < 0 || next >= playlist.length) return;
    const media = dialogRef.current?.querySelectorAll<HTMLMediaElement>(
      DOM_SELECTORS.mediaPlayable,
    );
    media?.forEach((element) => {
      element.pause();
      try {
        element.currentTime = 0;
      } catch {
        /* metadata not ready */
      }
    });
    dragRef.current = null;
    resetView();
    setIndex(next);
  }

  return {
    playlist,
    setPlaylist,
    index,
    setIndex,
    item,
    dragRef,
    closingRef,
    openGeneration,
    open,
    go,
  };
}
