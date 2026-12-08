#!/bin/bash

# Decides whether a scheduled run of the Publish Dependencies Image workflow should rebuild the deps images,
# so that they pick up the Debian updates that the ppbase `apt-get upgrade` step applies, see the Dockerfile.
# Prints the reason, and `build=true` or `build=false` as the last line, which is also appended to
# $GITHUB_OUTPUT when that is set.
#
# Rebuilds when the last build is
# - at least MAX_AGE_DAYS old (default 14), or
# - at least MIN_AGE_DAYS old (default 7) and the published ppbase image has pending updates in the Debian
#   security archive
#
# Does not rebuild when the root package version is still that of the last build: the images would be published
# under the same version tag, with nothing to commit for the server and full Dockerfiles.
#
# The node base image is pinned by digest, so a rebuild does not change the node version, see
# "Updating the base images" in README.md.
#
# usage: ./checkRebuild.sh, from any dir; requires curl, jq, node and docker
# GH_TOKEN, when set, is used for the GitHub API request

set -euo pipefail

MAX_AGE_DAYS=${MAX_AGE_DAYS:-14}
MIN_AGE_DAYS=${MIN_AGE_DAYS:-7}
REPO=${GITHUB_REPOSITORY:-stjude/proteinpaint}
BASE_IMAGE=${BASE_IMAGE:-ghcr.io/stjude/ppbase:latest}
DEPSDIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

function result {
	echo "build=$1"
	if [[ "${GITHUB_OUTPUT:-}" != "" ]]; then echo "build=$1" >>"$GITHUB_OUTPUT"; fi
	exit 0
}

ROOTVER=$(node -p "require('$DEPSDIR/../../package.json').version")
DEPSVER=$(node -p "require('$DEPSDIR/package.json').version")
if [[ "$ROOTVER" == "$DEPSVER" ]]; then
	echo "the last build was for the current version $ROOTVER: a rebuild would reuse its tag"
	result false
fi

# The publish-deps-image action commits the new deps version to master after each build. Other commits
# may also change deps/package.json, so only its own commits count.
AUTH=()
if [[ "${GH_TOKEN:-}" != "" ]]; then AUTH=(-H "Authorization: Bearer $GH_TOKEN"); fi
LASTBUILD=$(curl -sSf ${AUTH[@]+"${AUTH[@]}"} \
	"https://api.github.com/repos/$REPO/commits?path=container/deps/package.json&sha=master&per_page=30" |
	jq -r '[.[] | select(.commit.message | startswith("Update deps version to"))][0].commit.committer.date // ""')
if [[ "$LASTBUILD" == "" ]]; then
	echo "no deps version commit in the last 30 changes of container/deps/package.json"
	result true
fi
AGE_DAYS=$(node -p "Math.floor((Date.now() - Date.parse('$LASTBUILD')) / 86400000)")
echo "the last build was on $LASTBUILD, $AGE_DAYS days ago, for version $DEPSVER"

if ((AGE_DAYS >= MAX_AGE_DAYS)); then
	echo "it is at least $MAX_AGE_DAYS days old"
	result true
fi
if ((AGE_DAYS < MIN_AGE_DAYS)); then
	echo "it is less than $MIN_AGE_DAYS days old"
	result false
fi

# a simulated upgrade lists each package as `Inst <name> [<installed>] (<candidate> <origin> [<arch>])`
# a failed docker or apt-get command stops the script; only grep finding no line is not an error
UPGRADES=$(docker run --rm --user 0 --entrypoint sh "$BASE_IMAGE" -c 'apt-get update -qq >/dev/null && apt-get -s upgrade')
PENDING=$(grep -c '^Inst .*Debian-Security' <<<"$UPGRADES" || true)
if ((PENDING > 0)); then
	echo "$BASE_IMAGE has pending Debian updates"
	result true
fi
echo "$BASE_IMAGE has no pending Debian updates that call for an earlier rebuild"
result false
