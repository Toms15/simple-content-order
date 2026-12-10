// @ts-check
const { execFileSync } = require( 'node:child_process' );
const fs = require( 'node:fs' );
const path = require( 'node:path' );
const { test, expect } = require( '@playwright/test' );
const { BUILD_DIR, ROOT, ZIP, build } = require( './utils/zip-install' );

/**
 * README.md, the page GitHub shows. These check the file, not a browser.
 */
const README_MD = path.join( ROOT, 'README.md' );
const README = fs.existsSync( README_MD ) ? fs.readFileSync( README_MD, 'utf8' ) : '';
const README_TXT = fs.readFileSync( path.join( ROOT, 'readme.txt' ), 'utf8' );
const MAIN_FILE = fs.readFileSync( path.join( ROOT, 'sortline.php' ), 'utf8' );

const WPORG = 'https://wordpress.org/plugins/sortline/';

/**
 * The `## Heading` lines of README.md, in order.
 *
 * @return {string[]}
 */
function sections() {
	return [ ...README.matchAll( /^## (.+)$/gm ) ].map( ( match ) => match[ 1 ].trim() );
}

/**
 * The body of a `## Section` of README.md, up to the next `## ` heading.
 *
 * @param {string} name Section name.
 * @return {string}
 */
function section( name ) {
	return README.match( new RegExp( `^## ${ name }\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm' ) )?.[ 1 ] ?? '';
}

/**
 * A `Name: value` header of readme.txt.
 *
 * @param {string} name Header name.
 * @return {string|undefined}
 */
function txtHeader( name ) {
	return README_TXT.match( new RegExp( `^${ name }:[ \\t]*(.+)$`, 'm' ) )?.[ 1 ].trim();
}

test.describe( 'README.md', () => {
	test( 'is tracked by git', () => {
		const tracked = execFileSync( 'git', [ 'ls-files', 'README.md' ], { cwd: ROOT, encoding: 'utf8' } ).trim();
		expect( tracked ).toBe( 'README.md' );
	} );

	test( 'opens with the WordPress.org banner and the plugin name', () => {
		const lines = README.split( '\n' );
		expect( lines[ 0 ] ).toBe( '![Sortline](.wordpress-org/banner-1544x500.png)' );
		expect( README ).toMatch( /^# Sortline$/m );
		expect( README.indexOf( '# Sortline' ) ).toBeGreaterThan( README.indexOf( 'banner-1544x500.png' ) );
	} );

	test( 'shows the CI, licence, requirements and WordPress.org badges', () => {
		const badges = README.slice( 0, README.search( /^## /m ) );
		expect( badges ).toContain(
			'[![CI](https://github.com/Toms15/sortline/actions/workflows/test.yml/badge.svg)](https://github.com/Toms15/sortline/actions/workflows/test.yml)'
		);
		expect( fs.existsSync( path.join( ROOT, '.github/workflows/test.yml' ) ) ).toBe( true );
		expect( badges ).toMatch( /\[!\[[^\]]*GPLv2 or later\]\(https:\/\/img\.shields\.io\/badge\/[^)]*GPLv2%2B[^)]*\)\]\(https:\/\/www\.gnu\.org\/licenses\/gpl-2\.0\.html\)/ );
		expect( badges ).toMatch( /!\[WordPress 6\.5\+\]\(https:\/\/img\.shields\.io\/badge\/WordPress-6\.5%2B-[^)]+\)/ );
		expect( badges ).toMatch( /!\[PHP 8\.1\+\]\(https:\/\/img\.shields\.io\/badge\/PHP-8\.1%2B-[^)]+\)/ );
		for ( const kind of [ 'v', 'installs', 'rating' ] ) {
			expect( badges ).toContain( `(https://img.shields.io/wordpress/plugin/${ kind }/sortline.svg)](${ WPORG })` );
		}
	} );

	test( 'has the sections of the Dotnote README, in order', () => {
		expect( sections() ).toEqual( [
			'Features',
			'Screenshots',
			'Requirements',
			'Installation',
			'Developers',
			'Contributing',
			'Licence',
		] );
	} );

	test( 'shows the four screenshots with the readme.txt captions', () => {
		const captions = [ ...README_TXT.matchAll( /^(\d+)\. (.+)$/gm ) ]
			.filter( ( match ) => README_TXT.indexOf( match[ 0 ] ) > README_TXT.indexOf( '== Screenshots ==' ) )
			.filter( ( match ) => README_TXT.indexOf( match[ 0 ] ) < README_TXT.indexOf( '== Changelog ==' ) )
			.map( ( match ) => match[ 2 ] );
		expect( captions ).toHaveLength( 4 );

		const screenshots = section( 'Screenshots' );
		const images = [ ...screenshots.matchAll( /!\[[^\]]+\]\((\.wordpress-org\/screenshot-\d\.png)\)/g ) ].map( ( match ) => match[ 1 ] );
		expect( images ).toEqual( [ 1, 2, 3, 4 ].map( ( n ) => `.wordpress-org/screenshot-${ n }.png` ) );
		for ( const image of images ) {
			expect( fs.existsSync( path.join( ROOT, image ) ), `${ image } exists` ).toBe( true );
		}
		for ( const caption of captions ) {
			expect( screenshots ).toContain( caption );
		}
	} );

	test( 'states the same requirements and licence as readme.txt', () => {
		const requirements = section( 'Requirements' );
		expect( requirements ).toContain( `WordPress ${ txtHeader( 'Requires at least' ) } or later` );
		expect( requirements ).toContain( `PHP ${ txtHeader( 'Requires PHP' ) } or later` );
		expect( txtHeader( 'License' ) ).toBe( 'GPLv2 or later' );
		expect( section( 'Licence' ) ).toContain( 'GPLv2 or later' );
		expect( section( 'Licence' ) ).toContain( txtHeader( 'License URI' ) );
	} );

	test( 'lists the features readme.txt lists, by the same names and in the same order', () => {
		// The bold name each feature bullet starts with.
		const names = ( text, bullet ) =>
			[ ...text.matchAll( new RegExp( `^\\${ bullet } \\*\\*([^*]+)\\*\\*`, 'gm' ) ) ].map( ( match ) => match[ 1 ] );
		const txtFeatures = README_TXT.match( /^= Features =\n([\s\S]*?)(?=^= |^== )/m )?.[ 1 ] ?? '';
		const fromTxt = names( txtFeatures, '*' );
		expect( fromTxt.length ).toBeGreaterThanOrEqual( 5 );
		expect( fromTxt.length, 'every readme.txt feature starts with a bold name' ).toBe( txtFeatures.match( /^\* /gm )?.length );

		const features = section( 'Features' );
		expect( features.match( /^- /gm )?.length, 'every README.md feature starts with a bold name' ).toBe( names( features, '-' ).length );
		expect( names( features, '-' ) ).toEqual( fromTxt );
	} );

	test( 'explains installing from the directory and from a zip', () => {
		const installation = section( 'Installation' );
		expect( installation ).toContain( 'Plugins > Add New' );
		expect( installation ).toContain( '"Sortline"' );
		expect( installation ).toContain( 'https://downloads.wordpress.org/plugin/sortline.zip' );
		expect( installation ).toContain( 'npm run zip' );
		expect( installation ).toContain( 'build/sortline.zip' );
		expect( installation ).toContain( 'Upload Plugin' );
		expect( installation ).toContain( 'Tools > Content Order' );
	} );

	test( 'documents orderby=manual, the Query Loop toggle, which queries follow the order and sticky posts', () => {
		const developers = section( 'Developers' );
		expect( developers ).toMatch( /new WP_Query\(\s*array\([\s\S]*'orderby'\s*=>\s*'manual'/ );
		expect( developers ).toMatch( /get_posts\(\s*array\([\s\S]*'orderby'\s*=>\s*'manual'/ );
		expect( developers ).toContain( '?orderby=manual' );
		expect( developers ).toContain( '/wp-json/wp/v2/' );
		expect( developers ).toContain( 'Manual order' );
		expect( developers ).toContain( 'Query Loop' );
		// A saved block whose post type is no longer sortable (readme.txt FAQ).
		expect( developers ).toMatch( /stops being sortable after the block was saved/ );
		// Which queries follow the manual order (ADR 0001) and which keep their own.
		for ( const phrase of [ 'admin list', 'archives', 'blog home', 'without `orderby`', 'searches', 'feeds', 'orderby=date' ] ) {
			expect( developers ).toContain( phrase );
		}
		// The sequence of the Reorder screen, and `order` ignored.
		expect( developers ).toContain( '`menu_order`' );
		expect( developers ).toMatch( /`order` is ignored/ );
		// Sticky posts (ADR 0002).
		expect( developers ).toMatch( /[Ss]ticky posts/ );
		// Not sortable: no effect, REST rejects it.
		expect( developers ).toMatch( /not sortable/ );
	} );

	test( 'explains development with wp-env, npm test and the release', () => {
		const contributing = section( 'Contributing' );
		for ( const command of [ 'npm install', 'composer install', 'npm run env:start', 'npm test', 'npm run env:stop', 'npm run zip' ] ) {
			expect( contributing ).toContain( command );
		}
		expect( contributing ).toContain( 'http://localhost:8888' );
		expect( contributing ).toContain( 'https://github.com/Toms15/sortline/issues' );
		expect( contributing ).toContain( '[`GLOSSARY.md`](GLOSSARY.md)' );
		expect( contributing ).toContain( '[`CODING_STANDARDS.md`](CODING_STANDARDS.md)' );
		// Every place the release step names, where the version or its notes live.
		for ( const place of [ '`Version` header', '`VERSION` constant', '`Stable tag`', 'Changelog', 'Upgrade Notice', '`package.json`/`package-lock.json`' ] ) {
			expect( contributing ).toContain( place );
		}
		expect( MAIN_FILE ).toMatch( /^const VERSION\s+=/m );
	} );

	test( 'explains the tag-based deploy to WordPress.org in the Release subsection', () => {
		const release = README.match( /^### Release\n([\s\S]*?)(?=^##)/m )?.[ 1 ] ?? '';
		expect( release ).not.toBe( '' );
		// A tag X.Y.Z, without a "v", pushed from a commit on main.
		expect( release ).toMatch( /git tag 1\.2\.3/ );
		expect( release ).toMatch( /git push origin 1\.2\.3/ );
		expect( release ).toMatch( /without a "v"/ );
		expect( release ).toMatch( /commit on `main`/ );
		// What the deploy workflow does and what release-check verifies.
		for ( const text of [ '[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)', '`trunk/`', '`tags/<version>/`', '`assets/`', '[`bin/release-check.mjs`](bin/release-check.mjs)', '[`bin/require-on-main.sh`](bin/require-on-main.sh)' ] ) {
			expect( release ).toContain( text );
		}
		const check = release.match( /release-check[\s\S]*?\n\n/ )?.[ 0 ] ?? '';
		for ( const place of [ '`Version` header', '`VERSION` constant', '`Stable tag`', 'Changelog' ] ) {
			expect( check, place ).toContain( place );
		}
		// The manual dry run, and the environment with the SVN secrets.
		expect( release ).toContain( 'Run workflow' );
		expect( release ).toMatch( /dry run[\s\S]*never commits/ );
		for ( const text of [ '`wordpress-org`', '`SVN_USERNAME`', '`SVN_PASSWORD`' ] ) {
			expect( release ).toContain( text );
		}
		// Restricting the environment is the owner's repository setting, not the workflow's.
		expect( release ).not.toMatch( /`wordpress-org`, limited to version tags/ );
		expect( release ).toMatch( /owner creates in the repository settings/ );
		expect( release ).toMatch( /not of this workflow/ );
		// GitHub keeps one pending run per concurrency group; the stops come before the commit.
		expect( release ).toContain( 'push one release tag at a time' );
		expect( release ).toContain( 'Before committing to SVN' );
		expect( release ).not.toContain( 'Before touching SVN' );
	} );

	test( 'links only to files that exist in the repository', () => {
		const targets = [ ...README.matchAll( /\]\((?!https?:\/\/|#)([^)\s]+)\)/g ) ].map( ( match ) => match[ 1 ] );
		expect( targets.length ).toBeGreaterThan( 0 );
		for ( const target of targets ) {
			expect( fs.existsSync( path.join( ROOT, target ) ), `${ target } exists` ).toBe( true );
		}
	} );

	test( 'is left out of the build and the zip', () => {
		build( [ '--zip' ] );
		expect( fs.existsSync( path.join( BUILD_DIR, 'README.md' ) ) ).toBe( false );
		const zipped = execFileSync( 'unzip', [ '-Z1', ZIP ], { encoding: 'utf8' } ).trim().split( '\n' );
		expect( zipped.filter( ( entry ) => /readme\.md$/i.test( entry ) ) ).toEqual( [] );
		expect( zipped ).toContain( 'sortline/readme.txt' );
	} );
} );
