#!/usr/bin/env bash
#
# Walks the owner through the steps only a person can take to publish Sortline
# on WordPress.org: building the 1.0.0 zip, submitting it with the slug
# `sortline`, waiting for approval, protecting the release (the wordpress-org
# environment, a rule on who may push version tags, the SVN secrets), a dry run
# of the deploy, pushing the version tag and checking the published page.
#
#   bash bin/wporg-wizard.sh            start, or resume from the saved stage
#   bash bin/wporg-wizard.sh status     list the stages and which are done
#   bash bin/wporg-wizard.sh reset      forget the saved progress
#
# (`npm run wporg:wizard` runs the first.) Every stage can be run, skipped or
# repeated. The stages done so far are saved, one "stage version" per line, in
# .git/wporg-wizard-state (WPORG_WIZARD_STATE overrides the path): inside .git,
# so never committed, and holding stage names and versions only, no value the
# owner types.
# The SVN password is read hidden and goes only to GitHub, through gh's
# standard input: it is never printed, passed as an argument or written to a
# file. Adapted from scripts/wporg-wizard.sh of Toms15/dotnote-for-acf.
#
# Runs on the bash macOS ships (3.2). Every stage sits inside a function and
# the last line calls main, so bash parses the whole file before the first
# prompt and an edit made mid-run can't break the run.

set -euo pipefail

# xtrace (bash -x, SHELLOPTS=xtrace) would echo every command with its values,
# the SVN password included: refuse to run under it.
case $- in
	*x*) set +x; printf '  ⚠ The wizard does not run with xtrace (bash -x): it would print the SVN password.\n' >&2; exit 1 ;;
esac

# ──────────────────────────────────────────────────────────────────────────
# Output and prompts
# ──────────────────────────────────────────────────────────────────────────

if [[ -t 1 ]] && command -v tput >/dev/null 2>&1 && [[ "$(tput colors 2>/dev/null || echo 0)" -ge 8 ]]; then
	BOLD=$(tput bold); DIM=$(tput dim); RESET=$(tput sgr0)
	BLUE=$(tput setaf 4); GREEN=$(tput setaf 2); YELLOW=$(tput setaf 3)
else
	BOLD=""; DIM=""; RESET=""; BLUE=""; GREEN=""; YELLOW=""
fi

# _clear wipes the terminal so only the current stage is on screen. No-op when
# the output isn't a terminal, so piped logs stay readable.
_clear() {
	[[ -t 1 ]] || return 0
	if command -v tput >/dev/null 2>&1 && tput clear 2>/dev/null; then return 0; fi
	printf '\033[2J\033[3J\033[H'
}

say()  { printf '  %s\n' "$1"; }
step() { printf '  %s•%s %s\n' "$BLUE" "$RESET" "$1"; }
note() { printf '  %s%s%s\n' "$DIM" "$1" "$RESET"; }
warn() { printf '  %s⚠ %s%s\n' "$YELLOW" "$1" "$RESET"; }
ok()   { printf '  %s✓%s %s\n' "$GREEN" "$RESET" "$1"; }

# fail "msg" stops the wizard with an error. The stage it stops in stays not
# done, so the next run resumes there. It writes to stderr, so a fail inside
# $(…) still reaches the owner, and set -e then stops the wizard.
fail() { { printf '\n'; warn "$1"; printf '\n'; } >&2; exit 1; }

# need CMD fails unless CMD is installed.
need() { command -v "$1" >/dev/null 2>&1 || fail "$1 is required: install it and re-run."; }

# open_url URL opens it in the owner's browser, cross-platform incl. WSL.
open_url() {
	local url="$1"
	printf '  %s↗ opening%s %s\n' "$GREEN" "$RESET" "$url"
	{ if   command -v wslview      >/dev/null 2>&1; then wslview "$url"
	  elif command -v explorer.exe >/dev/null 2>&1; then explorer.exe "$url"
	  elif command -v xdg-open     >/dev/null 2>&1; then xdg-open "$url"
	  elif command -v open         >/dev/null 2>&1; then open "$url"
	  else false; fi
	} >/dev/null 2>&1 || warn "couldn't open a browser, so visit it manually: $url"
}

# pause "msg" waits for the owner to confirm the manual part is done.
pause() {
	printf '  %s%s%s ' "$DIM" "${1:-Press Enter to continue}" "$RESET"
	read -r _ || true
}

# confirm "question" is a y/N gate; succeeds on yes. End of input is a no.
confirm() {
	local reply=""
	printf '  %s? %s [y/N]%s ' "$YELLOW" "$1" "$RESET"
	read -r reply || true
	[[ "$reply" =~ ^[Yy] ]]
}

# ask VAR "Prompt" reads a visible value into VAR. Fails at end of input.
ask() {
	local input=""
	printf '  %s%s%s ' "$BOLD" "$2" "$RESET"
	read -r input || [[ -n "$input" ]] || return 1
	printf -v "$1" '%s' "$input"
}

