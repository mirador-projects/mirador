/** Page configuration differences between run-unit and global settings pages. */
import type { FinalChange } from './settings-fields';

export interface SettingsPageConfig {
  mode: 'run' | 'global';
  saveEndpoint: string;
  lockEndpoint: string;
  /** Global saves stream formatter-probe progress as NDJSON. */
  stream: boolean;
  settingsLinkCommand: () => string;
  confirmDescription: (changes: FinalChange[]) => string;
}

const SETTINGS_SAVE_ENDPOINT = '/settings?__mirador=settings';
const SETTINGS_LOCK_ENDPOINT = '/settings/lock?__mirador=settings';

function runSettingsLinkCommand(): string {
  const unit = document
    .getElementById('settings-unit-name')
    ?.textContent?.trim();
  if (unit) return `mirador settings-link ${unit}`;
  return 'mirador settings-link <运行单元名>';
}

function runConfirmDescription(changes: FinalChange[]): string {
  return changes.length > 0
    ? `共 ${changes.length} 项配置将写入运行单元配置，确认后立即保存。`
    : '确认后立即写入运行单元配置。';
}

function globalConfirmDescription(changes: FinalChange[]): string {
  return changes.length > 0
    ? `共 ${changes.length} 项修改，确认后保存到全局配置。`
    : '确认后保存到全局配置。';
}

export const RUN_SETTINGS_CONFIG: SettingsPageConfig = {
  mode: 'run',
  saveEndpoint: SETTINGS_SAVE_ENDPOINT,
  lockEndpoint: SETTINGS_LOCK_ENDPOINT,
  stream: false,
  settingsLinkCommand: runSettingsLinkCommand,
  confirmDescription: runConfirmDescription,
};

export const GLOBAL_SETTINGS_CONFIG: SettingsPageConfig = {
  mode: 'global',
  saveEndpoint: SETTINGS_SAVE_ENDPOINT,
  lockEndpoint: SETTINGS_LOCK_ENDPOINT,
  stream: true,
  settingsLinkCommand: () => 'mirador settings-link --global',
  confirmDescription: globalConfirmDescription,
};
