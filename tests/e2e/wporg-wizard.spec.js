// @ts-check
const { execFileSync, spawnSync } = require( 'node:child_process' );
const fs = require( 'node:fs' );
const os = require( 'node:os' );
const path = require( 'node:path' );
const { test, expect } = require( '@playwright/test' );

/**
 * The WordPress.org submission and release wizard (bin/wporg-wizard.sh).
 *
 * It runs in a throwaway git repository whose origin is a local bare
 * repository, with stand-ins for gh, npm, curl and the browser openers first
 * on PATH: nothing reaches GitHub, WordPress.org or a browser. The stand-in gh
 * answers from flags it keeps in a folder, logs its arguments, and stores what
 * it reads on standard input for `secret set`, as GitHub would. Answers to
 * the prompts come on standard input, one per line.
 */
const ROOT = path.resolve( __dirname, '../..' );
const WIZARD = path.join( ROOT, 'bin/wporg-wizard.sh' );
const SECRET = 'svn-Pa55word-that-must-never-show';
const STAGES = [ 'build', 'submit', 'approval', 'environment', 'secrets', 'dryrun', 'tag', 'verify' ];

const FAKE_GH = String.raw`#!/usr/bin/env bash
# Stand-in for gh: flags in $FAKE_STATE, arguments logged to $FAKE_STATE/gh.log.
set -u
s="$FAKE_STATE"
printf '%s\n' "$*" >> "$s/gh.log"
has() { [[ -e "$s/$1" ]]; }
case "$*" in
  "auth status") exit 0 ;;
  "api user"*) echo 4242 ;;
  "api -X PUT repos/"*"/environments/wordpress-org"*)
    body=$(cat); touch "$s/env"; [[ "$body" == *reviewers* ]] && touch "$s/reviewers" ;;
  "api -X POST repos/"*"/deployment-branch-policies"*) touch "$s/policy" ;;
  "api repos/"*"/deployment-branch-policies"*) has policy && echo 'tag *.*.*' ;;
  "api repos/"*"/environments/wordpress-org --jq .deployment_branch_policy"*) echo true ;;
  "api repos/"*"/environments/wordpress-org --jq .protection_rules"*) has reviewers && echo required_reviewers ;;
  "api repos/"*"/environments/wordpress-org") has env || exit 1 ;;
  "api -X POST repos/"*"/rulesets"*) cat > /dev/null; touch "$s/ruleset" ;;
  "api repos/"*"/rulesets --jq"*) has ruleset && echo 7 ;;
  "api repos/"*"/rulesets/7"*) echo 7 ;;
  "api repos/"*"/commits/"*"/pulls"*) echo 58 ;;
  "pr view 58"*) echo green ;;
  "secret list"*) if has secrets; then echo 2; else echo 0; fi ;;
  "secret set "*)
    name="$3"; cat > "$s/secret-$name"; touch "$s/secrets" ;;
  "workflow run deploy.yml"*) touch "$s/dispatched" ;;
  "run list"*"--event workflow_dispatch"*) has dispatched && echo '101 completed success' ;;
  "run list"*"--event push"*)
    git -C "$FAKE_ORIGIN" rev-parse -q --verify refs/tags/1.0.0 > /dev/null && echo '201 in_progress null' ;;
  "run watch"*) exit 0 ;;
  *) echo "fake gh: unexpected: $*" >&2; exit 3 ;;
esac
exit 0
`;

const FAKE_NPM = `#!/usr/bin/env bash
# Stand-in for npm: "npm run --silent zip" writes the zip.
printf '%s\\n' "$*" >> "$FAKE_STATE/npm.log"
mkdir -p build && echo zip > build/sortline.zip
`;

const FAKE_CURL = `#!/usr/bin/env bash
# Stand-in for curl: the SVN repository exists when $FAKE_STATE/approved does.
url="\${@: -1}"
case "$url" in
  *plugins.svn.wordpress.org/sortline/tags/*) exit 22 ;;
  *plugins.svn.wordpress.org/sortline/) [[ -e "$FAKE_STATE/approved" ]] || exit 22 ;;
  *api.wordpress.org/plugins/info/*) printf '{"name":"Sortline","slug":"sortline","version":"1.0.0"}' ;;
  *) exit 6 ;;
esac
`;

