// Shared media notice card for unsupported file types and load failures.

import { Icon } from "../../icons";
import { useEffect, useState } from "preact/hooks";
import type { MediaItem } from "../../contracts/media-contract";

export type MediaNoticeKind = "unsupported" | "error";

// 提示卡文案与图标：类型不支持是普通状态说明（status/info），加载失败是
// 错误（alert/error）。两者共用同一张居中提示卡样式，见 styles/media.css。
const MEDIA_NOTICE_COPY: Record<
  MediaNoticeKind,
  { title: string; description: string; icon: "info" | "error" }
> = {
  unsupported: {
    title: "暂不支持预览这种文件类型",
    description: "可以下载后使用其他应用打开。",
    icon: "info",
  },
  error: {
    title: "无法预览这个文件",
    description: "文件可能已损坏，或使用了当前浏览器不支持的格式。",
    icon: "error",
  },
};

export function MediaNotice({ notice }: { notice: MediaNoticeKind }) {
  const copy = MEDIA_NOTICE_COPY[notice];
  return (
    <div
      class={`media-notice${notice === "error" ? " media-notice-error" : ""}`}
      role={notice === "error" ? "alert" : "status"}
      aria-live={notice === "error" ? undefined : "polite"}
    >
      <span class="media-notice-icon" aria-hidden="true">
        <Icon name={copy.icon} />
      </span>
      <p class="media-notice-title">{copy.title}</p>
      <p class="media-notice-desc">{copy.description}</p>
    </div>
  );
}

/**
 * Derive the notice for the active item and the shared media error handler.
 * Failure state is keyed by the current item (`kind:src`), so switching to
 * another item (including same-type media reusing an element with a new src)
 * clears the failure; stale error events are ignored unless the element is
 * actually in an error state.
 */
export function useMediaNotice(
  item: MediaItem | null,
  stageRef: { current: HTMLDivElement | null },
): {
  notice: MediaNoticeKind | null;
  onMediaError: (event: Event) => void;
} {
  const itemKey = item ? `${item.kind}:${item.src}` : "";
  const [failedKey, setFailedKey] = useState<string | null>(null);
  useEffect(() => {
    setFailedKey(null);
    // A cached/blocked image can fail before its error listener is attached;
    // detect an already-errored image element after commit as well.
    const image = stageRef.current?.querySelector("img");
    if (image && image.complete && image.naturalWidth === 0) {
      setFailedKey(itemKey);
    }
  }, [itemKey]);
  function onMediaError(event: Event): void {
    const target = event.currentTarget;
    if (target instanceof HTMLMediaElement && target.error === null) return;
    if (target instanceof HTMLImageElement && target.naturalWidth > 0) return;
    setFailedKey(itemKey);
  }
  const notice: MediaNoticeKind | null = !item
    ? null
    : item.kind === "unsupported"
      ? "unsupported"
      : failedKey === itemKey
        ? "error"
        : null;
  return { notice, onMediaError };
}
