// TOC view: rail component, floating popover, inline nav portal and the
// active/tip/pinned state wiring.

import { createPortal } from "preact/compat";
import { useRef, useState } from "preact/hooks";
import { Icon } from "../../icons";
import { useHeadingHash, writeHeadingHash } from "./hash";
import { useNarrowPopoverClose, useTocPopover } from "./layer";
import { scrollToHeading, scrollToTop } from "./scroll";
import { useKeepActiveVisible, useScrollSpy } from "./spy";
import type { Heading, Tip, TocProps } from "./types";

export function TocLinks({
  headings,
  active,
  onSelect,
}: {
  headings: Heading[];
  active: string;
  onSelect: (id: string) => void;
}) {
  return (
    <>
      {headings.map((heading) => (
        <a
          key={heading.id}
          class={`toc-link toc-h${heading.level}${active === heading.id ? " active" : ""}`}
          href={`#${heading.id}`}
          data-target={heading.id}
          title={heading.text}
          onClick={(event) => {
            event.preventDefault();
            onSelect(heading.id);
          }}
        >
          {heading.text}
        </a>
      ))}
    </>
  );
}

export function Toc({ headings, inlineNav, rail }: TocProps) {
  const [active, setActive] = useState(headings[0]?.id || "");
  const [pinned, setPinned] = useState(false);
  const [tip, setTip] = useState<Tip | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const ticksRef = useRef<HTMLDivElement>(null);
  const islandListRef = useRef<HTMLElement>(null);
  const pendingSelectRef = useRef<{ id: string; top: number } | null>(null);

  function close(restoreFocus = false): void {
    setPinned(false);
    setTip(null);
    if (restoreFocus) triggerRef.current?.focus();
  }

  function select(id: string): void {
    setActive(id);
    close();
    // Clicked TOC items near the end of a short page cannot scroll all the way
    // to the sticky offset; keep the clicked item active for the programmatic
    // scroll event instead of letting scroll-spy immediately revert it.
    const top = scrollToHeading(id);
    pendingSelectRef.current = top === null ? null : { id, top };
    writeHeadingHash(id);
  }

  function showTip(heading: Heading, event: Event): void {
    const target = event.currentTarget as HTMLElement | null;
    if (!target) return;
    const railRect = rail.getBoundingClientRect();
    const rect = target.getBoundingClientRect();
    setTip({
      text: heading.text,
      top: rect.top - railRect.top + rect.height / 2,
    });
  }

  function hideTip(): void {
    setTip(null);
  }

  useScrollSpy(headings, pendingSelectRef, setActive);
  useHeadingHash(headings, pendingSelectRef, setActive);
  useTocPopover(pinned, rail, triggerRef, close);
  useKeepActiveVisible(active, pinned, ticksRef, panelRef, islandListRef);
  useNarrowPopoverClose(close);

  return (
    <>
      <div class="toc-island" id="toc-island">
        <nav class="toc-island-list" aria-label="本页目录" ref={islandListRef}>
          <TocLinks headings={headings} active={active} onSelect={select} />
        </nav>
        <button class="toc-top" type="button" onClick={scrollToTop}>
          <span aria-hidden="true">↑</span>
          <span>回到顶部</span>
        </button>
      </div>
      <button
        ref={triggerRef}
        class="toc-rail-btn"
        type="button"
        aria-label="本页目录"
        aria-expanded={pinned}
        aria-pressed={pinned}
        title={pinned ? "收起本页目录" : "展开本页目录"}
        onClick={() => setPinned((current) => !current)}
      >
        <Icon name="toc" />
      </button>
      <div class="toc-ticks" ref={ticksRef}>
        {headings.map((heading) => (
          <button
            key={heading.id}
            class={`toc-tick is-h${heading.level}${active === heading.id ? " is-active" : ""}`}
            type="button"
            data-target={heading.id}
            aria-label={heading.text}
            title={heading.text}
            onPointerEnter={(event) => showTip(heading, event)}
            onPointerLeave={hideTip}
            onFocus={(event) => showTip(heading, event)}
            onBlur={hideTip}
            onClick={() => select(heading.id)}
          />
        ))}
      </div>
      {tip && (
        <div class="toc-tip" role="tooltip" style={{ top: `${tip.top}px` }}>
          {tip.text}
        </div>
      )}
      {pinned && (
        <div class="toc-pop" ref={panelRef}>
          <div class="toc-pop-head">
            <button
              class="toc-close"
              type="button"
              aria-label="收起本页目录"
              onClick={() => close(true)}
            >
              <Icon name="chevrons-right" />
            </button>
          </div>
          <nav class="toc-pop-list" aria-label="本页目录">
            <TocLinks headings={headings} active={active} onSelect={select} />
          </nav>
        </div>
      )}
      {inlineNav
        ? createPortal(
            <TocLinks headings={headings} active={active} onSelect={select} />,
            inlineNav,
          )
        : null}
    </>
  );
}
