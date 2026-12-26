// SCH-05: result links, line targets and search interactions.
import { join } from 'node:path';
import { writeZip } from './_query-helpers.mjs';
import { runLinksAndPopup } from './_query-05-links.mjs';
import { runContinue } from './_query-05-continue.mjs';

export async function run(t, ctx) {
  // Dynamic archive container: name-only File result with the extract scene.
  await writeZip(join(ctx.fixtureRoot, 'sample.zip'), [['docs/a.md', 'zipneedle\n']]);
  await runLinksAndPopup(t, ctx);
  await runContinue(t, ctx);
}