# ask_secret VAR "Prompt" reads a hidden value into VAR: never echoed, never
# printed. Fails at end of input.
ask_secret() {
	local input=""
	printf '  %s%s%s ' "$BOLD" "$2" "$RESET"
	read -rs input || [[ -n "$input" ]] || { printf '\n'; return 1; }
	printf '\n'
	printf -v "$1" '%s' "$input"
}

# ──────────────────────────────────────────────────────────────────────────
# Saved progress
# ──────────────────────────────────────────────────────────────────────────

# The stages, in order: id and title. The id is what the state file stores.
STAGE_IDS=(build submit approval environment secrets dryrun tag verify)
STAGE_TITLES=(
	"Build the zip"
	"Submit it to WordPress.org"
	"Wait for the approval"
	"Protect the release"
	"SVN credentials"
	"Dry run of the deploy"
	"Tag and deploy"
	"Check the published page"
)
TOTAL_STAGES=${#STAGE_IDS[@]}

# Stages done once for the plugin; the others are done again for each version.
ONCE_STAGES=" submit approval environment secrets "

# is_done ID succeeds when stage ID is recorded as done: for any version if it
# is done once, for VERSION otherwise. Each line of the state file is "ID VERSION".
is_done() {
	[[ -f "$STATE_FILE" ]] || return 1
	if [[ "$ONCE_STAGES" == *" $1 "* ]]; then
		grep -q "^$1 " "$STATE_FILE"
	else
		grep -qxF "$1 $VERSION" "$STATE_FILE"
	fi
}

# mark_done ID records stage ID as done for VERSION.
mark_done() {
	is_done "$1" && return 0
	printf '%s %s\n' "$1" "$VERSION" >> "$STATE_FILE"
}

# first_pending prints the 1-based number of the first stage not done, or
# TOTAL_STAGES + 1 when all are.
first_pending() {
	local i
	for (( i = 0; i < TOTAL_STAGES; i++ )); do
		is_done "${STAGE_IDS[$i]}" || { printf '%s' $((i + 1)); return; }
	done
	printf '%s' $((TOTAL_STAGES + 1))
}

print_status() {
	local i mark
	printf '\n  %sSortline %s on WordPress.org · progress%s\n\n' "$BOLD" "$VERSION" "$RESET"
	for (( i = 0; i < TOTAL_STAGES; i++ )); do
		if is_done "${STAGE_IDS[$i]}"; then mark="${GREEN}✓ done${RESET}"; else mark="${DIM}· to do${RESET}"; fi
		printf '  %s/%s  %-28s %s\n' $((i + 1)) "$TOTAL_STAGES" "${STAGE_TITLES[$i]}" "$mark"
	done
	printf '\n  %s%s%s\n\n' "$DIM" "$STATE_FILE" "$RESET"
}

# ──────────────────────────────────────────────────────────────────────────
# Repository, GitHub and WordPress.org helpers
# ──────────────────────────────────────────────────────────────────────────

REPO="${WPORG_WIZARD_REPO:-Toms15/sortline}"
SLUG="sortline"
SVN_URL="https://plugins.svn.wordpress.org/$SLUG"
PLUGIN_PAGE="https://wordpress.org/plugins/$SLUG/"
PLUGIN_API="https://api.wordpress.org/plugins/info/1.2/?action=plugin_information&request%5Bslug%5D=$SLUG"
ZIP="build/$SLUG.zip"
ENVIRONMENT="wordpress-org"
TAG_PATTERN='*.*.*'
ENV_SETTINGS="https://github.com/$REPO/settings/environments"
RERUN="bash bin/wporg-wizard.sh"

# readme_field NAME prints a header field of readme.txt.
readme_field() { sed -n "s/^$1: *//p" readme.txt | head -n 1; }

# short_description prints the readme's short description: the first line
# after the header block.
short_description() { awk 'NR > 1 && /^$/ { seen = 1; next } seen && NF { print; exit }' readme.txt; }

# plugin_version prints the Version header of sortline.php.
plugin_version() { sed -n 's/^[ *]*Version:[[:space:]]*//p' sortline.php | head -n 1 | tr -d '[:space:]'; }

# http_status URL prints the HTTP status of a HEAD request to URL, or 000
# when the server can't be reached.
http_status() {
	local code
	code=$(curl -s -o /dev/null -I -w '%{http_code}' "$1") || true
	printf '%s' "${code:-000}"
}

# svn_status prints "approved", "pending" (no SVN repository yet) or fails
# when WordPress.org can't be reached.
svn_status() {
	local code
	code=$(http_status "$SVN_URL/")
	case "$code" in
		200) printf 'approved' ;;
		404) printf 'pending' ;;
		*) fail "couldn't reach $SVN_URL (HTTP $code): check your network and re-run." ;;
	esac
}

# require_tag_free fails unless tags/VERSION is missing from the SVN repository.
require_tag_free() {
	local code
	code=$(http_status "$SVN_URL/tags/$VERSION/")
	case "$code" in
		404) ok "tags/$VERSION is free" ;;
		200) fail "tags/$VERSION already exists on WordPress.org: bump the version (README, Release) first." ;;
		*) fail "couldn't reach $SVN_URL/tags/$VERSION/ (HTTP $code): check your network and re-run." ;;
	esac
}

