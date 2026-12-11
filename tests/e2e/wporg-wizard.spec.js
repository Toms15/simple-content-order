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
 * repository, with the stand-ins in tests/e2e/wporg-wizard-fakes (gh, npm,
 * curl and the browser openers) first on PATH: nothing reaches GitHub,
 * WordPress.org or a browser. The stand-in gh answers with JSON shaped like
 * the GitHub API's through the --jq filter it is given, logs its arguments and
 * stores what `secret set` reads on standard input, as GitHub would. Answers
 * to the prompts come on standard input, one per line.
 */
const ROOT = path.resolve( __dirname, '../..' );
const WIZARD = path.join( ROOT, 'bin/wporg-wizard.sh' );
const FAKES = path.join( __dirname, 'wporg-wizard-fakes' );
const SECRET = 'svn-Pa55word-that-must-never-show';
const STAGES = [ 'build', 'submit', 'approval', 'environment', 'secrets', 'dryrun', 'tag', 'verify' ];
const COMMIT = [ '-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'commit.gpgsign=false', 'commit', '-q' ];

/** @type {{ dir: string, work: string, origin: string, state: string }} */
let sandbox;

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
 * Makes the throwaway repository (main in sync with a bare origin, merged by
 * pull request #58 whose head is main), and an empty state folder for the
 * stand-ins.
 */
function makeSandbox() {
	const dir = fs.mkdtempSync( path.join( os.tmpdir(), 'sortline-wporg-wizard-' ) );
	const origin = path.join( dir, 'origin.git' );
	const work = path.join( dir, 'work' );
	const state = path.join( dir, 'fake' );
	fs.mkdirSync( state );
	fs.mkdirSync( path.join( work, 'bin' ), { recursive: true } );

	for ( const file of [ 'sortline.php', 'readme.txt', 'bin/release-check.mjs' ] ) {
		fs.copyFileSync( path.join( ROOT, file ), path.join( work, file ) );
	}
	fs.writeFileSync( path.join( work, '.gitignore' ), '/build/\n' );

	execFileSync( 'git', [ 'init', '-q', '--bare', '-b', 'main', origin ] );
	git( work, [ 'init', '-q', '-b', 'main' ] );
	git( work, [ 'add', '.' ] );
	git( work, [ ...COMMIT, '-m', 'Release' ] );
	git( work, [ 'remote', 'add', 'origin', origin ] );
	git( work, [ 'push', '-q', '-u', 'origin', 'main', 'main:refs/pull/58/head' ] );
	sandbox = { dir, work, origin, state };
}

/**
 * Creates a flag or a JSON file in the stand-ins' state folder.
 *
 * @param {string} name
 * @param {string} content
 */
function fake( name, content = '' ) {
	fs.writeFileSync( path.join( sandbox.state, name ), content );
}

/**
 * Reads a file of the stand-ins' state folder.
 *
 * @param {string} name
 * @return {string}
 */
function faked( name ) {
	return fs.readFileSync( path.join( sandbox.state, name ), 'utf8' );
}

/**
 * Runs the wizard in the sandbox with the given answers.
 *
 * @param {string[]}               answers  One line of input each.
 * @param {string[]}               args     Wizard arguments.
 * @param {string[]}               bashArgs Options for bash itself.
 * @param {Record<string, string>} extraEnv More environment variables.
 * @return {{status: number|null, output: string}}
 */
function wizard( answers, args = [], bashArgs = [], extraEnv = {} ) {
	const env = { ...process.env };
	for ( const name of [ 'GITHUB_ACTIONS', 'SVN_USERNAME', 'SVN_PASSWORD', 'WPORG_WIZARD_STATE', 'GH_TOKEN', 'GITHUB_TOKEN', 'SHELLOPTS' ] ) {
		delete env[ name ];
	}
	Object.assign( env, {
		PATH: `${ FAKES }:${ process.env.PATH }`,
		FAKE_STATE: sandbox.state,
		FAKE_ORIGIN: sandbox.origin,
		WPORG_WIZARD_POLL: '0',
		GIT_TERMINAL_PROMPT: '0',
		...extraEnv,
	} );
	const result = spawnSync( 'bash', [ ...bashArgs, WIZARD, ...args ], {
		cwd: sandbox.work,
		encoding: 'utf8',
		env,
		input: answers.map( ( answer ) => `${ answer }\n` ).join( '' ),
		timeout: 60_000,
	} );
	return { status: result.status, output: `${ result.stdout }${ result.stderr }` };
}

/**
 * Whether origin has the tag 1.0.0.
 *
 * @return {boolean}
 */
function tagPushed() {
	return spawnSync( 'git', [ 'rev-parse', '-q', '--verify', 'refs/tags/1.0.0' ], { cwd: sandbox.origin } ).status === 0;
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

	test( 'is valid bash, and passes ShellCheck where it is installed, with its test stand-ins', () => {
		const syntax = spawnSync( 'bash', [ '-n', WIZARD ], { encoding: 'utf8' } );
		expect( syntax.stderr ).toBe( '' );
		expect( syntax.status ).toBe( 0 );

		const shellcheck = spawnSync( 'shellcheck', [ '--version' ], { encoding: 'utf8' } );
		// The GitHub runners ship ShellCheck: in CI it must run, not be skipped.
		test.skip( shellcheck.error !== undefined && ! process.env.CI, 'ShellCheck is not installed here (CI has it).' );
		const fakes = [ 'gh', 'npm', 'curl', 'open' ].map( ( name ) => path.join( FAKES, name ) );
		const lint = spawnSync( 'shellcheck', [ '-s', 'bash', WIZARD, ...fakes ], { encoding: 'utf8' } );
		expect( lint.stdout ).toBe( '' );
		expect( lint.status ).toBe( 0 );
	} );

	test( 'goes through every stage, stopping while the review is pending and resuming from there', () => {
		const first = wizard( FIRST_RUN );
		expect( first.output ).toContain( 'Stage 1/8 · Build the zip' );
		expect( first.output ).toContain( 'built build/sortline.zip' );
		expect( faked( 'npm.log' ) ).toBe( 'run --silent zip\n' );

		// The submission names the slug to request and opens the form.
		expect( first.output ).toContain( 'Slug to request:   sortline' );
		expect( first.output ).toContain( 'Please assign this plugin the slug "sortline"' );
		expect( first.output ).toContain( 'Drag and drop manual order for posts and custom post types' );
		expect( faked( 'opened.log' ) ).toContain( 'https://wordpress.org/plugins/developers/add/' );

		// Not approved yet: it stops at stage 3 without failing, stage 3 not done.
		expect( first.output ).toContain( 'Stage 3/8 · Wait for the approval' );
		expect( first.output ).toContain( 'the wizard resumes here' );
		expect( first.status ).toBe( 0 );
		expect( progress() ).toEqual( [ 'build 1.0.0', 'submit 1.0.0' ] );

		fake( 'approved' );
		const second = wizard( SECOND_RUN );
		expect( second.output ).toContain( 'Resume from stage 3/8 · Wait for the approval?' );
		expect( second.output ).not.toContain( 'Stage 1/8' );
		expect( second.output ).not.toContain( 'Stage 2/8' );
		expect( second.output ).toContain( 'Sortline 1.0.0 is on WordPress.org' );
		expect( second.status ).toBe( 0 );

		// The environment allows only version tags, and a ruleset guards them.
		const gh = faked( 'gh.log' );
		expect( gh ).toContain( 'api -X PUT repos/Toms15/sortline/environments/wordpress-org' );
		expect( gh ).toContain( 'api -X POST repos/Toms15/sortline/environments/wordpress-org/deployment-branch-policies -f name=*.*.* -f type=tag' );
		expect( gh ).toContain( 'api -X POST repos/Toms15/sortline/rulesets' );
		expect( second.output ).toContain( 'only repository admins may create, move or delete *.*.* tags' );

		// The secrets go to the environment through standard input.
		expect( gh ).toContain( 'secret set SVN_USERNAME --env wordpress-org --repo Toms15/sortline' );
		expect( gh ).toContain( 'secret set SVN_PASSWORD --env wordpress-org --repo Toms15/sortline' );
		expect( faked( 'secret-SVN_USERNAME' ) ).toBe( 'toms15' );
		expect( faked( 'secret-SVN_PASSWORD' ) ).toBe( SECRET );

		// Before the tag: the ruleset the wizard created is recognised in its
		// API form, and CI passed on the pull request whose files main holds.
		expect( second.output ).toContain( 'the release is protected by a tag ruleset or a required reviewer' );
		expect( second.output ).toContain( 'SVN_USERNAME and SVN_PASSWORD are set' );
		expect( second.output ).toContain( 'CI passed on pull request #58, merged as this commit' );
		expect( second.output ).toContain( 'main holds exactly the files CI tested on pull request #58' );

		// The dry run, then the tag on origin and its deploy, then the page.
		expect( gh ).toContain( 'workflow run deploy.yml --repo Toms15/sortline --ref main' );
		expect( gh ).toContain( 'run watch 101' );
		expect( git( sandbox.origin, [ 'rev-parse', '1.0.0^{commit}' ] ) ).toBe( git( sandbox.work, [ 'rev-parse', 'HEAD' ] ) );
		expect( gh ).toContain( 'run watch 201' );
		expect( second.output ).toContain( 'WordPress.org serves sortline 1.0.0' );
		expect( faked( 'opened.log' ) ).toContain( 'https://wordpress.org/plugins/sortline/' );

		expect( progress() ).toEqual( STAGES.map( ( stage ) => `${ stage } 1.0.0` ) );
	} );

	test( 'never prints the SVN password, passes it as an argument or writes it to the repository', () => {
		wizard( FIRST_RUN );
		fake( 'approved' );
		const { output, status } = wizard( SECOND_RUN );
		expect( status ).toBe( 0 );

		expect( output ).not.toContain( SECRET );
		expect( faked( 'gh.log' ) ).not.toContain( SECRET );
		// Neither the working tree nor .git (the saved progress included) holds it.
		for ( const file of allFiles( sandbox.work ) ) {
			expect( fs.readFileSync( file ).includes( SECRET ), file ).toBe( false );
		}
		expect( git( sandbox.work, [ 'status', '--porcelain' ] ) ).toBe( '' );
	} );

	test( 'sets no secret when the owner declines, and prints none', () => {
		wizard( FIRST_RUN );
		fake( 'approved' );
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
		fake( 'approved' );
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

	test( 'refuses to run under xtrace, which would print the SVN password', () => {
		for ( const [ bashArgs, env ] of /** @type {[string[], Record<string, string>][]} */ ( [
			[ [ '-x' ], {} ],
			[ [], { SHELLOPTS: 'xtrace' } ],
			[ [ '-o', 'xtrace' ], {} ],
			// A startup file that switches xtrace on before the wizard's first line.
			[ [], { BASH_ENV: path.join( sandbox.dir, 'xtrace.sh' ) } ],
		] ) ) {
			fs.writeFileSync( path.join( sandbox.dir, 'xtrace.sh' ), 'set -x\n' );
			fs.rmSync( path.join( sandbox.work, '.git/wporg-wizard-state' ), { force: true } );
			const answers = [ ...FIRST_RUN, ...SECOND_RUN ];
			fake( 'approved' );
			const { status, output } = wizard( answers, [], bashArgs, env );
			expect( status ).toBe( 1 );
			expect( output ).toContain( 'does not run with xtrace' );
			expect( output ).not.toContain( SECRET );
			expect( fs.existsSync( path.join( sandbox.state, 'gh.log' ) ) ).toBe( false );
			expect( progress() ).toEqual( [] );
		}
	} );

	test( 'checks approval, protection and secrets before pushing the tag, even when their stages were skipped', () => {
		// Run 1 and 2, skip 3 to 6, run 7.
		const unapproved = wizard( [ '', '', '', 'y', 's', 's', 's', 's', '' ] );
		expect( unapproved.status ).toBe( 1 );
		expect( unapproved.output ).toContain( "the plugin isn't approved (stage 3)" );

		fake( 'approved' );
		// Resume at 3: skip 3 to 6, run 7.
		const unprotected = wizard( [ 'y', 's', 's', 's', 's', '' ] );
		expect( unprotected.output ).toContain( 'complete stage 4 first' );

		// The environment and its tag rule, but neither ruleset nor reviewer.
		fake( 'env.json', JSON.stringify( { name: 'wordpress-org', deployment_branch_policy: { protected_branches: false, custom_branch_policies: true }, protection_rules: [] } ) );
		fake( 'policy' );
		expect( wizard( [ 'y', 's', 's', 's', 's', '' ] ).output ).toContain( 'neither a tag ruleset nor a required reviewer protects the release' );

		// Protected, but only one SVN secret.
		fake( 'ruleset-7.json', JSON.stringify( { id: 7, name: 'Release tags', target: 'tag', enforcement: 'active', conditions: { ref_name: { include: [ 'refs/tags/*.*.*' ], exclude: [] } }, rules: [ { type: 'creation' } ] } ) );
		fake( 'secret-SVN_USERNAME', 'toms15' );
		const noPassword = wizard( [ 'y', 's', 's', 's', 's', '' ] );
		expect( noPassword.output ).toContain( "SVN_USERNAME and SVN_PASSWORD aren't both set on wordpress-org: complete stage 5 first" );

		expect( tagPushed() ).toBe( false );
		expect( faked( 'gh.log' ) ).not.toContain( 'run watch' );
	} );

	test( 'does not tag while the environment accepts more than the version tags', () => {
		fake( 'approved' );
		fake( 'ruleset-7.json', JSON.stringify( { id: 7, name: 'Release tags', target: 'tag', enforcement: 'active', conditions: { ref_name: { include: [ 'refs/tags/*.*.*' ], exclude: [] } }, rules: [ { type: 'creation' } ] } ) );
		fake( 'secret-SVN_USERNAME', 'toms15' );
		fake( 'secret-SVN_PASSWORD', 'x' );
		const selected = { protected_branches: false, custom_branch_policies: true };
		const tagRule = { id: 1, node_id: 'x', name: '*.*.*', type: 'tag' };
		/**
		 * @param {object|null} policy The environment's deployment_branch_policy.
		 * @param {object[]}    rules  Its deployment rules.
		 */
		const environment = ( policy, rules ) => {
			fake( 'env.json', JSON.stringify( { id: 1, name: 'wordpress-org', deployment_branch_policy: policy, protection_rules: policy ? [ { id: 2, type: 'branch_policy' } ] : [] } ) );
			fake( 'policies.json', JSON.stringify( { total_count: rules.length, branch_policies: rules } ) );
		};

		for ( const [ policy, rules ] of /** @type {[object|null, object[]][]} */ ( [
			[ null, [] ], // Any branch or tag.
			[ { protected_branches: true, custom_branch_policies: false }, [] ], // Protected branches.
			[ selected, [ tagRule, { id: 3, node_id: 'y', name: 'main', type: 'branch' } ] ], // A branch too.
			[ selected, [ { ...tagRule, name: 'v*' } ] ], // Another tag pattern.
			[ selected, [] ], // No rule at all.
		] ) ) {
			environment( policy, rules );
			// Skip stages 1 to 6, run 7.
			const { status, output } = wizard( [ 's', 's', 's', 's', 's', 's', '' ] );
			expect( status ).toBe( 1 );
			expect( output ).toContain( 'wordpress-org lets more than the tag rule *.*.* deploy' );
			expect( output ).toContain( 'complete stage 4 first' );
		}
		expect( tagPushed() ).toBe( false );

		// Only the tag rule: it goes on to the confirmation, declined here.
		environment( selected, [ tagRule ] );
		const ready = wizard( [ 's', 's', 's', 's', 's', 's', '', 'n' ] );
		expect( ready.output ).toContain( 'only *.*.* tags may deploy to wordpress-org' );
		expect( ready.output ).toContain( 'Push tag 1.0.0 and deploy?' );
		expect( tagPushed() ).toBe( false );
	} );

	test( 'recognises only a tag ruleset that restricts creating version tags', () => {
		fake( 'approved' );
		fake( 'env.json', JSON.stringify( { name: 'wordpress-org', deployment_branch_policy: { protected_branches: false, custom_branch_policies: true }, protection_rules: [] } ) );
		fake( 'policy' );
		fake( 'secret-SVN_USERNAME', 'toms15' );
		fake( 'secret-SVN_PASSWORD', 'x' );
		const ruleset = { id: 7, name: 'Tags', target: 'tag', enforcement: 'active', conditions: { ref_name: { include: [ 'refs/tags/v*' ], exclude: [] } }, rules: [ { type: 'creation' } ] };

		// Another pattern, or no creation rule, or disabled: not a protection.
		for ( const variant of [
			ruleset,
			{ ...ruleset, conditions: { ref_name: { include: [ 'refs/tags/*.*.*' ], exclude: [] } }, rules: [ { type: 'deletion' } ] },
			{ ...ruleset, conditions: { ref_name: { include: [ '~ALL' ], exclude: [] } }, enforcement: 'disabled' },
		] ) {
			fake( 'ruleset-7.json', JSON.stringify( variant ) );
			expect( wizard( [ 's', 's', 's', 's', 's', 's', '' ] ).output ).toContain( 'neither a tag ruleset nor a required reviewer' );
		}

		// Every tag counts too.
		fake( 'ruleset-7.json', JSON.stringify( { ...ruleset, conditions: { ref_name: { include: [ '~ALL' ], exclude: [] } } } ) );
		const all = wizard( [ 's', 's', 's', 's', 's', 's', '', 'n' ] );
		expect( all.output ).toContain( 'the release is protected by a tag ruleset or a required reviewer' );
		expect( tagPushed() ).toBe( false );
	} );

	test( 'warns before releasing files CI never tested together', () => {
		// The pull request's head differs from main: main moved on while it was open.
		git( sandbox.work, [ 'switch', '-q', '-c', 'pr' ] );
		fs.writeFileSync( path.join( sandbox.work, 'pr.txt' ), 'change\n' );
		git( sandbox.work, [ 'add', 'pr.txt' ] );
		git( sandbox.work, [ ...COMMIT, '-m', 'PR head' ] );
		git( sandbox.work, [ 'push', '-q', '-f', 'origin', 'pr:refs/pull/58/head' ] );
		git( sandbox.work, [ 'switch', '-q', 'main' ] );

		wizard( FIRST_RUN );
		fake( 'approved' );
		// Through stage 7, then no to releasing anyway.
		const declined = wizard( [ ...SECOND_RUN.slice( 0, 14 ), 'n' ] );
		expect( declined.status ).toBe( 1 );
		expect( declined.output ).toContain( "main's files differ from those CI tested on pull request #58" );
		expect( tagPushed() ).toBe( false );

		// The owner may still release, knowingly: resume at 7.
		const accepted = wizard( [ 'y', '', 'y', 'y', '', 'y' ] );
		expect( accepted.status ).toBe( 0 );
		expect( tagPushed() ).toBe( true );
	} );

	test( 'does not tag when a CI check of the pull request failed', () => {
		fake( 'ci-red' );
		wizard( FIRST_RUN );
		fake( 'approved' );
		const red = wizard( [ ...SECOND_RUN.slice( 0, 14 ) ] );
		expect( red.status ).toBe( 1 );
		expect( red.output ).toContain( 'CI on pull request #58 did not pass' );
		expect( tagPushed() ).toBe( false );
	} );

	test( 'pushes the tag without running the pre-push hook', () => {
		const hook = path.join( sandbox.work, '.git/hooks/pre-push' );
		fs.writeFileSync( hook, '#!/usr/bin/env bash\n[ "$LEFTHOOK" = 0 ] || { echo "pre-push ran" >&2; exit 1; }\n' );
		fs.chmodSync( hook, 0o755 );
		wizard( FIRST_RUN );
		fake( 'approved' );
		const { status, output } = wizard( SECOND_RUN );
		expect( output ).not.toContain( 'pre-push ran' );
		expect( status ).toBe( 0 );
		expect( tagPushed() ).toBe( true );
	} );

	test( 'tells an unreachable WordPress.org apart from a pending review', () => {
		wizard( [ '', '', '', 'y', 'q' ] );
		fake( 'offline' );
		const offline = wizard( [ 'y', '' ] );
		expect( offline.status ).toBe( 1 );
		expect( offline.output ).toContain( "couldn't reach https://plugins.svn.wordpress.org/sortline (HTTP 000)" );
		expect( offline.output ).not.toContain( 'Not approved yet' );
		expect( progress() ).not.toContain( 'approval 1.0.0' );
	} );

	test( 'keeps the wait timer and the tag-only policy when it adds the reviewer', () => {
		wizard( FIRST_RUN );
		fake( 'approved' );
		fake( 'env.json', JSON.stringify( {
			name: 'wordpress-org',
			deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
			protection_rules: [ { type: 'wait_timer', wait_timer: 5 }, { type: 'branch_policy' } ],
		} ) );
		fake( 'policy' );
		// Resume, run 3, run 4: no ruleset, yes reviewer; quit at 5.
		const { output } = wizard( [ 'y', '', '', 'n', 'y', 'q' ] );
		expect( output ).toContain( 'added you as required reviewer' );
		expect( JSON.parse( faked( 'env-put.json' ) ) ).toEqual( {
			reviewers: [ { type: 'User', id: 4242 } ],
			wait_timer: 5,
			prevent_self_review: false,
			deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
		} );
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
		expect( faked( 'npm.log' ) ).toBe( 'run --silent zip\nrun --silent zip\n' );

		// A done stage is skipped on Enter.
		const passed = wizard( [ 'n', '1', '', 'q' ] );
		expect( passed.output ).toContain( 'Skipped.' );
		expect( faked( 'npm.log' ).split( '\n' ).filter( Boolean ) ).toHaveLength( 2 );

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
