// @ts-check
const { spawnSync } = require( 'node:child_process' );
const fs = require( 'node:fs' );
const os = require( 'node:os' );
const path = require( 'node:path' );
const { test, expect } = require( '@playwright/test' );
const YAML = require( 'yaml' );

/**
 * The minimum WordPress the plugin declares, and the CI job that runs the suite on it.
 * bin/wp-min-version.mjs reads `Requires at least` from sortline.php; the job passes it to
 * wp-env as WP_ENV_CORE, while .wp-env.json, and so the local environment, stays on the latest.
 */
const ROOT = path.resolve( __dirname, '../..' );
const SCRIPT = path.join( ROOT, 'bin/wp-min-version.mjs' );
const WORKFLOW = YAML.parse( fs.readFileSync( path.join( ROOT, '.github/workflows/test.yml' ), 'utf8' ) );
const JOB = WORKFLOW.jobs.test;

/**
 * A `Name: value` header of readme.txt or of the main plugin file.
 *
 * @param {string} file Path relative to the repository root.
 * @param {string} name Header name.
 * @return {string|undefined}
 */
function header( file, name ) {
	const text = fs.readFileSync( path.join( ROOT, file ), 'utf8' );
	return text.match( new RegExp( `^[\\s*]*${ name }:[ \\t]*(.+)$`, 'm' ) )?.[ 1 ].trim();
}

/**
 * Runs bin/wp-min-version.mjs.
 *
 * @param {string[]} args
 * @return {{ status: number|null, stdout: string, stderr: string }}
 */