const FAKE_OPEN = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_STATE/opened.log"
`;

/** @type {{ dir: string, work: string, origin: string, state: string, bin: string }} */
let sandbox;

/**
 * Writes an executable file.
 *
 * @param {string} file
 * @param {string} content
 */
function writeExecutable( file, content ) {
	fs.writeFileSync( file, content );
	fs.chmodSync( file, 0o755 );
}

/**
 * Runs git in a directory.
 *
 * @param {string}   cwd
 * @param {string[]} args
 * @return {string} Output.
 */
function git( cwd, args ) {
	return execFileSync( 'git', args, { cwd, encoding: 'utf8' } );
}

/**
 * Makes the throwaway repository (main in sync with a bare origin), its
 * stand-in commands and an empty flags folder.
 */
function makeSandbox() {
	const dir = fs.mkdtempSync( path.join( os.tmpdir(), 'sortline-wporg-wizard-' ) );
	const origin = path.join( dir, 'origin.git' );
	const work = path.join( dir, 'work' );
	const state = path.join( dir, 'fake' );
	const bin = path.join( dir, 'bin' );
	fs.mkdirSync( state );
	fs.mkdirSync( bin );
	fs.mkdirSync( path.join( work, 'bin' ), { recursive: true } );

	for ( const file of [ 'sortline.php', 'readme.txt', 'bin/release-check.mjs' ] ) {
		fs.copyFileSync( path.join( ROOT, file ), path.join( work, file ) );
	}
	fs.writeFileSync( path.join( work, '.gitignore' ), '/build/\n' );

	execFileSync( 'git', [ 'init', '-q', '--bare', '-b', 'main', origin ] );
	git( work, [ 'init', '-q', '-b', 'main' ] );
	git( work, [ 'add', '.' ] );
	git( work, [ '-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'Release' ] );
	git( work, [ 'remote', 'add', 'origin', origin ] );
	git( work, [ 'push', '-q', '-u', 'origin', 'main' ] );

	writeExecutable( path.join( bin, 'gh' ), FAKE_GH );
	writeExecutable( path.join( bin, 'npm' ), FAKE_NPM );
	writeExecutable( path.join( bin, 'curl' ), FAKE_CURL );
	for ( const opener of [ 'open', 'xdg-open', 'wslview', 'explorer.exe' ] ) {
		writeExecutable( path.join( bin, opener ), FAKE_OPEN );
	}
	sandbox = { dir, work, origin, state, bin };
}

/**
 * Runs the wizard in the sandbox with the given answers.
 *
 * @param {string[]} answers One line of input each.
 * @param {string[]} args    Wizard arguments.
 * @return {{status: number|null, output: string}}
 */
function wizard( answers, args = [] ) {
	const env = { ...process.env };
	for ( const name of [ 'GITHUB_ACTIONS', 'SVN_USERNAME', 'SVN_PASSWORD', 'WPORG_WIZARD_STATE', 'GH_TOKEN', 'GITHUB_TOKEN' ] ) {
		delete env[ name ];
	}
	Object.assign( env, {
		PATH: `${ sandbox.bin }:${ process.env.PATH }`,
		FAKE_STATE: sandbox.state,
		FAKE_ORIGIN: sandbox.origin,
		WPORG_WIZARD_POLL: '0',
		GIT_TERMINAL_PROMPT: '0',
	} );
	const result = spawnSync( 'bash', [ WIZARD, ...args ], {
		cwd: sandbox.work,
		encoding: 'utf8',
		env,
		input: answers.map( ( answer ) => `${ answer }\n` ).join( '' ),
		timeout: 60_000,
	} );
	return { status: result.status, output: `${ result.stdout }${ result.stderr }` };
}

/**
 * The saved progress, one "stage version" per line.
 *
 * @return {string[]}
 */
function progress() {
	const file = path.join( sandbox.work, '.git/wporg-wizard-state' );
	return fs.existsSync( file ) ? fs.readFileSync( file, 'utf8' ).trim().split( '\n' ).filter( Boolean ) : [];
}

/**
 * Lists every file under a directory, recursively.
 *
 * @param {string} dir
 * @return {string[]}
 */
function allFiles( dir ) {
	return fs
		.readdirSync( dir, { recursive: true, withFileTypes: true } )
		.filter( ( entry ) => entry.isFile() )
		.map( ( entry ) => path.join( entry.parentPath, entry.name ) );
}

// Answers for stages 1 and 2: run the build; run the submission, Enter after
// logging in, yes it was submitted. Stage 3 then finds no SVN repository.
const FIRST_RUN = [ '', '', '', 'y', '' ];

// Answers from stage 3 on, after "resume? yes": run 3; run 4, create the
// environment, add the tag rule, add the ruleset, no reviewer; run 5, default
// username, the password, yes set them; run 6, yes dry run; run 7, yes push;
// run 8, yes the page looks right.
const SECOND_RUN = [ 'y', '', '', 'y', 'y', 'y', 'n', '', '', SECRET, 'y', '', 'y', '', 'y', '', 'y' ];

test.describe( 'WordPress.org wizard', () => {
	test.beforeEach( makeSandbox );

	test.afterEach( () => {
		fs.rmSync( sandbox.dir, { recursive: true, force: true } );
	} );

	test( 'is valid bash, and passes ShellCheck where it is installed', () => {
		const syntax = spawnSync( 'bash', [ '-n', WIZARD ], { encoding: 'utf8' } );
		expect( syntax.stderr ).toBe( '' );
		expect( syntax.status ).toBe( 0 );

		const shellcheck = spawnSync( 'shellcheck', [ '--version' ], { encoding: 'utf8' } );
		// The GitHub runners ship ShellCheck: in CI it must run, not be skipped.
		test.skip( shellcheck.error !== undefined && ! process.env.CI, 'ShellCheck is not installed here (CI has it).' );
		const lint = spawnSync( 'shellcheck', [ '-s', 'bash', WIZARD ], { encoding: 'utf8' } );
		expect( lint.stdout ).toBe( '' );
		expect( lint.status ).toBe( 0 );
	} );

	test( 'goes through every stage, stopping while the review is pending and resuming from there', () => {
		const first = wizard( FIRST_RUN );
		expect( first.output ).toContain( 'Stage 1/8 · Build the zip' );
		expect( first.output ).toContain( 'built build/sortline.zip' );
		expect( fs.readFileSync( path.join( sandbox.state, 'npm.log' ), 'utf8' ) ).toBe( 'run --silent zip\n' );

		// The submission names the slug to request and opens the form.
		expect( first.output ).toContain( 'Slug to request:   sortline' );
		expect( first.output ).toContain( 'Please assign this plugin the slug "sortline"' );
		expect( first.output ).toContain( 'Drag and drop manual order for posts and custom post types' );
		expect( fs.readFileSync( path.join( sandbox.state, 'opened.log' ), 'utf8' ) ).toContain( 'https://wordpress.org/plugins/developers/add/' );

		// Not approved yet: it stops at stage 3 without failing, stage 3 not done.
		expect( first.output ).toContain( 'Stage 3/8 · Wait for the approval' );
		expect( first.output ).toContain( 'the wizard resumes here' );
		expect( first.status ).toBe( 0 );
		expect( progress() ).toEqual( [ 'build 1.0.0', 'submit 1.0.0' ] );

		fs.writeFileSync( path.join( sandbox.state, 'approved' ), '' );
		const second = wizard( SECOND_RUN );
		expect( second.output ).toContain( 'Resume from stage 3/8 · Wait for the approval?' );
		expect( second.output ).not.toContain( 'Stage 1/8' );
		expect( second.output ).not.toContain( 'Stage 2/8' );
		expect( second.output ).toContain( 'Sortline 1.0.0 is on WordPress.org' );
		expect( second.status ).toBe( 0 );

		// The environment allows only version tags, and a ruleset guards them.
		const gh = fs.readFileSync( path.join( sandbox.state, 'gh.log' ), 'utf8' );
		expect( gh ).toContain( 'api -X PUT repos/Toms15/sortline/environments/wordpress-org' );
		expect( gh ).toContain( 'api -X POST repos/Toms15/sortline/environments/wordpress-org/deployment-branch-policies -f name=*.*.* -f type=tag' );
		expect( gh ).toContain( 'api -X POST repos/Toms15/sortline/rulesets' );
		expect( second.output ).toContain( 'only repository admins may create, move or delete *.*.* tags' );

		// The secrets go to the environment through standard input.
		expect( gh ).toContain( 'secret set SVN_USERNAME --env wordpress-org --repo Toms15/sortline' );
		expect( gh ).toContain( 'secret set SVN_PASSWORD --env wordpress-org --repo Toms15/sortline' );
		expect( fs.readFileSync( path.join( sandbox.state, 'secret-SVN_USERNAME' ), 'utf8' ) ).toBe( 'toms15' );
		expect( fs.readFileSync( path.join( sandbox.state, 'secret-SVN_PASSWORD' ), 'utf8' ) ).toBe( SECRET );

		// The dry run, then the tag on origin and its deploy, then the page.
		expect( gh ).toContain( 'workflow run deploy.yml --repo Toms15/sortline --ref main' );
		expect( gh ).toContain( 'run watch 101' );
		expect( git( sandbox.origin, [ 'rev-parse', '1.0.0^{commit}' ] ) ).toBe( git( sandbox.work, [ 'rev-parse', 'HEAD' ] ) );
		expect( gh ).toContain( 'run watch 201' );
		expect( second.output ).toContain( 'WordPress.org serves sortline 1.0.0' );
		expect( fs.readFileSync( path.join( sandbox.state, 'opened.log' ), 'utf8' ) ).toContain( 'https://wordpress.org/plugins/sortline/' );

		expect( progress() ).toEqual( STAGES.map( ( stage ) => `${ stage } 1.0.0` ) );
	} );

	test( 'never prints the SVN password, passes it as an argument or writes it to the repository', () => {
		wizard( FIRST_RUN );
		fs.writeFileSync( path.join( sandbox.state, 'approved' ), '' );
		const { output, status } = wizard( SECOND_RUN );
		expect( status ).toBe( 0 );

		expect( output ).not.toContain( SECRET );
		expect( fs.readFileSync( path.join( sandbox.state, 'gh.log' ), 'utf8' ) ).not.toContain( SECRET );
		// Neither the working tree nor .git (the saved progress included) holds it.
		for ( const file of allFiles( sandbox.work ) ) {
			expect( fs.readFileSync( file ).includes( SECRET ), file ).toBe( false );
		}
		expect( git( sandbox.work, [ 'status', '--porcelain' ] ) ).toBe( '' );
	} );

	test( 'sets no secret when the owner declines, and prints none', () => {
		wizard( FIRST_RUN );
		fs.writeFileSync( path.join( sandbox.state, 'approved' ), '' );
		// Resume, run 3, run 4 with the environment, rule and ruleset, run 5 and say no.
		const { output, status } = wizard( [ 'y', '', '', 'y', 'y', 'y', 'n', '', '', SECRET, 'n' ] );
		expect( status ).toBe( 1 );
		expect( output ).toContain( 'secrets not set' );
		expect( output ).not.toContain( SECRET );
		expect( fs.existsSync( path.join( sandbox.state, 'secret-SVN_PASSWORD' ) ) ).toBe( false );
		expect( progress() ).not.toContain( 'secrets 1.0.0' );
		expect( progress() ).toContain( 'environment 1.0.0' );
	} );

	test( 'needs a tag ruleset or a required reviewer before the release', () => {
		wizard( FIRST_RUN );
		fs.writeFileSync( path.join( sandbox.state, 'approved' ), '' );
		// Resume, run 3, run 4 with the environment and rule, no ruleset, no reviewer.
		const refused = wizard( [ 'y', '', '', 'y', 'y', 'n', 'n' ] );
		expect( refused.status ).toBe( 1 );
		expect( refused.output ).toContain( 'needs at least one of the two protections' );
		expect( progress() ).not.toContain( 'environment 1.0.0' );

		// Resume at 4, run it, no ruleset, yes reviewer: the environment keeps its tag-only rule.
		const accepted = wizard( [ 'y', '', 'n', 'y', 'q' ] );
		expect( accepted.output ).toContain( 'added you as required reviewer' );
		expect( progress() ).toContain( 'environment 1.0.0' );
	} );

	test( 'lets every stage be skipped, repeated or left, and keeps the progress', () => {
		// Skip stage 1, then quit at stage 2: nothing is recorded.
		const skipped = wizard( [ 's', 'q' ] );
		expect( skipped.status ).toBe( 0 );
		expect( skipped.output ).toContain( 'Skipped: not marked as done.' );
		expect( skipped.output ).toContain( 'Your progress is saved' );
		expect( progress() ).toEqual( [] );
		expect( fs.existsSync( path.join( sandbox.state, 'npm.log' ) ) ).toBe( false );

		// Run stage 1, quit at 2; then decline resuming and restart at 1 to repeat it.
		wizard( [ '', 'q' ] );
		expect( progress() ).toEqual( [ 'build 1.0.0' ] );
		const repeated = wizard( [ 'n', '1', 'r', 'q' ] );
		expect( repeated.output ).toContain( 'Start from which stage?' );
		expect( repeated.output ).toContain( 'done already.' );
		expect( fs.readFileSync( path.join( sandbox.state, 'npm.log' ), 'utf8' ) ).toBe( 'run --silent zip\nrun --silent zip\n' );

		// A done stage is skipped on Enter.
		const passed = wizard( [ 'n', '1', '', 'q' ] );
		expect( passed.output ).toContain( 'Skipped.' );
		expect( fs.readFileSync( path.join( sandbox.state, 'npm.log' ), 'utf8' ).split( '\n' ).filter( Boolean ) ).toHaveLength( 2 );

		// status lists it, reset forgets it.
		const status = wizard( [], [ 'status' ] );
		expect( status.output ).toMatch( /1\/8 +Build the zip +✓ done/ );
		expect( status.output ).toMatch( /2\/8 +Submit it to WordPress\.org +· to do/ );
		wizard( [], [ 'reset' ] );
		expect( progress() ).toEqual( [] );
	} );

	test( 'restarts the per-version stages, not the one-time ones, for a new version', () => {
		fs.writeFileSync(
			path.join( sandbox.work, '.git/wporg-wizard-state' ),
			STAGES.map( ( stage ) => `${ stage } 0.9.0` ).join( '\n' ) + '\n'
		);
		const status = wizard( [], [ 'status' ] );
		for ( const [ number, title ] of [ [ 1, 'Build the zip' ], [ 6, 'Dry run of the deploy' ], [ 7, 'Tag and deploy' ], [ 8, 'Check the published page' ] ] ) {
			expect( status.output ).toMatch( new RegExp( `${ number }/8 +${ title } +· to do` ) );
		}
		for ( const [ number, title ] of [ [ 2, 'Submit it to WordPress\\.org' ], [ 3, 'Wait for the approval' ], [ 4, 'Protect the release' ], [ 5, 'SVN credentials' ] ] ) {
			expect( status.output ).toMatch( new RegExp( `${ number }/8 +${ title } +✓ done` ) );
		}
	} );

	test( 'refuses to start with local changes, off main or out of sync with origin', () => {
		fs.writeFileSync( path.join( sandbox.work, 'readme.txt' ), 'changed\n' );
		const dirty = wizard( [] );
		expect( dirty.status ).toBe( 1 );
		expect( dirty.output ).toContain( 'the working tree has changes' );
		git( sandbox.work, [ 'checkout', '-q', '--', 'readme.txt' ] );

		git( sandbox.work, [ 'switch', '-q', '-c', 'other' ] );
		const offMain = wizard( [] );
		expect( offMain.status ).toBe( 1 );
		expect( offMain.output ).toContain( 'check out main first' );

		git( sandbox.work, [ 'switch', '-q', 'main' ] );
		git( sandbox.work, [ '-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'Unpushed' ] );
		const ahead = wizard( [] );
		expect( ahead.status ).toBe( 1 );
		expect( ahead.output ).toContain( "main isn't in sync with origin/main" );
		expect( fs.existsSync( path.join( sandbox.state, 'npm.log' ) ) ).toBe( false );
	} );

	test( 'is documented in the README and runs as npm run wporg:wizard', () => {
		const pkg = JSON.parse( fs.readFileSync( path.join( ROOT, 'package.json' ), 'utf8' ) );
		expect( pkg.scripts[ 'wporg:wizard' ] ).toBe( 'bash bin/wporg-wizard.sh' );
		const readme = fs.readFileSync( path.join( ROOT, 'README.md' ), 'utf8' );
		const release = readme.slice( readme.indexOf( '### Release' ) );
		expect( release ).toContain( 'npm run wporg:wizard' );
		expect( release ).toContain( '[`bin/wporg-wizard.sh`](bin/wporg-wizard.sh)' );
	} );
} );
