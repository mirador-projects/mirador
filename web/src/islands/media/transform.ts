// Image transform state for the media viewer: fit measurement (compensating
// the dialog opening animation), zoom around a pointer anchor, 90° rotation
// and the rule that late auto-fit never overwrites an explicit user change.

import { useRef, useState } from "preact/hooks";
import { DOM_SELECTORS } from "../../contracts/dom";

const MIN_SCALE = 0.1;
const MAX_SCALE = 8;
export const STEP = 1.25;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function useMediaTransform(
  stageRef: { current: HTMLDivElement | null },
  imageRef: { current: HTMLImageElement | null },
) {
  const [scale, setScaleState] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [offset, setOffsetState] = useState({ x: 0, y: 0 });
  const [fitScale, setFitScale] = useState(1);
  // Set when the user explicitly changes the view; late auto-fit (opening
  // animation end, image load) must not overwrite it. Explicit resets clear it.
  const userAdjustedRef = useRef(false);

  function measureFit(): number {
    const stage = stageRef.current;
    const image = imageRef.current;
    if (!stage || !image || !image.naturalWidth || !image.naturalHeight)
      return 1;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return 1;
    // The dialog plays a 220ms scale(.985) opening animation; the stage rect is
    // measured through that transform, so divide out the animated scale to get
    // the layout stage the final fit must match. Otherwise the initial fit is
    // ~1.5% too small and the image stays slightly off after the animation.
    let animatedScale = 1;
    const dialog = stage.closest<HTMLDialogElement>(DOM_SELECTORS.mediaDialog);
    if (dialog) {
      const transform = getComputedStyle(dialog).transform;
      const match = transform ? /^matrix\(([^,]+),/.exec(transform) : null;
      const parsed = match ? Number.parseFloat(match[1]) : 1;
      if (Number.isFinite(parsed) && parsed > 0) animatedScale = parsed;
    }
    const width = rect.width / animatedScale;
    const height = rect.height / animatedScale;
    return clamp(
      Math.min(
        width / image.naturalWidth,
        height / image.naturalHeight,
        1,
      ),
      MIN_SCALE,
      MAX_SCALE,
    );
  }

  function reset(): void {
    const fit = measureFit();
    setFitScale(fit);
    setScaleState(fit);
    setRotation(0);
    setOffsetState({ x: 0, y: 0 });
    userAdjustedRef.current = false;
  }

  /** Re-fit after the opening animation or image load unless the user moved the view. */
  function resetAuto(): void {
    if (!userAdjustedRef.current) reset();
  }

  function markUser(): void {
    userAdjustedRef.current = true;
  }

  function setScale(value: number): void {
    markUser();
    setScaleState(value);
  }

  function setOffset(value: { x: number; y: number }): void {
    markUser();
    setOffsetState(value);
  }

  function zoom(factor: number, anchor?: { x: number; y: number }): void {
    markUser();
    setScaleState((current) => {
      const next = clamp(current * factor, MIN_SCALE, MAX_SCALE);
      if (next === current) return current;
      const stage = stageRef.current;
      if (anchor && stage) {
        const rect = stage.getBoundingClientRect();
        const px = anchor.x - rect.left - rect.width / 2;
        const py = anchor.y - rect.top - rect.height / 2;
        const ratio = next / current;
        setOffsetState((currentOffset) => ({
          x: px - (px - currentOffset.x) * ratio,
          y: py - (py - currentOffset.y) * ratio,
        }));
      }
      return next;
    });
  }

  function rotate(): void {
    markUser();
    setRotation((current) => (current + 90) % 360);
    setOffsetState({ x: 0, y: 0 });
  }

  return {
    scale,
    rotation,
    offset,
    fitScale,
    reset,
    resetAuto,
    zoom,
    rotate,
    setScale,
    setOffset,
  };
}