function minVersion( args = [] ) {
	const result = spawnSync( process.execPath, [ SCRIPT, ...args ], { cwd: ROOT, encoding: 'utf8' } );
	return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/**
 * Runs the workflow steps a matrix entry runs, up to `npm test`, that set its environment,
 * and returns what they wrote to $GITHUB_ENV.
 *
 * @param {Record<string, string>} matrix
 * @return {string}
 */
function githubEnvFor( matrix ) {
	const dir = fs.mkdtempSync( path.join( os.tmpdir(), 'sortline-github-env-' ) );
	const githubEnv = path.join( dir, 'env' );
	fs.writeFileSync( githubEnv, '' );
	try {
		/** @type {{ if?: string, run?: string }[]} */
		const steps = JOB.steps;
		const end = steps.findIndex( ( step ) => step.run === 'npm test' );
		for ( const step of steps.slice( 0, end ).filter( ( item ) => item.run?.includes( 'GITHUB_ENV' ) ) ) {
			const condition = step.if?.match( /^matrix\.wordpress == '(\w+)'$/ );
			expect( ! step.if || condition, `unsupported condition: ${ step.if }` ).toBeTruthy();
			if ( condition && condition[ 1 ] !== matrix.wordpress ) {
				continue;
			}
			const result = spawnSync( 'bash', [ '-e', '-c', step.run ?? '' ], {
				cwd: ROOT,
				encoding: 'utf8',
				env: { ...process.env, GITHUB_ENV: githubEnv },
			} );
			expect( result.status, `${ result.stdout }${ result.stderr }` ).toBe( 0 );
		}
		return fs.readFileSync( githubEnv, 'utf8' );
	} finally {
		fs.rmSync( dir, { recursive: true, force: true } );
	}
}

test.describe( 'Minimum WordPress', () => {
	test( 'the main file, readme.txt and phpcs.xml.dist declare the same minimum', () => {
		const minimum = header( 'sortline.php', 'Requires at least' );
		expect( minimum ).toMatch( /^\d+\.\d+$/ );
		expect( header( 'readme.txt', 'Requires at least' ) ).toBe( minimum );

		const phpcs = fs.readFileSync( path.join( ROOT, 'phpcs.xml.dist' ), 'utf8' );
		expect( phpcs.match( /<config name="minimum_wp_version" value="([^"]+)"\/>/ )?.[ 1 ] ).toBe( minimum );
	} );

	test( 'bin/wp-min-version.mjs reads the minimum from the Requires at least header', () => {
		const minimum = header( 'sortline.php', 'Requires at least' );
		expect( minVersion().stdout ).toBe( `${ minimum }\n` );
		expect( minVersion( [ '--core' ] ).stdout ).toBe( `https://wordpress.org/wordpress-${ minimum }.zip\n` );

		// It follows the header when the minimum changes, and fails without one.
		const dir = fs.mkdtempSync( path.join( os.tmpdir(), 'sortline-min-version-' ) );
		try {
			const changed = path.join( dir, 'changed.php' );
			fs.writeFileSync( changed, "<?php\n/**\n * Plugin Name:       Probe\n * Requires at least: 6.9\n */\n" );
			expect( minVersion( [ '--core', changed ] ).stdout ).toBe( 'https://wordpress.org/wordpress-6.9.zip\n' );
			expect( minVersion( [ changed ] ).stdout ).toBe( '6.9\n' );

			const missing = path.join( dir, 'missing.php' );
			fs.writeFileSync( missing, "<?php\n/**\n * Plugin Name: Probe\n */\n" );
			const result = minVersion( [ missing ] );
			expect( result.status ).not.toBe( 0 );
			expect( result.stdout ).toBe( '' );
		} finally {
			fs.rmSync( dir, { recursive: true, force: true } );
		}
	} );

	test( 'the local environment pins no core, so it runs the latest WordPress', () => {
		const config = JSON.parse( fs.readFileSync( path.join( ROOT, '.wp-env.json' ), 'utf8' ) );
		expect( config ).not.toHaveProperty( 'core' );
		expect( JSON.stringify( WORKFLOW ) ).not.toContain( '.wp-env.override.json' );
	} );

	test( 'CI runs npm test on the latest WordPress and, in a second job, on the declared minimum', () => {
		expect( JOB.strategy[ 'fail-fast' ] ).toBe( false );
		expect( JOB.strategy.matrix.include ).toEqual( [
			{ wordpress: 'latest', name: 'npm test' },
			{ wordpress: 'minimum', name: 'npm test (minimum WordPress)' },
		] );
		expect( JOB.name ).toBe( '${{ matrix.name }}' );
		expect( JOB.steps.filter( ( /** @type {{ run?: string }} */ step ) => step.run === 'npm test' ) ).toHaveLength( 1 );
		// No version is written by hand in the workflow.
		expect( JSON.stringify( WORKFLOW ) ).not.toMatch( /wordpress-\d|WordPress\/WordPress#|\b6\.5\b/ );

		expect( githubEnvFor( { wordpress: 'latest' } ) ).toBe( '' );
		expect( githubEnvFor( { wordpress: 'minimum' } ) ).toBe( `WP_ENV_CORE=${ minVersion( [ '--core' ] ).stdout }` );
	} );

	test( 'the suite runs on the WordPress it was started with', async ( { request } ) => {
		const html = await ( await request.get( '/' ) ).text();
		const running = html.match( /<meta name="generator" content="WordPress ([\d.]+)"/ )?.[ 1 ];
		expect( running ).toBeTruthy();

		if ( process.env.WP_ENV_CORE ) {
			// The CI job on the minimum: the core it asked for, not the latest.
			const minimum = header( 'sortline.php', 'Requires at least' );
			expect( process.env.WP_ENV_CORE ).toBe( `https://wordpress.org/wordpress-${ minimum }.zip` );
			expect( running ).toBe( minimum );
		} else {
			// The default environment: the latest WordPress, at least the one the plugin is tested up to.
			const [ major, minor ] = String( running ).split( '.' ).map( Number );
			const [ testedMajor, testedMinor ] = String( header( 'readme.txt', 'Tested up to' ) ).split( '.' ).map( Number );
			expect( major * 100 + minor ).toBeGreaterThanOrEqual( testedMajor * 100 + testedMinor );
		}
	} );
} );
