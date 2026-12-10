// @ts-check
const { execFileSync, spawnSync } = require( 'node:child_process' );
const fs = require( 'node:fs' );
const os = require( 'node:os' );
const path = require( 'node:path' );
const { test, expect } = require( '@playwright/test' );
const YAML = require( 'yaml' );

const ROOT = path.resolve( __dirname, '../..' );
const LEFTHOOK = path.join( ROOT, 'node_modules/.bin/lefthook' );

// A PHP file PHPCS rejects, and one it accepts.
const BAD_PHP = '<?php\n$x=1;\n';
const GOOD_PHP = "<?php\n/**\n * Probe.\n *\n * @package Sortline\n */\n\nif ( ! defined( 'ABSPATH' ) ) {\n\texit;\n}\n";

/**
 * Reads the hooks as lefthook itself resolves lefthook.yml.
 *
 * @return {Record<string, any>}
 */
function lefthookConfig() {
	return JSON.parse( execFileSync( LEFTHOOK, [ 'dump', '--format', 'json' ], { cwd: ROOT, encoding: 'utf8' } ) );
}

/**
 * Runs a command in a directory, returning its exit code and output, with the given environment additions.
 * CI and LEFTHOOK are cleared first, so the hooks behave as on a developer's machine unless a test sets them,
 * and git reads only the repository's own config, not the developer's global or system one
 * (`core.hooksPath`, `commit.gpgsign`, templates…).
 *
 * @param {string}                 cwd
 * @param {string}                 command
 * @param {string[]}               args
 * @param {Record<string, string>} [env]
 * @return {{ status: number|null, output: string }}
 */
function run( cwd, command, args, env = {} ) {
	const base = { ...process.env };
	delete base.CI;
	delete base.LEFTHOOK;
	const isolated = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
	const result = spawnSync( command, args, { cwd, encoding: 'utf8', env: { ...base, ...isolated, ...env } } );
	return { status: result.status, output: `${ result.stdout }${ result.stderr }` };
}

/**
 * Runs git in a directory through run(), failing the test when it fails.
 *
 * @param {string}   cwd
 * @param {string[]} args
 * @return {string} Its output.
 */
function git( cwd, args ) {
	const result = run( cwd, 'git', args );
	expect( result.status, result.output ).toBe( 0 );
	return result.output;
}

/**
 * Creates an empty temporary directory holding package.json, with the repository's node_modules linked in,
 * so `npm run prepare` runs there as it does in a checkout.
 *
 * @return {string}
 */
function scratchDir() {
	const dir = fs.mkdtempSync( path.join( os.tmpdir(), 'sortline-hooks-' ) );
	for ( const file of [ 'package.json', 'lefthook.yml', 'phpcs.xml.dist' ] ) {
		fs.copyFileSync( path.join( ROOT, file ), path.join( dir, file ) );
	}
	for ( const link of [ 'node_modules', 'vendor' ] ) {
		fs.symlinkSync( path.join( ROOT, link ), path.join( dir, link ) );
	}
	fs.writeFileSync( path.join( dir, '.gitignore' ), '/node_modules\n/vendor\n.phpcs-cache\n' );
	return dir;
}

