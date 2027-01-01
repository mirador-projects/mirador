import { layerIdContaining, pushLayer, restoreTriggerFocus } from '../../ui/layers';
import { DATA_ATTRS } from '../../contracts/dom';

interface ExportMenu {
  root: HTMLElement;
  single: HTMLButtonElement;
  offline: HTMLButtonElement;
  open: () => void;
  close: (restoreFocus?: boolean) => void;
  isOpen: () => boolean;
  destroy: () => void;
}

export function createExportMenu(button: HTMLButtonElement): ExportMenu {
  const root = document.createElement('div');
  root.className = 'export-menu';
  root.id = 'export-menu';
  root.setAttribute('role', 'menu');
  root.setAttribute('aria-label', '导出 HTML');
  root.hidden = true;

  const makeItem = (
    choice: 'single' | 'offline',
    title: string,
    description: string,
  ): HTMLButtonElement => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'export-choice';
    item.id = `export-${choice}`;
    item.setAttribute(DATA_ATTRS.exportChoice, choice);
    item.setAttribute('role', 'menuitem');
    const titleNode = document.createElement('span');
    titleNode.className = 'export-choice-title';
    titleNode.textContent = title;
    const descNode = document.createElement('span');
    descNode.className = 'export-choice-desc';
    descNode.textContent = description;
    item.append(titleNode, descNode);
    root.appendChild(item);
    return item;
  };

  const single = makeItem('single', '单文件 HTML', '当前文档与图片，导出为单个 HTML 文件');
  const offline = makeItem('offline', '离线包', '当前文档和可达资源，打包为 ZIP 文件');

  document.body.appendChild(root);
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-controls', root.id);
  button.setAttribute('aria-expanded', 'false');

  let offLayer: (() => void) | null = null;
  const close = (restoreFocus = false): void => {
    if (root.hidden) return;
    root.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    offLayer?.();
    offLayer = null;
    if (restoreFocus) button.focus();
  };

  const open = (): void => {
    if (!root.hidden) return;
    root.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    offLayer = pushLayer({
      id: 'export-menu',
      // When the export button lives inside the collapsed "more" panel, keep that
      // panel open while this submenu is open. On desktop there is no parent.
      parentId: layerIdContaining(button),
      contains: (target) => root.contains(target) || button.contains(target),
      onDismiss: (reason) => {
        close(false);
        restoreTriggerFocus(button, root, reason);
      },
    });
    const rect = button.getBoundingClientRect();
    const width = root.offsetWidth;
    const height = root.offsetHeight;
    const margin = 8;
    const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
    let top = rect.bottom + 8;
    if (top + height > window.innerHeight - margin) {
      top = Math.max(margin, rect.top - height - 8);
    }
    root.style.left = `${Math.round(left)}px`;
    root.style.top = `${Math.round(top)}px`;
    single.focus({ preventScroll: true });
  };

  const onKeydown = (event: KeyboardEvent): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = [single, offline].filter((item) => !item.disabled);
    if (items.length === 0) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const delta = event.key === 'ArrowDown' ? 1 : -1;
    items[(current + delta + items.length) % items.length].focus();
  };
  root.addEventListener('keydown', onKeydown);

  const destroy = (): void => {
    close();
    root.removeEventListener('keydown', onKeydown);
    root.remove();
    button.removeAttribute('aria-haspopup');
    button.removeAttribute('aria-controls');
    button.removeAttribute('aria-expanded');
  };

  return { root, single, offline, open, close, isOpen: () => !root.hidden, destroy };
}
