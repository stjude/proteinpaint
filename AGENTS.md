# Agent instructions

## Security-related changes
This repo is public. Until a fix is deployed to prod, do not reveal the issue in branch names,
commit messages, PR titles, descriptions, or labels, release notes, code comments, or test names:
no vulnerability type, affected route, parameter, file, or path, payload, or alert/disclosure ID.
Describe only what the code does, in neutral terms, and keep the details in the private sjpp repo.
If you don't know whether a fix is deployed, assume it isn't.

## Branch names
Do not start a branch name with `release` or `prerelease`, such as `release-*`, unless the branch is
for an actual release. These names are reserved for releases, which are usually made by the GitHub
workflows: for example, Create Release gives a run on such a branch a regular, non-draft GitHub
release, and skips the sj-pp deploy dispatch.

To test build or release changes with Create Release, use a throwaway branch named `edit-build-*`,
one of the branch patterns that the `release` environment allows, and check skip_sjpp_dispatch.
The run then creates a draft prerelease, but still pushes a version commit and tag to that branch,
publishes the changed public packages under the npm `next` tag, and pushes the Docker images.

## Client unit tests
The unit tests of the `client` workspace run in a browser, with `./test.sh "<file glob>"` from the
client dir, such as `./test.sh "rx*.spec.*"`. Write them for that environment:
- Use the real DOM and browser APIs, instead of stubs or mocks of `document`, `window` and similar
  objects, and without branches for running in node.
- Append a test's holder div to `document.body`, so that what the test renders is visible when
  troubleshooting a failure, and remove it at the end of the test only when the test passed, such as
  with `if (test._ok) holder.remove()`.
- Do not leave `tape.only()` in a committed test, since it skips the other tests in the file.

## Commit messages
Do not add a Co-Authored-By line, or other attribution line, to a commit message. The commit-msg hook
removes any co-author line, so you don't need to remove one yourself.

## Pull request descriptions
Do not add a "Generated with Claude Code" line, or other AI-tool attribution, to a pull request
title or description.

## Code style and structure

### In-file code layout

A developer should easily recognize familiar patterns and follow the code execution flow.

Structure files in the following order:
1. Imports (external libraries first, then local paths)
2. Types / Interfaces (TypeScript or other typed languages only)
3. Immediate invocation of a main function, if applicable
4. A main function containing core execution logic. It should be named after the filename (preferred) or `main()`.
  - This should read like a short, ordered list of high-level instructions
  - Most of the steps should call a function that has more logic and details
5. Helper / Utility functions

For `.ts` and `.js` files:
- Prefer ESM over commonjs, except for devops or utility scripts.
- Prefer named functions that can be called ahead of its declaration block, allowing a main function to be declared at the beginning.

## Code architecture and patterns

### Router-first pattern (early branching)

To minimize nested `if-else` conditionals and prevent downstream complexity, always use a routing layer at the earliest possible entry point.

- Classify the intent or request type immediately.
- Hand off execution to a dedicated, single-purpose function.
- Keep downstream code completely oblivious to alternative execution paths.

## Tests

### CLI code

Exercise logic in-process, off disk — inject the side-effecting dependency (defaulting to the real one, so production is unchanged) instead of spawning the CLI or writing temp files:

- Route commands through an injectable runner (`ctx.execSync`, default `child_process.execSync`) and file reads through injectable content (`config.instances[*].rawDirectives`, else read disk). Examples: `context.js`, `validate.config.js`, `test/rollout.inproc.js`.
- Guard each CLI entry with `if (require.main === module)` and export its function, so tests call it in-process with the fakes.
- Fakes match the command/input and FAIL CLOSED: an unmodeled command throws, so drift surfaces instead of passing silently.
- Keep 1–2 real subprocess smoke tests per entry point (context creation + exit-code propagation; `test/cli.smoke.test.js`).
- Keep injectables minimal — seam only at the boundary to proven system libraries (`fs`, `child_process`), at the highest level that still runs your own logic: enough to cover production code, not so deep the test re-verifies the stdlib or so broad it litters production with seams.
