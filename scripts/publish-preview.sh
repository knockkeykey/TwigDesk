#!/bin/bash
# Publish a working-tree preview without committing unrelated extension changes.
set -euo pipefail
cd "$(dirname "$0")/.."
npm run typecheck
./node_modules/.bin/vite build --config vite.preview.config.ts
test -f dist-preview/index.html
test ! -e dist-preview/manifest.json
test ! -e dist-preview/background.js
test ! -e dist-preview/content.js
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
export GIT_INDEX_FILE="$scratch/index"
git read-tree --empty
git add -f -- dist-preview
set --
if git ls-remote --exit-code --heads origin preview-build >/dev/null; then
  git fetch origin refs/heads/preview-build
  set -- -p "$(git rev-parse FETCH_HEAD)"
fi
email=$(gh api user --jq '"\(.id)+\(.login)@users.noreply.github.com"')
commit=$(git -c user.email="$email" commit-tree "$(git write-tree)" "$@" -m "Publish TwigDesk preview")
unset GIT_INDEX_FILE
git push origin "$commit:refs/heads/preview-build"
gh workflow run preview.yml --ref main -f prebuilt=true
