// Module-level global-search state shared by the controller and saved pages.

import type { SavedSearch, SearchSession } from './session-types';
import type { SearchScope } from './view';

/** Active session (null when closed), mount guard and per-tab saved result pages. */
export const searchState = {
  active: null as SearchSession | null,
  mounted: false,
  /** Result pages kept for the next open, one per tab (memory only). */
  savedPages: {} as Partial<Record<SearchScope, SavedSearch>>,
  /** Tab to restore on the next open (the tab the user was on, or the other tab if it was empty). */
  restoreScope: null as SearchScope | null,
};
