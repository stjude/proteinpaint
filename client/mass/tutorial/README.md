# Mass UI tutorials

Guided tours of the mass UI. A tour highlights one element after another, with a popover that says what it
is, and waits for the user to move on. A dataset lists its tours in its config and the About tab shows
each as a card, so a tour is content, and a dataset opts in without any change to the client.

## How a tour gets to the user

1. The dataset file sets `massNav.tabs.about.tutorials`, a title, a description and `items`, a list of tours.
   The type is `TutorialEntry` with its `TutorialStep` types in
   [shared/types/src/dataset.ts](../../../shared/types/src/dataset.ts), where each field is documented. Read it
   first, it is the reference for what a tour can do.
2. The server checks the tours once when the dataset loads, in
   [server/src/validateTutorials.ts](../../../server/src/validateTutorials.ts). A mistake in a tour stops the
   server from starting, with a message that says where it is, such as `items[1] steps[2]: target is not a testid`.
   The client trusts this check and does not repeat it.
3. [about.ts](../about.ts) renders a card for each tour (`initTutorials()`). A click on a card loads the engine
   on demand, so that a user who never starts a tour does not download it, and calls `runTutorial()`.
4. If a tour stops with an error, the About tab shows which step it stopped at, and the message.

## The engine

- [runTutorial.ts](runTutorial.ts) runs the steps in order. It resolves with how the tour ended, `done`,
  `closed` (the user closed it) or `error`, and never throws, so that the caller decides what to tell the user.
  Each step type has its own handler in `stepHandlers`, so a step type that has no handler does not compile.
- [tourDriver.ts](tourDriver.ts) is the only file that knows the popover library, driver.js, which is loaded
  on demand. To change the library, replace this file and keep `createTourDriver()`.

### Steps

| Type        | What it does                                                                                                                                                                                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `info`      | A popover with no element, for the start or the end of a tour.                                                                                                                                                                                                     |
| `highlight` | Highlights the element with a `data-testid`, or a box around a list of them. Moves on by the popover's next button (default), when the user clicks the element (`advanceOn: 'click'`), or when the user makes a plot of a chart type, or of any of a list of them (`advanceOn: { chartType }`). |
| `dispatch`  | Runs an app action, such as `plot_create`, for the user. The plot that the tour made or waited for is the tour's plot, and a later `plot_*` action without an `id` applies to it.                                                                                  |
| `waitFor`   | Waits, without a popover, for an element or a plot of a chart type to appear, such as for a list that takes a moment to load.                                                                                                                                      |

### Targets are `data-testid`s

A step finds its element by `data-testid`, the same attribute that the e2e tests use. There is no
separate attribute for tours, so a testid that is renamed or removed breaks every tour that points at it,
and the e2e test of that tour fails. Put the testid on the element in the component, not on a wrapper
made for the tour, so that tests and tours share it. When the element is made of separate elements that have
no common parent, such as a nav tab that is a cell in each row of a table, give each its own testid and list
them in `target`.

## Adding a step type

1. Add it to the `TutorialStep` type in `shared/types/src/dataset.ts`, with a comment for each field.
2. Add a handler to `stepHandlers` in `runTutorial.ts`, and a checker to `stepValidators` in
   `server/src/validateTutorials.ts`. Both are typed by the step types, so TypeScript reports whichever is missing.
3. Add tests: `client/mass/test/runTutorial.unit.spec.ts` and `server/src/test/validateTutorials.unit.spec.ts`.

## Tests

- `client/mass/test/runTutorial.unit.spec.ts`: the engine, with the real driver.js and the test app of
  `client/rx/test/testInit.ts`.
- `client/mass/test/about.unit.spec.ts`: the cards of the About tab.
- `server/src/test/validateTutorials.unit.spec.ts`: the config check.
- The tours of a dataset are played end to end by that dataset's e2e tests, which fail when a testid that a tour points at is renamed.

## Styling

The cards size from CSS variables, `--sjpp-about-card-width` and `--sjpp-about-card-min-height`
(defaults 200px), which a portal can set. The popover takes its look from driver.js, in `driver.js/dist/driver.css`.
