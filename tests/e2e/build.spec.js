// @ts-check
const { execFileSync } = require( 'node:child_process' );
const fs = require( 'node:fs' );
const path = require( 'node:path' );
const { test, expect } = require( '@playwright/test' );
const { wpCli } = require( './utils/wp-cli' );

const ROOT = path.resolve( __dirname, '../..' );
const BUILD_DIR = path.join( ROOT, 'build/simple-content-order' );
const ZIP = path.join( ROOT, 'build/simple-content-order.zip' );

// Top-level entries the distributable plugin may contain.
const SHIPPED_ENTRIES = [ 'simple-content-order.php', 'readme.txt', 'includes', 'assets', 'languages' ];

// Folder the zip is installed under in wp-env, where the working copy occupies its own name
// (see the fixtures mu-plugin).
const ZIP_INSTALL_DIR = 'simple-content-order-zip-install';
const ZIP_INSTALL_OPTION = 'simple_content_order_fixtures_zip_install_dir';

/**
 * Runs bin/build.sh with the given arguments.
 *
 * @param {string[]} args
 */
function build( args = [] ) {
	execFileSync( 'bash', [ 'bin/build.sh', ...args ], { cwd: ROOT, stdio: 'pipe' } );
}

/**
 * Lists the files under a directory, relative to it, sorted.
 *
 * @param {string} dir
 * @return {string[]}
 */
function listFiles( dir ) {
	return fs
		.readdirSync( dir, { recursive: true, withFileTypes: true } )
		.filter( ( entry ) => entry.isFile() )
		.map( ( entry ) => path.relative( dir, path.join( entry.parentPath, entry.name ) ) )
		.sort();
}

/**
 * Lists the files git tracks, relative to the repository root.
 *
 * @return {string[]}
 */
function trackedFiles() {
	return execFileSync( 'git', [ 'ls-files', '-z' ], { cwd: ROOT, encoding: 'utf8' } )
		.split( '\0' )
		.filter( Boolean );
}

