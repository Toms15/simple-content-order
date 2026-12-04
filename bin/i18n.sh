#!/usr/bin/env bash
# Regenerates the plugin's language files in languages/ with WP-CLI's i18n
# commands, run in the wp-env `cli` container (start it with `npm run env:start`).
#
#   bash bin/i18n.sh            Rebuild everything:
#                                 1. simple-content-order.pot from the source;
#                                 2. every simple-content-order-<locale>.po
#                                    updated from the .pot (new strings come in
#                                    untranslated, removed ones go);
#                                 3. the .mo of each .po;
#                                 4. the JSON of each .po for the strings of the
#                                    JavaScript files.
#                               Translate the new strings in the .po files, then
#                               run it again so the .mo and JSON pick them up.
#   bash bin/i18n.sh pot <file> Only write a fresh .pot to <file>, a path
#                               relative to the plugin folder (used by the tests
#                               to check the bundled .pot is up to date).
#
# Running it with no string changed leaves the language files as they were:
# a .pot that differs only in its POT-Creation-Date is put back.
set -euo pipefail

cd "$(dirname "$0")/.."

slug="simple-content-order"
dir="languages"
# What does not ship is not translated: the paths .distignore lists (comments
# and blank lines dropped, leading slashes removed), as a comma-separated list.
exclude="$(grep -vE '^[[:space:]]*(#|$)' .distignore | sed 's#^/##' | paste -sd, -)"

wp() {
	npx wp-env run cli --env-cwd="wp-content/plugins/$slug" wp "$@"
}

make_pot() {
	wp i18n make-pot . "$1" --slug="$slug" --domain="$slug" --exclude="$exclude"
}

case "${1:-}" in
	pot)
		if [ -z "${2:-}" ]; then
			echo "Usage: bash bin/i18n.sh pot <file>" >&2
			exit 2
		fi
		make_pot "$2"
		exit 0
		;;
	"") ;;
	*)
		echo "Unknown command: $1" >&2
		exit 2
		;;
esac

# Keep the bundled .pot when only its creation date would change, so that
# update-po, make-mo and make-json below rewrite nothing either.
pot="$dir/$slug.pot"
previous="$(mktemp)"
trap 'rm -f "$previous"' EXIT
if [ -f "$pot" ]; then cp "$pot" "$previous"; fi
make_pot "$pot"
without_date() {
	grep -v '^"POT-Creation-Date: ' "$1"
}
if [ -s "$previous" ] && diff -q <(without_date "$previous") <(without_date "$pot") >/dev/null; then
	cp "$previous" "$pot"
	echo "No string changed: $pot kept as it was."
fi

shopt -s nullglob
po_files=( "$dir/$slug"-*.po )
if [ ${#po_files[@]} -eq 0 ]; then
	echo "No .po files in $dir."
	exit 0
fi

wp i18n update-po "$dir/$slug.pot" "$dir"
wp i18n make-mo "$dir" "$dir"
# The JSON file names carry a hash of the script path: drop the old ones so a
# renamed or removed script leaves nothing behind.
rm -f "$dir/$slug"-*.json
# --no-purge keeps the JavaScript strings in the .po, the source of truth.
wp i18n make-json "$dir" "$dir" --no-purge

echo "Language files in $dir regenerated."