# remote_tag_sha prints the commit tag VERSION points at on origin, or nothing.
remote_tag_sha() {
	git ls-remote --tags origin \
		| awk -v t="refs/tags/$VERSION" '$2 == t { s = $1 } $2 == t "^{}" { p = $1 } END { print (p != "" ? p : s) }'
}

# set_env_secret NAME reads the value from standard input and sets it as a
# secret of the wordpress-org environment (never a repository secret: see the
# README, Release). The value goes to gh through standard input only.
set_env_secret() {
	gh secret set "$1" --env "$ENVIRONMENT" --repo "$REPO" >/dev/null \
		|| fail "couldn't set $1: check 'gh auth status' and re-run."
	ok "set environment secret $1"
}

# deploy_run EVENT [TAG] prints "id status conclusion" of the newest deploy.yml
# run of EVENT for commit SHA (for a tag push, of tag TAG), or nothing.
deploy_run() {
	local tag="${2:-}"
	gh run list --repo "$REPO" --workflow deploy.yml --event "$1" --commit "$SHA" --limit 20 \
		--json databaseId,headBranch,status,conclusion \
		--jq "[.[] | select(\"$tag\" == \"\" or .headBranch == \"$tag\")] | sort_by(.databaseId) | last
			| select(. != null) | \"\(.databaseId) \(.status) \(.conclusion)\""
}

# run_id_of EVENT [TAG] sets RUN_ID to the id deploy_run finds, or 0.
run_id_of() {
	local run
	run=$(deploy_run "$@") || fail "couldn't list the deploy runs: check 'gh auth status' and re-run."
	RUN_ID="${run%% *}"; RUN_ID="${RUN_ID:-0}"
}

# wait_new_run EVENT AFTER [TAG] waits for a deploy run newer than run id AFTER
# and sets RUN_ID to it. Run ids only grow, so this needs no clock.
wait_new_run() {
	local event="$1" after="$2" tries=0
	RUN_ID=0
	while (( RUN_ID <= after )); do
		(( tries < 30 )) || fail "no deploy run showed up: look in the Actions tab."
		sleep "${WPORG_WIZARD_POLL:-2}"; tries=$((tries + 1))
		run_id_of "$event" "${3:-}"
	done
}

# follow_run ID HINT follows run ID to the end; HINT says what to do if it fails.
follow_run() {
	note "https://github.com/$REPO/actions/runs/$1"
	if gh run watch "$1" --repo "$REPO" --exit-status >/dev/null; then
		ok "run $1 passed"
	else
		fail "run $1 failed: open it to see why. $2"
	fi
}

# require_pr_ci_green fails unless SHA is the merge of a pull request whose
# checks all passed and whose files are exactly SHA's. CI runs on pull
# requests only (.github/workflows/test.yml), never on main, so the pull
# request's run is the one that counts; and main has no rule that a pull
# request be up to date before merging, so a merge can join changes that CI
# never ran together: then the trees differ, and the owner decides.
require_pr_ci_green() {
	local pr result head checks
	pr=$(gh api "repos/$REPO/commits/$SHA/pulls" \
		--jq "[.[] | select(.merged_at != null and .merge_commit_sha == \"$SHA\")] | first | .number // empty") \
		|| fail "couldn't read the pull requests of $SHA: check 'gh auth status' and re-run."
	[[ -n "$pr" ]] || fail "main is at $SHA, which no merged pull request produced: CI runs only on pull requests, so release a commit that a pull request merged."
	result=$(gh pr view "$pr" --repo "$REPO" --json headRefOid,statusCheckRollup \
		--jq '.headRefOid + " " + ([.statusCheckRollup[] | (.conclusion // .state // "PENDING") | ascii_upcase]
			| if length == 0 then "none"
			  elif all(. == "SUCCESS" or . == "SKIPPED" or . == "NEUTRAL") then "green"
			  else "red" end)') \
		|| fail "couldn't read the checks of pull request #$pr: check 'gh auth status' and re-run."
	read -r head checks <<<"$result"
	case "$checks" in
		green) ok "CI passed on pull request #$pr, merged as this commit" ;;
		none) fail "pull request #$pr has no checks: CI must pass before a release." ;;
		*) fail "CI on pull request #$pr did not pass: fix main first." ;;
	esac
	git fetch --quiet origin "refs/pull/$pr/head" \
		|| fail "couldn't fetch pull request #$pr from origin: check your network and access, then re-run."
	if [[ "$(git rev-parse "$SHA^{tree}")" == "$(git rev-parse "$head^{tree}")" ]]; then
		ok "main holds exactly the files CI tested on pull request #$pr"
	else
		warn "main's files differ from those CI tested on pull request #$pr: main moved on"
		warn "while it was open, and the merge joins changes CI never ran together."
		note "Safer: open a pull request that brings nothing new (or merge the next one up to"
		note "date with main), let CI pass on it, merge it and re-run this stage."
		confirm "Release main as it is anyway?" || fail "not tagged: release a commit CI tested, then re-run."
	fi
}

