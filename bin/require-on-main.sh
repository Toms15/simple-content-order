#!/usr/bin/env bash
# Fails unless a commit is on the main branch, so only reviewed code that
# reached main can be released:
#
#   bin/require-on-main.sh <commit> [<main-ref>]
#
# <commit> is the tagged commit (a tag name or SHA works too); <main-ref>
# defaults to origin/main. Both must be in the local clone, so the deploy
# workflow checks out the full history.
set -euo pipefail

fail() {
	echo "$1" >&2
	exit 1
}

[ "$#" -ge 1 ] && [ "$#" -le 2 ] || fail "Usage: $0 <commit> [<main-ref>]"
target="$1"
main="${2:-origin/main}"

commit="$(git rev-parse --verify --quiet "$target^{commit}")" || fail "Cannot find the commit $target."
git rev-parse --verify --quiet "$main^{commit}" > /dev/null || fail "Cannot find $main: fetch the full history (actions/checkout with fetch-depth: 0)."

git merge-base --is-ancestor "$commit" "$main" || fail "Commit $commit is not on $main: tag a commit that was merged to main."
echo "Commit $commit is on $main."
