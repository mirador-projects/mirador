/** Composition root for the standalone settings page (run-unit or global config). */
import { SettingsState } from './settings-state';
import { SettingsDialog } from './settings-dialog';
import { SettingsPickers } from './settings-pickers';
import { SettingsSaver } from './settings-save';
import { SettingsEvents } from './settings-events';
import { SettingsSession } from './settings-session';
import { RUN_SETTINGS_CONFIG, type SettingsPageConfig } from './settings-config';
import { bindHostControl } from './settings-host';

/** Wiring and lifecycle for the standalone settings page. */
export class SettingsController {
  private readonly state: SettingsState;
  private readonly dialog: SettingsDialog;
  private readonly pickers: SettingsPickers;
  private readonly saver: SettingsSaver;
  private readonly events: SettingsEvents;
  private readonly session: SettingsSession;

  constructor(root: ParentNode = document, config: SettingsPageConfig = RUN_SETTINGS_CONFIG) {
    this.state = new SettingsState(root, config);
    this.pickers = new SettingsPickers(this.state);
    const state = this.state;
    let dialog: SettingsDialog;
    this.saver = new SettingsSaver(state, this.pickers, config, (payload) => dialog.handleServerError(payload));
    dialog = new SettingsDialog(state, config, () => this.saver.submitSettings());
    this.dialog = dialog;
    this.saver.setClearPageError(() => dialog.clearPageError());
    this.events = new SettingsEvents(state, dialog, this.pickers, this.saver);
    this.session = new SettingsSession(state, config);
  }

  mount(): void {
    this.state.initialize();
    bindHostControl(this.state.form);
    this.state.mountRootsEditor();
    this.events.bind();
    this.dialog.restoreDialogState();
    this.events.bindLifecycleExtras();
    this.session.bind();
  }
}