preflight() {
	need git; need gh; need npm; need node; need curl
	locate
	gh auth status >/dev/null 2>&1 || fail "gh isn't logged in: run 'gh auth login' and re-run."
	[[ "$(git branch --show-current)" == "main" ]] || fail "check out main first (git switch main)."
	[[ -z "$(git status --porcelain)" ]] || fail "the working tree has changes: commit or stash them first."
	git fetch --quiet origin main || fail "couldn't fetch origin/main: check your network and access, then re-run."
	SHA=$(git rev-parse HEAD)
	[[ "$SHA" == "$(git rev-parse origin/main)" ]] || fail "main isn't in sync with origin/main: git pull first."
	VERSION=$(plugin_version); WPORG_USER=$(readme_field Contributors)
	[[ -n "$VERSION" && -n "$WPORG_USER" ]] || fail "couldn't read the Version header of sortline.php or the Contributors of readme.txt."
	# deploy.yml only deploys tags matching [0-9]+.[0-9]+.[0-9]+.
	[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "the Version header is '$VERSION': use a bare X.Y.Z (e.g. 1.0.0), the only tags that deploy."
}

# ──────────────────────────────────────────────────────────────────────────
# Stages: each returns success when its work is done, and is then recorded.
# ──────────────────────────────────────────────────────────────────────────

stage_build() {
	say "We build the distributable from main: the file WordPress.org reviews."
	node bin/release-check.mjs "$VERSION" >/dev/null \
		|| fail "the files disagree on version $VERSION: run 'node bin/release-check.mjs $VERSION' to see where."
	ok "version $VERSION agrees in sortline.php and readme.txt"
	step "Running npm run zip …"
	npm run --silent zip >/dev/null || fail "npm run zip failed: run it by hand to see why."
	[[ -f "$ZIP" ]] || fail "$ZIP is missing after the build."
	ok "built $ZIP ($(du -h "$ZIP" | cut -f1 | tr -d ' '))"
	note "Plugin Check and the tests ran in CI on the pull request merged into main."
}

stage_submit() {
	[[ -f "$ZIP" ]] || fail "$ZIP is missing: repeat stage 1 first."
	open_url "https://login.wordpress.org/"
	step "Log in as $WPORG_USER (the readme's Contributors) and make sure its email is"
	step "confirmed: the review mail goes there. Set up two-factor authentication if"
	step "WordPress.org offers it (Edit profile > Account & Security)."
	pause "Logged in? Press Enter to open the submission form"
	open_url "https://wordpress.org/plugins/developers/add/"
	say ""
	say "${BOLD}What to give the form${RESET}"
	say "  Zip file:          $PWD/$ZIP"
	say "  Plugin name:       Sortline"
	say "  Slug to request:   $SLUG"
	say "  Description:       $(short_description)"
	say "  Source code:       https://github.com/$REPO"
	say ""
	say "${BOLD}Note to paste${RESET} (in the form's notes, or in a reply to the confirmation email):"
	say ""
	say "  Please assign this plugin the slug \"$SLUG\", matching its name \"Sortline\""
	say "  (no descriptor in the name). Source code: https://github.com/$REPO"
	say ""
	step "Read the guidelines, tick the confirmation boxes, upload the zip and submit."
	step "Check the slug the confirmation shows: it must be exactly $SLUG."
	warn "The slug can't change once the plugin is approved: if it shows another one,"
	warn "reply to the confirmation email right away with the note above."
	confirm "Submitted, with slug $SLUG requested?" || fail "submit it, then re-run: $RERUN"
	say ""
	say "WordPress.org reviews it now, which can take days or weeks. Answer every"
	say "review email from $WPORG_USER's mailbox."
}

stage_approval() {
	say "Approval creates the plugin's SVN repository: we look for it."
	local approval
	approval=$(svn_status)
	if [[ "$approval" != "approved" ]]; then
		note "$SVN_URL doesn't exist yet."
		say ""
		say "Not approved yet. Your progress is saved: when the approval email arrives, run"
		say ""
		say "  $RERUN"
		say ""
		say "and the wizard resumes here."
		exit 0
	fi
	ok "found $SVN_URL"
	require_tag_free
}

# ensure_environment creates the wordpress-org environment if missing and
# limits it to the single tag rule *.*.*.
ensure_environment() {
	local custom rules
	if gh api "repos/$REPO/environments/$ENVIRONMENT" >/dev/null 2>&1; then
		ok "environment $ENVIRONMENT exists"
	else
		confirm "Create the environment $ENVIRONMENT on $REPO?" || fail "the deploy needs it: re-run when ready."
		gh api -X PUT "repos/$REPO/environments/$ENVIRONMENT" --input - >/dev/null <<'JSON' || fail "couldn't create the environment."
{ "deployment_branch_policy": { "protected_branches": false, "custom_branch_policies": true } }
JSON
		ok "created environment $ENVIRONMENT"
	fi
	custom=$(gh api "repos/$REPO/environments/$ENVIRONMENT" --jq '.deployment_branch_policy.custom_branch_policies // false') \
		|| fail "couldn't read the environment $ENVIRONMENT: check 'gh auth status' and re-run."
	[[ "$custom" == "true" ]] || fail "$ENVIRONMENT doesn't limit which refs deploy: in $ENV_SETTINGS > $ENVIRONMENT, set Deployment branches and tags to 'Selected branches and tags', then re-run."
	rules=$(gh api "repos/$REPO/environments/$ENVIRONMENT/deployment-branch-policies" --paginate \
		--jq '.branch_policies[] | "\(.type // "branch") \(.name)"') \
		|| fail "couldn't read the deployment rules of $ENVIRONMENT: check 'gh auth status' and re-run."
	case "$rules" in
		"tag $TAG_PATTERN") ok "only the tag rule $TAG_PATTERN may deploy to it" ;;
		"")
			confirm "Add the tag rule $TAG_PATTERN to $ENVIRONMENT, so only version tags can deploy?" \
				|| fail "the deploy needs that rule: re-run when ready."
			gh api -X POST "repos/$REPO/environments/$ENVIRONMENT/deployment-branch-policies" \
				-f name="$TAG_PATTERN" -f type=tag >/dev/null || fail "couldn't add the tag rule $TAG_PATTERN."
			ok "added the tag rule $TAG_PATTERN" ;;
		*) fail "$ENVIRONMENT has deployment rules other than the one tag rule $TAG_PATTERN (${rules//$'\n'/, }): keep only that rule in $ENV_SETTINGS > $ENVIRONMENT, then re-run." ;;
	esac
}

