#!/bin/bash

set -euxo pipefail

#
# glob string pattern for matching filenames to test
# usually *.unit.spec.* or *.unit.integration.spec.* which bundles all matching spec files,
# or more rarely, use specific strings such as `tvs.unit.spec.*` to avoid bundling
# code that are not related to the component that is being tested. However, esbuild bundles so
# fast and error traces are usually easy to follow, that bundling unrelated spec files together
# just works without leading to slow tests or hard to follow logic for flaky tests.
#
SPECPATTERN=$1 # will be used to emit imports

# 
# space separated URL params to be used to filter which bundled spec file to run, examples: 
# - "name=tvs.unit.spec"
# - "dir=filter"
# - or use the URL parameter after clicking on a card dir/file name in http://localhost:3000/testrun.html
#
PATTERNSLIST="" # 
if (($# > 1)); then
	PATTERNSLIST=$2
fi
TESTPORT=3000
if (($# > 2)); then
 TESTPORT=$3
fi

TESTHOST=http://localhost:$TESTPORT
# if [[ "$SPECPATTERN" != *".unit."* && "$TESTPORT" != "6789" ]]; then
# 	./test/pretest.js $TESTHOST
# fi

if [[ ! -f "./test/tape.bundle.js" ]]; then
	# NOTES:
  # - webpack bundling is still needed in github CI, but not for local dev/test spec bundles
	# - assume that the tape lib rarely changes in local testing environment;
	#   this does not affect the CI environment, where the runner will install
	#   from a freshly cloned repo and will always have to create the tape.bundle
	#
	# TODO: 
	# - use a good esbuild node polyfill plugin to avoid having to use webpack,
	#   to bundle and supply tape lib with missing node libs
	npx webpack --config=./webpack.tape.config.mjs
fi

# create soft links in public dir to client coverage report 
# ln -sfn $PWD/.coverage ../public/coverage/client

# re-emit spec file imports
rm -rf ../public/bin/test
TESTFILE=test/internals-test.js
node emitImports.mjs $SPECPATTERN > ./$TESTFILE

ENV=test node esbuild.config.mjs

# Install the browser that puppet.js launches, when it is missing, such as after a puppeteer upgrade that uses a newer
# browser build, or after an npm ci/install with PUPPETEER_SKIP_DOWNLOAD=true. When the browser is already installed,
# this takes less than a second and does not download anything. A failed install does not stop the tests, since
# puppet.js may still find the browser. Skipped when PUPPETEER_EXECUTABLE_PATH is set, such as in CI, where puppet.js
# launches that browser instead.
#
# With PRUNE_PUPPETEER_CACHE=true, such as in a shell profile, the other builds of that browser are then removed from
# the puppeteer cache, so that the builds of past upgrades do not pile up. This is opt-in, since the cache is shared
# by the user's other checkouts and projects, such as a worktree with an older puppeteer version, which would then
# need to install their build again, and a test run of such a checkout at the same time may fail.
if [[ -z "${PUPPETEER_EXECUTABLE_PATH:-}" ]]; then
	# puppet.js uses headless: true, which launches chrome, when there is a sjpp dir next to proteinpaint,
	# or headless: 'shell', which launches chrome-headless-shell
	BROWSER=chrome-headless-shell
	if [[ -d ../../../sjpp ]]; then
		BROWSER=chrome
	fi
	# the output is the name of the build dir, such as mac_arm-158.0.8127.88, and the path of the browser executable
	if BROWSERINFO=$(npx puppeteer browsers install $BROWSER --format '{{platform}}-{{buildId}} {{path}}'); then
		BUILDDIR=${BROWSERINFO%% *}
		BROWSERPATH=${BROWSERINFO#* }
		CACHEDIR=${BROWSERPATH%%/$BROWSER/$BUILDDIR/*}
		if [[ "${PRUNE_PUPPETEER_CACHE:-}" == "true" && -n "$BUILDDIR" && "$CACHEDIR" != "$BROWSERPATH" && -d "$CACHEDIR/$BROWSER/$BUILDDIR" ]]; then
			for dir in "$CACHEDIR/$BROWSER"/*/; do
				# a failed removal, such as in a read-only cache, does not stop the tests
				if [[ "$(basename "$dir")" != "$BUILDDIR" ]] && ! rm -rf "$dir"; then
					echo "WARNING: could not remove the puppeteer cache dir $dir"
				fi
			done
		fi
	else
		echo "WARNING: could not install the puppeteer $BROWSER browser, see the error above"
	fi
fi

rm -f passedTests.txt
# rm -rf .coverage
npx tsx --conditions=sjpp/dev test/puppet.js "$PATTERNSLIST" "$TESTPORT"

# if [[ -d .coverage && -f .coverage/coverage-summary.json ]]; then
#   cp .coverage/coverage-summary.json branch_coverage.json
# fi
