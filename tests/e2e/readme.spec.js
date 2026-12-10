// @ts-check
const fs = require( 'node:fs' );
const path = require( 'node:path' );
const { test, expect } = require( '@playwright/test' );

/**
 * What WordPress.org shows of the plugin: readme.txt, the main file's header and the
 * screenshots. These check files, not a browser; Plugin Check (`npm run test:plugin-check`)
 * validates readme.txt against the WordPress.org rules on top of this.
 */
const ROOT = path.resolve( __dirname, '../..' );
const README = fs.readFileSync( path.join( ROOT, 'readme.txt' ), 'utf8' );
const MAIN_FILE = fs.readFileSync( path.join( ROOT, 'sortline.php' ), 'utf8' );
const PACKAGE = JSON.parse( fs.readFileSync( path.join( ROOT, 'package.json' ), 'utf8' ) );
const PACKAGE_LOCK = JSON.parse( fs.readFileSync( path.join( ROOT, 'package-lock.json' ), 'utf8' ) );

const SHORT_DESCRIPTION = 'Drag and drop manual order for posts and custom post types';

/**
 * A `Name: value` header of readme.txt or of the main plugin file.
 *
 * @param {string} text File contents.
 * @param {string} name Header name.
 * @return {string|undefined}
 */
function header( text, name ) {
	return text.match( new RegExp( `^[\\s*]*${ name }:[ \\t]*(.+)$`, 'm' ) )?.[ 1 ].trim();
}

/**
 * The body of a `== Section ==` of readme.txt.
 *
 * @param {string} name Section name.
 * @return {string}
 */
function section( name ) {
	return README.match( new RegExp( `^== ${ name } ==\\n([\\s\\S]*?)(?=^== |(?![\\s\\S]))`, 'm' ) )?.[ 1 ] ?? '';
}

/**
 * The `= Heading =` lines of a section of readme.txt, in order.
 *
 * @param {string} name Section name.
 * @return {string[]}
 */
function headings( name ) {
	return [ ...section( name ).matchAll( /^= (.+) =$/gm ) ].map( ( match ) => match[ 1 ] );
}

