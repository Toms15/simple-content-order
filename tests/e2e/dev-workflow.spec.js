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
 * CI and LEFTHOOK are cleared first, so the hooks behave as on a developer's machine unless a test sets them.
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
	const result = spawnSync( command, args, { cwd, encoding: 'utf8', env: { ...base, ...env } } );
	return { status: result.status, output: `${ result.stdout }${ result.stderr }` };
}

test.describe( 'Local git hooks (lefthook)', () => {
	test( 'lefthook is a devDependency installed by the prepare script', () => {
		const pkg = JSON.parse( fs.readFileSync( path.join( ROOT, 'package.json' ), 'utf8' ) );
		expect( pkg.devDependencies ).toHaveProperty( 'lefthook' );
		expect( pkg.scripts.prepare ).toBe( 'lefthook install' );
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

		test.beforeEach( () => {
			repo = fs.mkdtempSync( path.join( os.tmpdir(), 'sortline-hooks-' ) );
			for ( const file of [ 'lefthook.yml', 'phpcs.xml.dist' ] ) {
				fs.copyFileSync( path.join( ROOT, file ), path.join( repo, file ) );
			}
			fs.symlinkSync( path.join( ROOT, 'vendor' ), path.join( repo, 'vendor' ) );
			fs.writeFileSync( path.join( repo, '.gitignore' ), '/vendor\n.phpcs-cache\n' );
			execFileSync( 'git', [ 'init', '-q' ], { cwd: repo } );
			execFileSync( 'git', [ 'config', 'user.name', 'Probe' ], { cwd: repo } );
			execFileSync( 'git', [ 'config', 'user.email', 'probe@example.org' ], { cwd: repo } );
			expect( run( repo, LEFTHOOK, [ 'install' ] ).status ).toBe( 0 );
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
			execFileSync( 'git', [ 'add', '-A' ], { cwd: repo } );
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

	test( 'runs only on pull requests, skipping the ones that touch only docs or wordpress.org assets', () => {
		expect( Object.keys( workflow.on ) ).toEqual( [ 'pull_request' ] );
		expect( workflow.on.pull_request ).toEqual( {
			'paths-ignore': [ '**/*.md', 'readme.txt', 'docs/**', '.wordpress-org/**' ],
		} );
	} );

	test( 'runs the full npm test suite, cancels superseded runs, and never runs the local hooks', () => {
		expect( workflow.concurrency[ 'cancel-in-progress' ] ).toBe( true );
		expect( String( workflow.env.LEFTHOOK ) ).toBe( '0' );
		const steps = Object.values( workflow.jobs ).flatMap( ( job ) => job.steps );
		expect( steps.map( ( step ) => step.run ) ).toContain( 'npm test' );
	} );
} );
