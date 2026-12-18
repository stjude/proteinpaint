# Mass UI tutorials

Guided tours of the mass UI. A tour highlights one element after another, with a popover that says what it
is, and waits for the user to move on. The tours are written here, once, and a dataset chooses the ones that it
shows and may change any part of them, so that a dataset does not copy a tour.

```
mass/
  tours/        a file for each tour, and index.ts that lists them by id
  prepare.ts    the tours that a dataset chose, with its overrides applied and checked
  merge.ts      applies overrides to a tour
  validate.ts   checks a tour
  runTutorial.ts, tourDriver.ts   the engine that plays a tour
  test/
```

## How a tour gets to the user

1. A dataset file chooses tours in `massNav.tabs.about.tutorials`, by the id of the tour, and may give overrides:

   ```ts
   tutorials: {
   	title: 'Tutorials',
   	description: 'Short guided tours of the portal.',
   	tours: [
   		{ id: 'summary' },
   		{ id: 'summary', overrides: { title: 'Plot a variable', editSteps: { 'pick-variable': { text: '...' } } } }
   	]
   }
   ```

   The types, `TutorialChoice`, `TutorialOverrides` and `TutorialStep`, are in
   [shared/types/src/dataset.ts](../../../shared/types/src/dataset.ts), where each field is documented. Read them
   first, they are the reference for what a tour and an override can do.

2. The server checks the shape of this config when the dataset loads, in
   [server/src/validateTutorials.ts](../../../server/src/validateTutorials.ts). A mistake is logged with where it is,
   and does not stop the server. The server does not have the tours, so the rest is checked in the browser.
3. When the About tab loads, [about.ts](../../mass/about.ts) calls `prepareTours()`: it takes each tour by its id,
   applies the overrides, and checks the result with `getTourErrors()`. A tour that is not valid has no card, and
   the message that says which tour and step is under the cards and in the console.
4. A click on a card loads the engine on demand, so that a user who never starts a tour does not download it, and
   calls `runTutorial()`. If a tour stops with an error, the About tab shows which step it stopped at.

## Overrides

An override is applied to a copy of the tour, so that the tour is the same for every other dataset.

| Override            | What it does                                                                                                   |
| ------------------- | -------------------------------------------------------------------------------------------------------------- |
| `title`, `subtitle` | Replace the text of the card.                                                                                  |
| `editSteps`         | By the id of a step: an object replaces those fields of the step, `null` removes the step. Not the id or type. |
| `insertSteps`       | A list of `{ after: <step id>, steps }`. Applied after `editSteps`, so a removed step is not found.            |
| `steps`             | Replaces all the steps. Not together with `editSteps` or `insertSteps`.                                        |

Each tour and each step has an `id`, which is what an override finds it by. Do not rename an id of a tour that a
dataset uses without changing that dataset.

## The engine

- [runTutorial.ts](runTutorial.ts) runs the steps in order. It resolves with how the tour ended, `done`,
  `closed` (the user closed it) or `error`, and never throws, so that the caller decides what to tell the user.
  Each step type has its own handler in `stepHandlers`, so a step type that has no handler does not compile.
- [tourDriver.ts](tourDriver.ts) is the only file that knows the popover library, driver.js, which is loaded
  on demand. To change the library, replace this file and keep `createTourDriver()`.

### Steps

| Type        | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `info`      | A popover with no element, for the start or the end of a tour.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `highlight` | Highlights the element with a `data-testid`, or a box around a list of them. Moves on by the popover's next button (default), when the user clicks the element (`advanceOn: 'click'`), when the user makes a plot of a chart type, or of any of a list of them (`advanceOn: { chartType }`), or when another element shows (`advanceOn: { visible: testid }`), such as the next part of a form after the user filled in the first. `side` places the popover (top, right, bottom or left), for a step whose element opens a menu that the popover would cover. |
| `dispatch`  | Runs an app action, such as `plot_create`, for the user. The plot that the tour made or waited for is the tour's plot, and a later `plot_*` action without an `id` applies to it.                                                                                                                                                                                                                                                                                                                                                                              |
| `waitFor`   | Waits, without a popover, for an element or a plot of a chart type to appear, such as for a list that takes a moment to load.                                                                                                                                                                                                                                                                                                                                                                                                                                  |

### Targets are `data-testid`s

A step finds its element by `data-testid`, the same attribute that the e2e tests use. There is no
separate attribute for tours, so a testid that is renamed or removed breaks every tour that points at it,
and the e2e test of that tour fails. Put the testid on the element in the component, not on a wrapper
made for the tour, so that tests and tours share it. When the element is made of separate elements that have
no common parent, such as a nav tab that is a cell in each row of a table, give each its own testid and list
them in `target`.

An element inside a plot (`.sjpp-sandbox`) that was open when the tour started is never a target or a wait
condition, so that the form or chart that the tour makes is not taken for one that is already there, such as a
second analysis next to the first. An element outside of a plot, such as a tab or a menu, is found wherever it is.
A step cannot point at a plot that the user opened before the tour.

A chart button that the dataset names, such as Data Variables or Data Dictionary, is a target `chart-btn:<chartType>`
(`dictionary`, `regression` or `sampleScatter`) in place of a testid. The engine finds the label of the button when the
step starts, with the label functions of `mass/charts.ts` and `termdbConfig.renamedChartTypes`, and then the testid
(`chartButtonTarget.ts`). The e2e util expects the highlighted element to be a chart button.

## Adding a step type

1. Add it to the `TutorialStep` type in `shared/types/src/dataset.ts`, with a comment for each field.
2. Add a handler to `stepHandlers` in `runTutorial.ts`, and a checker and a field list to `stepValidators` and
   `stepFields` in `validate.ts`. All three are typed by the step types, so TypeScript reports whichever is missing.
3. Add tests: `test/runTutorial.unit.spec.ts` and `test/validate.unit.spec.ts`.

## Adding a tour

1. Write it in its own file of `tours/`, as a `TutorialEntry` with an `id` and an `id` for each step, and list it in
   `tours/index.ts`. `test/prepare.unit.spec.ts` checks that every listed tour is valid.
2. A dataset chooses it by its id, see above.
3. Add it to the e2e test of a dataset that shows it, with `describeTutorialTests()` in `e2e-tests/utils/tutorials.ts`.

## Tests

- `test/runTutorial.unit.spec.ts`: the engine, with the real driver.js and the test app of `client/rx/test/testInit.ts`.
- `test/merge.unit.spec.ts`, `test/validate.unit.spec.ts`, `test/prepare.unit.spec.ts`: the overrides, the check of
  a tour, and the tours of a dataset.
- `client/mass/test/about.unit.spec.ts`: the cards of the About tab.
- `server/src/test/validateTutorials.unit.spec.ts`: the shape check of the config.
- The tours of a dataset are played end to end by that dataset's e2e tests, which fail when a testid that a tour points at is renamed.

## Styling

The cards size from CSS variables, `--sjpp-about-card-width` and `--sjpp-about-card-min-height`
(defaults 200px), which a portal can set. The popover takes its look from driver.js, in `driver.js/dist/driver.css`.
