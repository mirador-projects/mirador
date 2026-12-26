import { SettingsController } from "./settings-controller";
import type { FinalChange } from "./settings-session";

/** Global settings page: same controller with the global confirmation copy. */
export class GlobalSettingsController extends SettingsController {
  protected confirmDescription(changes: FinalChange[]): string {
    return changes.length > 0
      ? `共 ${changes.length} 项修改，确认后保存到全局配置。`
      : "确认后保存到全局配置。";
  }
}
