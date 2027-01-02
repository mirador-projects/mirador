// Module-level global-search state shared by the controller and saved pages.

import type { SavedSearch, SearchSession } from './session-types';
import type { SearchScope } from './view';

/** Active session (null when closed), mount guard and per-tab saved result pages. */
export const searchState = {
  active: null as SearchSession | null,
  mounted: false,
  /** Last result page of each scope (memory only); switching tabs never hides or rewrites them. */
  savedPages: {} as Partial<Record<SearchScope, SavedSearch>>,
  /** Last active tab; reopening restores this tab and keeps the other tab's page available. */
  lastScope: null as SearchScope | null,
};
