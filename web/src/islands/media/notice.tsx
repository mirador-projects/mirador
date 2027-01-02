// Shared media notice for unsupported file types and load failures, plus the
// per-item ready/failure state that drives both the notice and the visibility
// gate for not-yet-ready media elements.

import { Icon } from "../../icons";
import { useEffect, useRef, useState } from "preact/hooks";
import type { MediaItem } from "../../contracts/media-contract";

export type MediaNoticeKind = "unsupported" | "error";

// 提示文案与图标：类型不支持是普通状态说明（status/info），加载失败是
// 错误（alert/error）。两者共用同一居中提示样式，直接落在舞台背景上，见
// styles/media.css。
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

type Failure = { key: string; visit: number };

/**
 * Per-item readiness and failure state for the shared viewer. Each item visit
 * gets a generation number: switching to another item (including same-type
 * media reusing an element with a new src) invalidates the previous visit's
 * failure and readiness immediately during render, and late events from the
 * previous element are ignored. Failure is recorded under the visit that saw
 * the error, so an error arriving before the post-render effect is never wiped
 * by a cleanup; a cached/blocked image or already-settled media element is
 * also detected after commit.
 */
export function useMediaState(
  item: MediaItem | null,
  stageRef: { current: HTMLDivElement | null },
): {
  notice: MediaNoticeKind | null;
  ready: boolean;
  onMediaError: (event: Event) => void;
  onMediaReady: () => void;
} {
  const itemKey = item ? `${item.kind}:${item.src}` : "";
  const visitRef = useRef({ key: itemKey, visit: 0 });
  if (visitRef.current.key !== itemKey) {
    visitRef.current = { key: itemKey, visit: visitRef.current.visit + 1 };
  }
  const visit = visitRef.current.visit;
  const [failure, setFailure] = useState<Failure | null>(null);
  const [readyVisit, setReadyVisit] = useState<number | null>(null);
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !item) return;
    // A cached/blocked image can fail (or finish decoding) before its listener
    // runs. Media readiness itself is event-driven (`loadedmetadata`), so a
    // reused node cannot inherit the previous src's readyState here.
    const image = stage.querySelector("img");
    if (image && image.complete) {
      if (image.naturalWidth > 0) setReadyVisit(visit);
      else setFailure({ key: itemKey, visit });
    }
    const media = stage.querySelector<HTMLMediaElement>("video, audio");
    if (media?.error) setFailure({ key: itemKey, visit });
  }, [itemKey, visit]);
  function onMediaError(event: Event): void {
    const target = event.currentTarget;
    if (target instanceof HTMLMediaElement && target.error === null) return;
    if (target instanceof HTMLImageElement && target.naturalWidth > 0) return;
    setFailure({ key: itemKey, visit });
  }
  function onMediaReady(): void {
    setReadyVisit(visit);
  }
  const failed =
    failure !== null && failure.visit === visit && failure.key === itemKey;
  const notice: MediaNoticeKind | null = !item
    ? null
    : item.kind === "unsupported"
      ? "unsupported"
      : failed
        ? "error"
        : null;
  return {
    notice,
    ready: readyVisit === visit && notice === null,
    onMediaError,
    onMediaReady,
  };
}
