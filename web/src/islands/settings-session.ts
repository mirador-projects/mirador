/** Session lock/lifecycle and the ended-session notice for the settings page. */
import type { SettingsState } from './settings-state';
import type { SettingsPageConfig } from './settings-config';
import { DOM_SELECTORS } from '../contracts/dom';

type NavigationLike = {
  addEventListener?: (
    type: string,
    listener: (event: { navigationType?: string }) => void,
  ) => void;
};

export function showSessionEnded(
  message: string,
  root: ParentNode = document,
): void {
  const main = root.querySelector(DOM_SELECTORS.settingsStandaloneMain);
  if (!main) return;
  const card = document.createElement('div');
  card.className = 'content-card settings-standalone-card';
  const head = document.createElement('header');
  head.className = 'settings-standalone-head';
  const title = document.createElement('h1');
  title.textContent = '设置';
  head.appendChild(title);
  const notice = document.createElement('p');
  notice.className = 'settings-ended-message';
  notice.setAttribute('role', 'alert');
  notice.textContent = message;
  card.append(head, notice);
  main.replaceChildren(card);
}

export class SettingsSession {
  constructor(
    private readonly state: SettingsState,
    private readonly config: SettingsPageConfig,
  ) {}

  bind(): void {
    const { state } = this;
    const navigation = (window as Window & { navigation?: NavigationLike }).navigation;
    navigation?.addEventListener?.('navigate', (event) => {
      if (event.navigationType === 'reload') state.skipLockOnUnload = true;
    });
    window.addEventListener('pagehide', () => state.lock());
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) window.location.reload();
    });
    if (Number.isFinite(state.sessionMs) && state.sessionMs > 0) {
      window.setTimeout(() => {
        state.keepUnlocked = true;
        showSessionEnded(
          `设置链接已失效，请重新运行 ${this.config.settingsLinkCommand()} 生成新链接。`,
        );
      }, state.sessionMs);
    }
  }
}