# env_tag_only succeeds when only the tag rule *.*.* may deploy to the
# environment: selected branches and tags (not all branches, not protected
# branches), and that one rule, no branch.
env_tag_only() {
	local policy rules
	policy=$(gh api "repos/$REPO/environments/$ENVIRONMENT" \
		--jq '"\(.deployment_branch_policy.protected_branches // false) \(.deployment_branch_policy.custom_branch_policies // false)"') \
		|| fail "couldn't read the environment $ENVIRONMENT: check 'gh auth status' and re-run."
	[[ "$policy" == "false true" ]] || return 1
	rules=$(gh api "repos/$REPO/environments/$ENVIRONMENT/deployment-branch-policies" --paginate \
		--jq '.branch_policies[] | "\(.type // "branch") \(.name)"') \
		|| fail "couldn't read the deployment rules of $ENVIRONMENT: check 'gh auth status' and re-run."
	[[ "$rules" == "tag $TAG_PATTERN" ]]
}

# has_tag_ruleset succeeds when an active tag ruleset restricts creating tags
# that match *.*.*.
has_tag_ruleset() {
	local id ids match
	ids=$(gh api "repos/$REPO/rulesets" --jq '.[] | select(.target == "tag" and .enforcement == "active") | .id') || return 1
	for id in $ids; do
		match=$(gh api "repos/$REPO/rulesets/$id" \
			--jq "select((.conditions.ref_name.include // []) | any(. == \"refs/tags/$TAG_PATTERN\" or . == \"~ALL\"))
				| select([.rules[].type] | index(\"creation\"))
				| .id") || return 1
		[[ -n "$match" ]] && return 0
	done
	return 1
}

# has_reviewers succeeds when the environment requires a reviewer.
has_reviewers() {
	local found
	found=$(gh api "repos/$REPO/environments/$ENVIRONMENT" \
		--jq '.protection_rules[]? | select(.type == "required_reviewers") | .type') || return 1
	[[ -n "$found" ]]
}

add_tag_ruleset() {
	gh api -X POST "repos/$REPO/rulesets" --input - >/dev/null <<JSON || fail "couldn't create the tag ruleset."
{
	"name": "Release tags",
	"target": "tag",
	"enforcement": "active",
	"bypass_actors": [ { "actor_id": 5, "actor_type": "RepositoryRole", "bypass_mode": "always" } ],
	"conditions": { "ref_name": { "include": [ "refs/tags/$TAG_PATTERN" ], "exclude": [] } },
	"rules": [ { "type": "creation" }, { "type": "update" }, { "type": "deletion" } ]
}
JSON
	ok "added the tag ruleset \"Release tags\": only repository admins may create, move or delete $TAG_PATTERN tags"
}

add_reviewer() {
	local me body
	me=$(gh api user --jq .id) || fail "couldn't read your GitHub user: check 'gh auth status' and re-run."
	# A PUT replaces the environment's settings: the body repeats the tag-only
	# policy, the reviewers already there and the wait timer. Self-review stays
	# allowed, or the owner could never approve their own release.
	body=$(gh api "repos/$REPO/environments/$ENVIRONMENT" --jq "{
		reviewers: ([.protection_rules[]? | select(.type == \"required_reviewers\") | .reviewers[]?
			| {type, id: .reviewer.id}] + [{type: \"User\", id: $me}] | unique_by([.type, .id])),
		wait_timer: ([.protection_rules[]? | select(.type == \"wait_timer\") | .wait_timer] | first // 0),
		prevent_self_review: false,
		deployment_branch_policy: {protected_branches: false, custom_branch_policies: true}
	}") || fail "couldn't read the environment $ENVIRONMENT: check 'gh auth status' and re-run."
	printf '%s' "$body" | gh api -X PUT "repos/$REPO/environments/$ENVIRONMENT" --input - >/dev/null \
		|| fail "couldn't add the required reviewer."
	ok "added you as required reviewer: every deploy waits for your approval in the Actions tab"
}

stage_environment() {
	say "The deploy publishes from the $ENVIRONMENT environment, which only version"
	say "tags may use; its secrets reach only the commit step."
	ensure_environment
	say ""
	say "A tag push reads deploy.yml and bin/require-on-main.sh from the tagged commit, so"
	say "anyone who can push a tag could tag a commit off main with those files changed."
	say "The 'only from main' check holds only with at least one of these:"
	say "  1. a tag ruleset: only repository admins may push $TAG_PATTERN tags;"
	say "  2. a required reviewer on $ENVIRONMENT: each deploy waits for your approval."
	local ruleset=0 reviewers=0
	if has_tag_ruleset; then ruleset=1; ok "a tag ruleset protects $TAG_PATTERN"; fi
	if has_reviewers; then reviewers=1; ok "$ENVIRONMENT requires a reviewer"; fi
	if (( ! ruleset )) && confirm "Add the tag ruleset (recommended)?"; then add_tag_ruleset; ruleset=1; fi
	if (( ! reviewers )) && confirm "Add yourself as required reviewer of $ENVIRONMENT?"; then add_reviewer; reviewers=1; fi
	(( ruleset || reviewers )) \
		|| fail "the release needs at least one of the two protections: re-run when ready, or set it in the repository settings (Rules > Rulesets, or Environments > $ENVIRONMENT)."
}

stage_secrets() {
	local have SVN_USERNAME="" SVN_PASSWORD=""
	have=$(gh secret list --env "$ENVIRONMENT" --repo "$REPO" --json name \
		--jq '[.[].name] | map(select(. == "SVN_USERNAME" or . == "SVN_PASSWORD")) | length') \
		|| fail "couldn't list the secrets of $ENVIRONMENT: check 'gh auth status' and re-run."
	if [[ "$have" == "2" ]] && ! confirm "SVN_USERNAME and SVN_PASSWORD are already set. Replace them?"; then
		note "Keeping the current secrets."
		return 0
	fi
	say "SVN usernames are case-sensitive: give the username you log into WordPress.org"
	say "with, letter case included. It can differ from the profile address ($WPORG_USER)."
	ask SVN_USERNAME "WordPress.org username [Enter for $WPORG_USER]:" || fail "no username entered."
	SVN_USERNAME="${SVN_USERNAME:-$WPORG_USER}"
	say "WordPress.org uses a separate SVN password, generated in your profile."
	open_url "https://profiles.wordpress.org/me/profile/edit/group/3/?screen=svn-password"
	step "If that page doesn't open on it: Edit profile > Account & Security > SVN credentials."
	step "Generate a new SVN password and copy it (it's shown once)."
	ask_secret SVN_PASSWORD "Paste the SVN password (hidden):" || fail "no password entered."
	[[ -n "$SVN_PASSWORD" ]] || fail "no password entered."
	if ! confirm "Set SVN_USERNAME ($SVN_USERNAME) and SVN_PASSWORD on the $ENVIRONMENT environment?"; then
		SVN_PASSWORD=""
		fail "secrets not set: the deploy needs them, re-run when ready."
	fi
	printf '%s' "$SVN_USERNAME" | set_env_secret SVN_USERNAME
	printf '%s' "$SVN_PASSWORD" | set_env_secret SVN_PASSWORD
	SVN_PASSWORD=""
}

stage_dryrun() {
	say "The dry run builds the zip on main, checks the version and stages the SVN copy,"
	say "without committing. It doesn't log into SVN: only the real deploy checks the"
	say "SVN credentials."
	confirm "Start the dry run of Deploy to WordPress.org on main?" || fail "not started: run or skip this stage when ready."
	run_id_of workflow_dispatch; local before="$RUN_ID"
	gh workflow run deploy.yml --repo "$REPO" --ref main >/dev/null || fail "couldn't start the dry run."
	step "Waiting for it to finish (a few minutes) …"
	wait_new_run workflow_dispatch "$before"
	follow_run "$RUN_ID" "Fix the cause, then repeat this stage: $RERUN"
	note "Its log lists what tags/$VERSION and assets/ would get: skim it if you like."
}

# require_release_ready checks, whatever stages were skipped, what a tag push
# needs and can't take back: the plugin approved, the wordpress-org
# environment open to version tags only and protected, its two SVN secrets set.
require_release_ready() {
	local have approval
	approval=$(svn_status)
	[[ "$approval" == "approved" ]] || fail "$SVN_URL doesn't exist yet: the plugin isn't approved (stage 3)."
	ok "the plugin is approved"
	gh api "repos/$REPO/environments/$ENVIRONMENT" >/dev/null 2>&1 \
		|| fail "there is no $ENVIRONMENT environment: complete stage 4 first."
	env_tag_only \
		|| fail "$ENVIRONMENT lets more than the tag rule $TAG_PATTERN deploy (all branches, protected branches, or another rule): complete stage 4 first."
	ok "only $TAG_PATTERN tags may deploy to $ENVIRONMENT"
	has_tag_ruleset || has_reviewers \
		|| fail "neither a tag ruleset nor a required reviewer protects the release: complete stage 4 first."
	ok "the release is protected by a tag ruleset or a required reviewer"
	have=$(gh secret list --env "$ENVIRONMENT" --repo "$REPO" --json name \
		--jq '[.[].name] | map(select(. == "SVN_USERNAME" or . == "SVN_PASSWORD")) | length') \
		|| fail "couldn't list the secrets of $ENVIRONMENT: check 'gh auth status' and re-run."
	[[ "$have" == "2" ]] || fail "SVN_USERNAME and SVN_PASSWORD aren't both set on $ENVIRONMENT: complete stage 5 first."
	ok "SVN_USERNAME and SVN_PASSWORD are set"
}

stage_tag() {
	local tagged run status conclusion tries
	say "Release commit: main at $(git log -1 --format='%h %s' "$SHA")"
	require_release_ready
	require_pr_ci_green
	tagged=$(remote_tag_sha) || fail "couldn't read the tags on origin: check your network and access, then re-run."
	if [[ -n "$tagged" ]]; then
		# A re-run after a failed deploy: the tag is out, so retry its run instead of pushing.
		[[ "$tagged" == "$SHA" ]] || fail "tag $VERSION on origin points at another commit ($tagged): bump the version (README, Release)."
		ok "tag $VERSION is already on origin at this commit"
		run=$(deploy_run push "$VERSION") || fail "couldn't list the deploy runs: check 'gh auth status' and re-run."
		[[ -n "$run" ]] || fail "tag $VERSION has no deploy run: look in the Actions tab."
		read -r RUN_ID status conclusion <<<"$run"
		if [[ "$status" != "completed" ]]; then
			step "Its deploy run $RUN_ID is still going; following it …"
		elif [[ "$conclusion" == "success" ]]; then
			ok "its deploy run $RUN_ID already passed"
			RUN_ID=""
		else
			warn "Its deploy run $RUN_ID ended with: $conclusion."
			note "https://github.com/$REPO/actions/runs/$RUN_ID"
			warn "Re-running it publishes $VERSION to WordPress.org. A release can't be taken back."
			confirm "Re-run the failed jobs of run $RUN_ID, with the current SVN secrets?" || fail "not re-run: re-run this stage when ready."
			gh run rerun "$RUN_ID" --failed --repo "$REPO" >/dev/null || fail "couldn't re-run run $RUN_ID: re-run it from the Actions tab."
			tries=0
			while [[ "$status" == "completed" ]]; do
				(( tries < 30 )) || fail "run $RUN_ID didn't restart: look in the Actions tab."
				sleep "${WPORG_WIZARD_POLL:-2}"; tries=$((tries + 1))
				status=$(gh run view "$RUN_ID" --repo "$REPO" --json status --jq .status) \
					|| fail "couldn't read run $RUN_ID: check 'gh auth status' and re-run."
			done
			step "Following the re-run …"
		fi
	else
		warn "Pushing the tag publishes $VERSION to WordPress.org. A release can't be taken back."
		confirm "Push tag $VERSION and deploy?" || fail "not tagged: re-run when ready."
		if git rev-parse -q --verify "refs/tags/$VERSION" >/dev/null; then
			[[ "$(git rev-parse "$VERSION^{commit}")" == "$SHA" ]] || fail "the local tag $VERSION is on another commit: delete it (git tag -d $VERSION) and re-run."
		else
			git tag "$VERSION" "$SHA" || fail "couldn't create the tag $VERSION."
		fi
		run_id_of push "$VERSION"; local before="$RUN_ID"
		# The pre-push hook (lefthook.yml) would start wp-env and run the suite:
		# CI on the pull request is the check that counts.
		LEFTHOOK=0 git push --quiet origin "refs/tags/$VERSION" || fail "couldn't push the tag."
		ok "pushed tag $VERSION"
		step "Following the deploy …"
		if has_reviewers; then
			warn "$ENVIRONMENT requires a reviewer: approve the run in the Actions tab when it asks."
		fi
		wait_new_run push "$before" "$VERSION"
	fi
	[[ -z "$RUN_ID" ]] || follow_run "$RUN_ID" "Fix the cause (a rejected login? repeat stage 5 to replace the SVN secrets), then repeat this stage: it offers to re-run the deploy."
}

stage_verify() {
	local published
	say "We ask the WordPress.org API which version it serves."
	while :; do
		published=$(curl -sf "$PLUGIN_API" | sed -n 's/.*"version":"\([^"]*\)".*/\1/p' | head -n 1) || published=""
		if [[ "$published" == "$VERSION" ]]; then ok "WordPress.org serves $SLUG $VERSION"; break; fi
		note "WordPress.org serves ${published:-no version yet}: the page can take a few minutes to refresh."
		confirm "Check again?" || fail "not published yet: repeat this stage later."
		sleep "${WPORG_WIZARD_POLL:-2}"
	done
	open_url "$PLUGIN_PAGE"
	step "Check the version, the description, the screenshots, the icon and the banner."
	note "Icons and banners sometimes take longer to show than the rest."
	confirm "Does the page look right?" || fail "fix what's wrong in a new release, then repeat this stage."
}

# ──────────────────────────────────────────────────────────────────────────
# Driver
# ──────────────────────────────────────────────────────────────────────────

# run_stage N runs stage N (1-based) after asking whether to run, skip or (if
# done) repeat it; records it as done when it succeeds.
run_stage() {
	local i=$(($1 - 1)) id title reply=""
	id="${STAGE_IDS[$i]}"; title="${STAGE_TITLES[$i]}"
	_clear
	printf '\n%s%s▸ Stage %s/%s · %s%s\n' "$BOLD" "$BLUE" "$1" "$TOTAL_STAGES" "$title" "$RESET"
	if is_done "$id"; then
		printf '  %s✓ done already.%s [Enter] skip · r repeat · q quit ' "$GREEN" "$RESET"
		read -r reply || [[ -n "$reply" ]] || reply=q
		case "$reply" in
			[Rr]*) ;;
			[Qq]*) quit ;;
			*) note "Skipped."; return 0 ;;
		esac
	else
		printf '  [Enter] run · s skip · q quit '
		read -r reply || [[ -n "$reply" ]] || reply=q
		case "$reply" in
			[Ss]*) note "Skipped: not marked as done."; return 0 ;;
			[Qq]*) quit ;;
		esac
	fi
	case "$id" in
		build) stage_build ;;
		submit) stage_submit ;;
		approval) stage_approval ;;
		environment) stage_environment ;;
		secrets) stage_secrets ;;
		dryrun) stage_dryrun ;;
		tag) stage_tag ;;
		verify) stage_verify ;;
	esac
	mark_done "$id"
	ok "stage $1 done"
}

