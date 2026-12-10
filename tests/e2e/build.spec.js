// @ts-check
const { execFileSync } = require( 'node:child_process' );
const fs = require( 'node:fs' );
const path = require( 'node:path' );
const { test, expect } = require( '@playwright/test' );
const { BUILD_DIR, ROOT, ZIP, ZIP_INSTALL_ROW, build, installZipThroughAdmin, removeZipInstall } = require( './utils/zip-install' );

// Top-level entries the distributable plugin may contain.
const SHIPPED_ENTRIES = [ 'sortline.php', 'uninstall.php', 'readme.txt', 'includes', 'assets', 'languages' ];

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
	test( 'npm run build ships the main file, uninstall.php, readme.txt and includes/ and nothing else', () => {
		build();

		const entries = fs.readdirSync( BUILD_DIR ).sort();
		expect( entries ).toEqual( expect.arrayContaining( [ 'includes', 'readme.txt', 'sortline.php', 'uninstall.php' ] ) );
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
			/^\.wordpress-org\//,
			/^(artifacts|test-results|playwright-report|build)\//,
			/^\.env/,
			/^\.wp-env/,
			/^(CLAUDE|CODING_STANDARDS|GLOSSARY|README)\.md$/,
			/^(composer\.(json|lock)|package(-lock)?\.json)$/,
			/^(phpcs|phpunit)\.xml(\.dist)?$/,
			/^playwright\.config\./,
			/^lefthook(-local)?\.yml$/,
			/^\.(gitignore|distignore|pcpignore|phpcs-cache|phpunit\.result\.cache)$/,
		];
		for ( const file of files ) {
			for ( const pattern of forbidden ) {
				expect( file, `"${ file }" must not ship` ).not.toMatch( pattern );
			}
		}
	} );

	test( 'nothing in the code, the tests or the build carries the name used before Sortline', () => {
		build();

		// Any spelling of the previous name: slug, snake case, namespace, constant, title, camel case.
		const previousName = /simple[-_ ]?content[-_ ]?order/i;
		// ADR 0004 records the previous name on purpose.
		const history = /^docs\/adr\/0004-rinomina-in-sortline\.md$/;

		const sources = trackedFiles()
			.filter( ( file ) => ! history.test( file ) && fs.existsSync( path.join( ROOT, file ) ) )
			.map( ( file ) => ( { label: file, file: path.join( ROOT, file ) } ) );
		const shipped = listFiles( BUILD_DIR ).map( ( file ) => ( {
			label: `build/sortline/${ file }`,
			file: path.join( BUILD_DIR, file ),
		} ) );
		expect( shipped.map( ( { label } ) => label ) ).toContain( 'build/sortline/sortline.php' );

		const residues = [ ...sources, ...shipped ].filter(
			( { label, file } ) => previousName.test( label ) || previousName.test( fs.readFileSync( file, 'latin1' ) )
		);
		expect( residues.map( ( { label } ) => label ) ).toEqual( [] );
	} );

	test( 'leaves the WordPress.org screenshots, icon and banners out of the build and the zip', () => {
		build( [ '--zip' ] );

		// They are committed, so only .distignore keeps them out.
		const assets = trackedFiles().filter( ( file ) => file.startsWith( '.wordpress-org/' ) );
		expect( assets ).toEqual(
			expect.arrayContaining(
				[
					...[ 1, 2, 3, 4 ].map( ( n ) => `screenshot-${ n }.png` ),
					'icon-128x128.png',
					'icon-256x256.png',
					'banner-772x250.png',
					'banner-1544x500.png',
				].map( ( name ) => `.wordpress-org/${ name }` )
			)
		);

		const names = new Set( assets.map( ( file ) => path.basename( file ) ) );
		const built = listFiles( BUILD_DIR );
		const zipped = execFileSync( 'unzip', [ '-Z1', ZIP ], { encoding: 'utf8' } ).trim().split( '\n' );
		for ( const file of [ ...built, ...zipped ] ) {
			expect( file, `"${ file }" must not ship` ).not.toMatch( /(^|\/)\.wordpress-org(\/|$)/ );
			expect( names.has( path.basename( file ) ), `"${ file }" must not ship` ).toBe( false );
		}
	} );

	test( 'build/ and zip files are not tracked by git', () => {
		build( [ '--zip' ] );

		const ignored = execFileSync(
			'git',
			[ 'check-ignore', 'build/sortline/sortline.php', 'build/sortline.zip', 'other.zip' ],
			{ cwd: ROOT, encoding: 'utf8' }
		)
			.trim()
			.split( '\n' );
		expect( ignored ).toHaveLength( 3 );

		expect( trackedFiles().filter( ( file ) => file.startsWith( 'build/' ) || file.endsWith( '.zip' ) ) ).toEqual( [] );
	} );

	test.describe( 'zip', () => {
		test.beforeEach( removeZipInstall );
		test.afterEach( removeZipInstall );

		test( 'npm run zip packs sortline/ at the root, installs from Plugins > Add New and activates', async ( {
			page,
		} ) => {
			build( [ '--zip' ] );

			const entries = execFileSync( 'unzip', [ '-Z1', ZIP ], { encoding: 'utf8' } ).trim().split( '\n' );
			for ( const entry of entries ) {
				expect( entry ).toMatch( /^sortline\// );
			}
			const zippedFiles = entries
				.filter( ( entry ) => ! entry.endsWith( '/' ) )
				.map( ( entry ) => entry.replace( /^sortline\//, '' ) )
				.sort();
			expect( zippedFiles ).toEqual( listFiles( BUILD_DIR ) );

			await installZipThroughAdmin( page );

			const row = page.locator( ZIP_INSTALL_ROW );
			await expect( row ).toHaveClass( /\bactive\b/ );
			await expect( row.locator( '.plugin-title strong' ) ).toHaveText( 'Sortline' );
			const body = await page.locator( 'body' ).innerText();
			expect( body ).not.toMatch( /(Fatal error|Parse error|Warning|Notice|Deprecated):\s/ );
		} );
	} );
} );
