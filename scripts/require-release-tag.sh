#!/usr/bin/env bash
# Fails unless RELEASE_TAG still points at GITHUB_SHA, the commit this Release run built.
# release.yml runs it before each step that publishes, since a moved tag must not name the
# artifacts. Only a tag ruleset closes the moments between a check and the step after it
# (docs/releases.md).
set -euo pipefail

read -r type sha < <(gh api "repos/$GITHUB_REPOSITORY/git/ref/tags/$RELEASE_TAG" --jq '.object.type + " " + .object.sha')
# An annotated tag names a tag object; follow it, and any it names, to the commit.
for _ in 1 2 3 4 5; do
  [[ "$type" == tag ]] || break
  read -r type sha < <(gh api "repos/$GITHUB_REPOSITORY/git/tags/$sha" --jq '.object.type + " " + .object.sha')
done
if [[ "$type" != commit || "$sha" != "$GITHUB_SHA" ]]; then
  echo "::error::$RELEASE_TAG no longer points at the built commit $GITHUB_SHA. Choose a new version."
  exit 1
fi
