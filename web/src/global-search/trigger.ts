// Search trigger element and document-level trigger/keyboard helpers.

import { DATA_ATTRS, attrSelector } from '../contracts/dom';

export const TRIGGER_SELECTOR = attrSelector(DATA_ATTRS.gsTrigger);

export function triggerElement(): HTMLElement | null {
  return document.querySelector<HTMLElement>(TRIGGER_SELECTOR);
}

export function isMacPlatform(): boolean {
  const platform = navigator.platform || '';
  return /Mac|iPhone|iPad|iPod/.test(platform) || /Mac OS X/.test(navigator.userAgent || '');
}

export function refreshTriggerTips(): void {
  const label = isMacPlatform() ? '搜索（⌘K）' : '搜索（Ctrl K）';
  for (const trigger of document.querySelectorAll<HTMLElement>(TRIGGER_SELECTOR)) {
    trigger.setAttribute(DATA_ATTRS.tip, label);
  }
}

export function hasOpenNativeDialog(): boolean {
  return document.querySelector('dialog[open]') !== null;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return true;
  return target instanceof HTMLElement && target.isContentEditable;
}
