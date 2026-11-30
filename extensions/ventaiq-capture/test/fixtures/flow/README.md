# Google Flow page fixtures

Hand-made copies of the parts of Google Flow (flow.google.com, before: labs.google/fx/tools/flow)
that `agent/flow-page.js` reads, written from the page structure as of November 2026 (Angular
custom elements `flow-*`, Material menus in `.cdk-overlay-pane`, icon ligatures as button text).
No Google code or content is copied; text is the minimum the selectors look at.

- `signed-out.html`: the landing page with "Sign in" and no composer.
- `home.html`: signed in, the project list with "New project".
- `project.html`: a project with the composer (prompt box, settings chip, Add ingredients,
  frame slots, Start generation) and one older clip tile.

When Flow changes, save the new shape here first, make `test/flow-page.spec.js` fail, then fix the
selectors in `FLOW_UI` (agent/flow-page.js), the only place they live.
