import { enableHelpTips } from "../help-tip";
import { mountSettingsHelp } from "./settings-help";
import { SettingsController } from "./settings-controller";
import { GLOBAL_SETTINGS_CONFIG, RUN_SETTINGS_CONFIG } from "./settings-config";

export function mountSettings(): void {
  const page = document.getElementById("settings-page");
  if (!page) return;
  enableHelpTips(page);
  mountSettingsHelp(page);
  const config = document.getElementById("global-settings-form") ? GLOBAL_SETTINGS_CONFIG : RUN_SETTINGS_CONFIG;
  new SettingsController(document, config).mount();
}