test.describe( 'Local git hooks (lefthook)', () => {
	test( 'lefthook is a devDependency pinned to an exact version', () => {
		const pkg = JSON.parse( fs.readFileSync( path.join( ROOT, 'package.json' ), 'utf8' ) );
		// Exact, so an upgrade comes through a PR that also checks these tests against the new output.
		expect( pkg.devDependencies.lefthook ).toMatch( /^\d+\.\d+\.\d+$/ );
	} );

	test( 'outside a git checkout, the prepare script does nothing and does not fail', () => {
		const dir = scratchDir();
		try {
			const result = run( dir, 'npm', [ 'run', 'prepare' ] );
			expect( result.status, result.output ).toBe( 0 );
			expect( fs.existsSync( path.join( dir, '.git' ) ) ).toBe( false );
		} finally {
			fs.rmSync( dir, { recursive: true, force: true } );
		}
	} );

	test( 'pre-commit runs only PHPCS, on the staged PHP files', () => {
		const { 'pre-commit': preCommit } = lefthookConfig();
		expect( Object.keys( preCommit.commands ) ).toEqual( [ 'phpcs' ] );
		expect( preCommit.commands.phpcs.glob ).toEqual( [ '*.php' ] );
		expect( preCommit.commands.phpcs.run ).toBe( 'vendor/bin/phpcs {staged_files}' );
	} );

	test( 'pre-push runs PHPCS, starts wp-env, then Plugin Check and PHPUnit (single site and multisite), not Playwright', () => {
		const { 'pre-push': prePush } = lefthookConfig();
		expect( prePush.piped ).toBe( true );
		const steps = Object.values( prePush.commands )
			.sort( ( a, b ) => a.priority - b.priority )
			.map( ( command ) => command.run );
		expect( steps ).toEqual( [
			'npm run lint:php',
			'npm run env:start',
			'npm run test:plugin-check',
			'npm run test:php',
			'npm run test:php:multisite',
		] );
		expect( JSON.stringify( prePush ) ).not.toMatch( /e2e|playwright|npm test\b/ );
	} );

	test.describe( 'in a scratch repository', () => {
		/** @type {string} */
		let repo;

		// npm install / npm ci run the prepare script, which installs the hooks.
		test.beforeEach( () => {
			repo = scratchDir();
			git( repo, [ 'init', '-q' ] );
			git( repo, [ 'config', 'user.name', 'Probe' ] );
			git( repo, [ 'config', 'user.email', 'probe@example.org' ] );
			const prepare = run( repo, 'npm', [ 'run', 'prepare' ] );
			expect( prepare.status, prepare.output ).toBe( 0 );
			expect( fs.existsSync( path.join( repo, '.git/hooks/pre-commit' ) ) ).toBe( true );
			expect( fs.existsSync( path.join( repo, '.git/hooks/pre-push' ) ) ).toBe( true );
		} );

		test.afterEach( () => {
			fs.rmSync( repo, { recursive: true, force: true } );
		} );

		/**
		 * Stages files and commits them, returning the commit's exit code and output.
		 *
		 * @param {Record<string, string>} files Path → content.
		 * @param {string[]}               [args] Extra `git commit` arguments.
		 * @param {Record<string, string>} [env]
		 */
		function commit( files, args = [], env = {} ) {
			for ( const [ file, content ] of Object.entries( files ) ) {
				fs.mkdirSync( path.dirname( path.join( repo, file ) ), { recursive: true } );
				fs.writeFileSync( path.join( repo, file ), content );
			}
			git( repo, [ 'add', '-A' ] );
			return run( repo, 'git', [ 'commit', '-q', '-m', 'probe', ...args ], env );
		}

		test( 'a commit with a PHP file PHPCS rejects is refused; a clean one goes through', () => {
			const refused = commit( { 'includes/bad.php': BAD_PHP } );
			expect( refused.status ).not.toBe( 0 );
			expect( refused.output ).toContain( 'includes/bad.php' );
			expect( run( repo, 'git', [ 'rev-parse', '--verify', '-q', 'HEAD' ] ).status ).not.toBe( 0 );

			const accepted = commit( { 'includes/bad.php': GOOD_PHP } );
			expect( accepted.status, accepted.output ).toBe( 0 );
		} );

		test( 'a partially staged file is checked as staged', () => {
			// Lefthook stashes unstaged changes, which needs a first commit.
			git( repo, [ 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'initial' ] );

			// Clean in the index, rejected in the working tree: the commit goes through and keeps the unstaged change.
			fs.writeFileSync( path.join( repo, 'partial.php' ), GOOD_PHP );
			git( repo, [ 'add', 'partial.php' ] );
			fs.writeFileSync( path.join( repo, 'partial.php' ), GOOD_PHP + BAD_PHP.replace( '<?php\n', '' ) );
			const accepted = run( repo, 'git', [ 'commit', '-q', '-m', 'probe' ] );
			expect( accepted.status, accepted.output ).toBe( 0 );
			expect( git( repo, [ 'show', 'HEAD:partial.php' ] ) ).toBe( GOOD_PHP );
			expect( fs.readFileSync( path.join( repo, 'partial.php' ), 'utf8' ) ).toContain( '$x=1;' );

			// Rejected in the index, clean in the working tree: the commit is refused.
			fs.writeFileSync( path.join( repo, 'partial.php' ), BAD_PHP );
			git( repo, [ 'add', 'partial.php' ] );
			fs.writeFileSync( path.join( repo, 'partial.php' ), GOOD_PHP );
			const refused = run( repo, 'git', [ 'commit', '-q', '-m', 'probe' ] );
			expect( refused.status ).not.toBe( 0 );
			expect( refused.output ).toContain( 'partial.php' );
			expect( fs.readFileSync( path.join( repo, 'partial.php' ), 'utf8' ) ).toBe( GOOD_PHP );
		} );

		test( 'a commit with no PHP file staged runs no check', () => {
			// PHPCS would reject this file, but it is not staged.
			fs.writeFileSync( path.join( repo, 'unstaged.php' ), BAD_PHP );
			fs.writeFileSync( path.join( repo, '.git/info/exclude' ), 'unstaged.php\n' );

			const result = commit( { 'notes.md': '# Notes\n' } );
			expect( result.status, result.output ).toBe( 0 );
			expect( result.output ).toContain( 'no matching files' );
		} );

		test( 'LEFTHOOK=0 and --no-verify skip the hooks', () => {
			const skippedByEnv = commit( { 'a.php': BAD_PHP }, [], { LEFTHOOK: '0' } );
			expect( skippedByEnv.status, skippedByEnv.output ).toBe( 0 );

			const skippedByFlag = commit( { 'b.php': BAD_PHP }, [ '--no-verify' ] );
			expect( skippedByFlag.status, skippedByFlag.output ).toBe( 0 );
		} );
	} );
} );

test.describe( 'CI workflow', () => {
	const workflow = YAML.parse( fs.readFileSync( path.join( ROOT, '.github/workflows/test.yml' ), 'utf8' ) );

	test( 'runs on every pull request, whatever it touches, and not on pushes', () => {
		// No paths-ignore: the suite reads every tracked file, documentation included.
		expect( workflow.on ).toEqual( { pull_request: null } );
	} );

	test( 'runs the full npm test suite, cancels superseded runs, and never runs the local hooks', () => {
		expect( workflow.concurrency[ 'cancel-in-progress' ] ).toBe( true );
		expect( String( workflow.env.LEFTHOOK ) ).toBe( '0' );
		const steps = Object.values( workflow.jobs ).flatMap( ( job ) => job.steps );
		expect( steps.map( ( step ) => step.run ) ).toContain( 'npm test' );
	} );
} );
