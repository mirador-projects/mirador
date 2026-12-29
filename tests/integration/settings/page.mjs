// SET-04..SET-11: settings page, save flow, help, TLS and the root-list editor.
// Scenario implementations live in `_page-*.mjs` helpers; this module only
// exports the `features` list expected by tests/run-feature.mjs.
import { set04 } from './_page-set04.mjs';
import { set05 } from './_page-set05.mjs';
import { set06 } from './_page-set06.mjs';
import { set07 } from './_page-set07.mjs';
import { set08 } from './_page-set08.mjs';
import { set09 } from './_page-set09.mjs';
import { set10 } from './_page-set10.mjs';
import { set11 } from './_page-set11.mjs';

export const features = [set04, set05, set06, set07, set08, set09, set10, set11];