test.describe( 'readme.txt and the plugin header', () => {
	test( 'declare version 1.0.0 and the same requirements as the main file and package.json', () => {
		expect( README.startsWith( '=== Sortline ===\n' ) ).toBe( true );
		expect( header( README, 'Stable tag' ) ).toBe( '1.0.0' );
		expect( header( README, 'Requires at least' ) ).toBe( '6.5' );
		expect( header( README, 'Tested up to' ) ).toBe( '7.2' );
		expect( header( README, 'Requires PHP' ) ).toBe( '8.1' );

		expect( header( MAIN_FILE, 'Version' ) ).toBe( '1.0.0' );
		expect( MAIN_FILE ).toContain( "const VERSION     = '1.0.0';" );
		expect( header( MAIN_FILE, 'Requires at least' ) ).toBe( '6.5' );
		expect( header( MAIN_FILE, 'Requires PHP' ) ).toBe( '8.1' );
		expect( header( MAIN_FILE, 'License' ) ).toBe( header( README, 'License' ) );

		expect( PACKAGE.version ).toBe( '1.0.0' );
		expect( PACKAGE_LOCK.version ).toBe( '1.0.0' );
		expect( PACKAGE_LOCK.packages[ '' ].version ).toBe( '1.0.0' );
	} );

	test( 'name the author with a link to GitHub and no plugin URI', () => {
		expect( header( MAIN_FILE, 'Author' ) ).toBe( 'Tommaso Costantini' );
		expect( header( MAIN_FILE, 'Author URI' ) ).toBe( 'https://github.com/Toms15' );
		expect( MAIN_FILE ).not.toMatch( /Plugin URI:/ );
		expect( header( README, 'Contributors' ) ).toBe( 'toms15' );
	} );

	test( 'have the short description, within the 150 characters WordPress.org shows', () => {
		// The first paragraph after the headers.
		const short = README.split( '\n\n' )[ 1 ].trim();
		expect( short ).toBe( SHORT_DESCRIPTION );
		expect( short.length ).toBeLessThanOrEqual( 150 );
		expect( header( MAIN_FILE, 'Description' ) ).toBe( SHORT_DESCRIPTION );
	} );

	test( 'keep the tags, at most five', () => {
		const tags = ( header( README, 'Tags' ) ?? '' ).split( ',' ).map( ( tag ) => tag.trim() );
		expect( tags ).toEqual( [ 'order', 'sort', 'custom post type', 'drag and drop', 'menu order' ] );
	} );

	test( 'have every section the WordPress.org page needs, in order', () => {
		expect( [ ...README.matchAll( /^== (.+) ==$/gm ) ].map( ( match ) => match[ 1 ] ) ).toEqual( [
			'Description',
			'Installation',
			'Frequently Asked Questions',
			'Screenshots',
			'Changelog',
			'Upgrade Notice',
		] );
	} );

	test( 'list the features in the description and keep the Phosphor credits', () => {
		const description = section( 'Description' );
		expect( headings( 'Description' ) ).toEqual( [ 'Features', 'Credits' ] );
		const features = description.match( /^= Features =\n([\s\S]*?)(?=^= )/m )?.[ 1 ] ?? '';
		expect( features.match( /^\* /gm )?.length ?? 0 ).toBeGreaterThanOrEqual( 5 );
		for ( const feature of [ 'Reorder screen', 'Drag and drop', 'Reset order', "'orderby' => 'manual'", 'Query Loop block', 'menu_order' ] ) {
			expect( features ).toContain( feature );
		}
		expect( description ).toContain( '[Phosphor Icons](https://phosphoricons.com/)' );
		expect( description ).toContain( 'Copyright (c) 2023 Phosphor Icons' );
	} );

	test( 'explain the installation step by step', () => {
		const steps = section( 'Installation' ).match( /^\d+\. .+$/gm ) ?? [];
		expect( steps.length ).toBeGreaterThanOrEqual( 3 );
		expect( section( 'Installation' ) ).toContain( 'Tools > Content Order' );
	} );

	test( 'keep the current FAQ', () => {
		expect( headings( 'Frequently Asked Questions' ) ).toEqual( [
			'Which queries follow the manual order?',
			'Why do get_posts(), the REST API and the Query Loop block still sort by date?',
			'How do I ask for the manual order explicitly?',
			'Where do new posts go?',
			'What about posts created while a post type is not sortable?',
			'What if the order changes while I am reordering?',
			'What happens to the order if I deactivate or delete the plugin?',
		] );
	} );

	test( 'have four screenshot captions, each with its committed screenshot', () => {
		const numbers = [ ...section( 'Screenshots' ).matchAll( /^(\d+)\. \S.+$/gm ) ].map( ( match ) => Number( match[ 1 ] ) );
		expect( numbers ).toEqual( [ 1, 2, 3, 4 ] );
		for ( const number of numbers ) {
			const file = path.join( ROOT, '.wordpress-org', `screenshot-${ number }.png` );
			expect( fs.existsSync( file ), `.wordpress-org/screenshot-${ number }.png exists` ).toBe( true );
			const bytes = fs.readFileSync( file );
			expect( bytes.subarray( 0, 8 ).equals( Buffer.from( [ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ] ) ), `screenshot-${ number }.png is a PNG` ).toBe( true );
			// Width and height, from the IHDR chunk.
			expect( bytes.readUInt32BE( 16 ) ).toBeGreaterThanOrEqual( 1000 );
			expect( bytes.readUInt32BE( 20 ) ).toBeGreaterThanOrEqual( 250 );
		}
	} );

	test( 'have a changelog and an upgrade notice for 1.0.0 only', () => {
		expect( headings( 'Changelog' ) ).toEqual( [ '1.0.0' ] );
		expect( section( 'Changelog' ) ).toMatch( /^\* \S/m );
		expect( headings( 'Upgrade Notice' ) ).toEqual( [ '1.0.0' ] );
		expect( section( 'Upgrade Notice' ).replace( /^= 1\.0\.0 =$/m, '' ).trim().length ).toBeGreaterThan( 0 );
	} );
} );