test.describe( 'Distributable package', () => {
	test( 'npm run build ships the main file, readme.txt and includes/ and nothing else', () => {
		build();

		const entries = fs.readdirSync( BUILD_DIR ).sort();
		expect( entries ).toEqual( expect.arrayContaining( [ 'includes', 'readme.txt', 'simple-content-order.php' ] ) );
		for ( const entry of entries ) {
			expect( SHIPPED_ENTRIES, `unexpected "${ entry }" in the build` ).toContain( entry );
		}

		// Every file in the build is a tracked file, copied as it is in the working tree.
		const tracked = trackedFiles();
		const files = listFiles( BUILD_DIR );
		expect( files ).toContain( 'includes/settings.php' );
		expect( files ).toContain( 'assets/css/reorder.css' );
		expect( files ).toContain( 'assets/js/reorder.js' );
		for ( const file of files ) {
			expect( tracked ).toContain( file );
			expect( fs.readFileSync( path.join( BUILD_DIR, file ) ) ).toEqual( fs.readFileSync( path.join( ROOT, file ) ) );
		}

		// And every tracked file that belongs to the plugin is in the build.
		const shipped = tracked.filter( ( file ) => SHIPPED_ENTRIES.includes( file.split( '/' )[ 0 ] ) );
		expect( files ).toEqual( shipped.sort() );
	} );

	test( 'leaves out tests, tooling, internal docs, .env files and untracked files', () => {
		const probes = [ 'includes/untracked-probe.php', '.env.build-probe' ].map( ( file ) => path.join( ROOT, file ) );
		try {
			for ( const probe of probes ) {
				fs.writeFileSync( probe, 'probe\n' );
			}
			build();
		} finally {
			for ( const probe of probes ) {
				fs.rmSync( probe, { force: true } );
			}
		}

		const files = listFiles( BUILD_DIR );
		expect( files ).not.toContain( 'includes/untracked-probe.php' );
		expect( files ).not.toContain( '.env.build-probe' );

		const forbidden = [
			/^tests\//,
			/^bin\//,
			/^docs\//,
			/^vendor\//,
			/^node_modules\//,
			/^\.github\//,
			/^(artifacts|test-results|playwright-report|build)\//,
			/^\.env/,
			/^\.wp-env/,
			/^(CLAUDE|CODING_STANDARDS|GLOSSARY|README)\.md$/,
			/^(composer\.(json|lock)|package(-lock)?\.json)$/,
			/^(phpcs|phpunit)\.xml(\.dist)?$/,
			/^playwright\.config\./,
			/^\.(gitignore|distignore|pcpignore|phpcs-cache|phpunit\.result\.cache)$/,
		];
		for ( const file of files ) {
			for ( const pattern of forbidden ) {
				expect( file, `"${ file }" must not ship` ).not.toMatch( pattern );
			}
		}
	} );

	test( 'build/ and zip files are not tracked by git', () => {
		build( [ '--zip' ] );

		const ignored = execFileSync(
			'git',
			[ 'check-ignore', 'build/simple-content-order/simple-content-order.php', 'build/simple-content-order.zip', 'other.zip' ],
			{ cwd: ROOT, encoding: 'utf8' }
		)
			.trim()
			.split( '\n' );
		expect( ignored ).toHaveLength( 3 );

		expect( trackedFiles().filter( ( file ) => file.startsWith( 'build/' ) || file.endsWith( '.zip' ) ) ).toEqual( [] );
	} );

	test.describe( 'zip', () => {
		// Removes the copy installed from the zip and leaves the working copy as the active plugin,
		// as the other suites expect. Runs before each test too, so an interrupted run can't leave
		// a folder behind that makes the next upload fail with "Destination folder already exists".
		const removeZipInstall = () => {
			wpCli( [ 'option', 'delete', ZIP_INSTALL_OPTION ] );
			try {
				wpCli( [ 'plugin', 'deactivate', ZIP_INSTALL_DIR ] );
			} catch {
				// Not installed or not active.
			}
			execFileSync( 'npx', [ 'wp-env', 'run', 'cli', 'rm', '-rf', `wp-content/plugins/${ ZIP_INSTALL_DIR }` ], {
				stdio: 'pipe',
			} );
			wpCli( [ 'plugin', 'activate', 'simple-content-order' ] );
		};

		test.beforeEach( removeZipInstall );
		test.afterEach( removeZipInstall );

		test( 'npm run zip packs simple-content-order/ at the root, installs from Plugins > Add New and activates', async ( {
			page,
		} ) => {
			build( [ '--zip' ] );

			const entries = execFileSync( 'unzip', [ '-Z1', ZIP ], { encoding: 'utf8' } ).trim().split( '\n' );
			for ( const entry of entries ) {
				expect( entry ).toMatch( /^simple-content-order\// );
			}
			const zippedFiles = entries
				.filter( ( entry ) => ! entry.endsWith( '/' ) )
				.map( ( entry ) => entry.replace( /^simple-content-order\//, '' ) )
				.sort();
			expect( zippedFiles ).toEqual( listFiles( BUILD_DIR ) );

			// Only one copy of the plugin can be active at a time.
			wpCli( [ 'plugin', 'deactivate', 'simple-content-order' ] );
			wpCli( [ 'option', 'update', ZIP_INSTALL_OPTION, ZIP_INSTALL_DIR ] );

			await page.goto( '/wp-admin/plugin-install.php' );
			await page.locator( '.upload-view-toggle' ).click();
			await page.locator( '#pluginzip' ).setInputFiles( ZIP );
			await page.locator( '#install-plugin-submit' ).click();

			await expect( page.locator( '.wrap' ) ).toContainText( 'Plugin installed successfully.' );
			await page.getByRole( 'link', { name: 'Activate Plugin' } ).click();

			await expect( page.locator( '#message' ) ).toContainText( 'Plugin activated.' );
			const row = page.locator( `tr[data-plugin="${ ZIP_INSTALL_DIR }/simple-content-order.php"]` );
			await expect( row ).toHaveClass( /\bactive\b/ );
			await expect( row.locator( '.plugin-title strong' ) ).toHaveText( 'Simple Content Order' );
			const body = await page.locator( 'body' ).innerText();
			expect( body ).not.toMatch( /(Fatal error|Parse error|Warning|Notice|Deprecated):\s/ );
		} );
	} );
} );