quit() {
	printf '\n'
	note "Stopped. Your progress is saved: re-run $RERUN to resume."
	exit 0
}

wizard() {
	local start reply=""
	start=$(first_pending)
	_clear
	printf '\n%s%s  Sortline · WordPress.org submission and release %s%s\n' "$BOLD" "$BLUE" "$VERSION" "$RESET"
	printf '%s  %s stages. Each one can be run, skipped or repeated; stop any time with q\n' "$DIM" "$TOTAL_STAGES"
	printf '  or Ctrl-C and re-run to resume. You drive the browser; the wizard tells you\n'
	printf '  what to do and checks what it can.%s\n\n' "$RESET"
	if (( start > TOTAL_STAGES )); then
		ok "all $TOTAL_STAGES stages are done."
		confirm "Go through them again (each can be skipped or repeated)?" || exit 0
		start=1
	elif (( start > 1 )); then
		if ! confirm "Resume from stage $start/$TOTAL_STAGES · ${STAGE_TITLES[$((start - 1))]}?"; then
			ask reply "Start from which stage? [1-$TOTAL_STAGES]:" || exit 0
			if ! [[ "$reply" =~ ^[0-9]+$ ]] || (( reply < 1 || reply > TOTAL_STAGES )); then
				fail "no stage $reply."
			fi
			start=$reply
		fi
	fi
	local n
	for (( n = start; n <= TOTAL_STAGES; n++ )); do
		run_stage "$n"
	done
	printf '\n%s%s  ✓ Sortline %s is on WordPress.org%s\n\n' "$BOLD" "$GREEN" "$VERSION" "$RESET"
	note "Later releases: follow the README (Release), or bump the version and re-run"
	note "this wizard: the one-time stages are done, the others start again."
	printf '\n'
}

# locate moves to the repository root and finds the state file.
locate() {
	cd "$(git rev-parse --show-toplevel)"
	STATE_FILE="${WPORG_WIZARD_STATE:-$(git rev-parse --absolute-git-dir)/wporg-wizard-state}"
}

main() {
	case "${1:-}" in
		"") preflight; wizard ;;
		status) locate; VERSION=$(plugin_version); print_status ;;
		reset) locate; rm -f "$STATE_FILE"; ok "progress forgotten" ;;
		*) printf 'usage: bash bin/wporg-wizard.sh [status|reset]\n' >&2; exit 2 ;;
	esac
}

main "$@"; exit
