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

Before the first push of a branch, remove any prefix that a tool added to its name, such as `claude/`
or another `<tool>/`, and any random suffix: rename `claude/dataset-folders-f0d202` to `dataset-folders`
with `git branch -m dataset-folders`. A pushed branch name has no tool name in it and describes the change.
Do not rename a branch that has an open pull request.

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

Follow the Stepdown Rule: place main entry points, public interfaces, and high-level orchestration
functions at the top of the file, and private helper functions below them.

- Order: imports, types, immediate invocation of the main function if any, main and exported functions,
  helpers.
- Name the main function after the file, or `main()`. It should read as a short list of high-level steps,
  each calling a function that has the details.
- Use named function declarations, which can be called ahead of where they are declared.
- Prefer ESM over CommonJS, except for devops or utility scripts.

### Type definitions

For a type whose objects come in different shapes, use a union of object types where each member has
its own discriminant property, a property with a literal type such as `kind: 'image'`, so that a check of
that property narrows the type and a mismatch does not compile.

- The discriminant is part of each member of the union, not a property that is shared outside of it: it
  gives meaning to the object that it is in. `{ kind: 'image'; src: string } | { kind: 'text'; text: string }`,
  not `{ kind: 'image' | 'text' } & ({ src: string } | { text: string })`.
- A member has only the properties that make sense for its discriminant value. Do not model the shapes with
  optional properties, or with a second property that repeats what the discriminant says.
- Derive the type of the discriminant from the union, such as `Content['kind']`, so that the two cannot differ.
- Do not return a bare `true`, `false` or `undefined` next to an object as the other shape of a result.

## Code architecture and patterns

### Router-first pattern (early branching)

To minimize nested `if-else` conditionals and prevent downstream complexity, always use a routing layer at
the earliest possible entry point.

- Classify the intent or request type immediately.
- Hand off execution to a dedicated, single-purpose function.
- Keep downstream code completely oblivious to alternative execution paths.

## Tests

### Location of spec files

Put the spec files of the code files in a dir under its `test` dir: the spec of `dir/abc.ts` is
`dir/test/abc.unit.spec.ts` or `dir/test/abc.integration.spec.ts`, named after the file that it tests.
So `server/src/test` is for the specs of the files directly under `server/src`, not for the specs of
files in its subdirs.

A spec may be elsewhere when there is a reason, such as a spec that covers files of several dirs. Some
existing specs do not follow this pattern yet.

### CLI code

Exercise logic in-process, off disk: inject the side-effecting dependency (defaulting to the real one, so
production is unchanged) instead of spawning the CLI or writing temp files.

- Route commands through an injectable runner, which defaults to the one of `child_process`, and file reads
  through injectable content, which defaults to reading the disk.
- Guard each CLI entry so that it runs only when its file is the one that was started, and export its
  function, so tests call it in-process with the fakes.
- Fakes match the command or input and fail closed: an unmodeled command throws, so drift surfaces instead
  of passing silently.
- Keep 1–2 real subprocess smoke tests per entry point, for the startup and for the exit code.
- Keep injectables minimal: seam only at the boundary to proven system libraries (`fs`, `child_process`),
  at the highest level that still runs your own logic. That is enough to cover production code, not so deep
  that the test re-verifies the standard library, and not so broad that it litters production with seams.
