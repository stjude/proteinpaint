# Tutorials

All the code of the guided tours is in this directory, grouped by the part of the app that the tours are about.
A tour highlights one element after another with a popover, and waits for the user to move on.

| Dir     | Is about                                                          |
| ------- | ----------------------------------------------------------------- |
| `mass/` | the mass UI: tours that a dataset shows as cards on the About tab |

Code that only one app uses stays in its dir, such as the engine that runs the steps of `mass/`. Move code
up to this dir only when a second app needs it.

Start with [mass/README.md](mass/README.md): how a tour reaches the user, the step types, the overrides of a
dataset, and how to add a tour.
