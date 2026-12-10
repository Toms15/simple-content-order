// @ts-check
const fs = require( 'node:fs' );
const path = require( 'node:path' );
const { test, expect } = require( '@playwright/test' );

const ROOT = path.resolve( __dirname, '../..' );

/**
 * Reads a JSON file of the repository as text.
 *
 * @param {string} name
 * @return {string}
 */
function read( name ) {
	return fs.readFileSync( path.join( ROOT, name ), 'utf8' );
}

/**
 * The indentation of the first indented line of a JSON text: what npm detects
 * and reuses when it writes the file back.
 *
 * @param {string} text
 * @return {string}
 */
function indentOf( text ) {
	const match = text.match( /^[ \t]+(?=\S)/m );
	return match ? match[ 0 ] : '';
}

/*
 * npm writes package-lock.json with the indentation of package.json. If the
 * committed lockfile is formatted any other way, every `npm install` or `npm ci`
 * rewrites all of it and leaves a working tree full of whitespace-only changes.
 */
test.describe( 'package-lock.json', () => {
	test( 'uses the same indentation as package.json', () => {
		const indent = indentOf( read( 'package.json' ) );
		expect( indent, 'package.json has no indented line' ).not.toBe( '' );
		expect( JSON.stringify( indentOf( read( 'package-lock.json' ) ) ) ).toBe( JSON.stringify( indent ) );
	} );

	test( 'is formatted exactly as npm writes it, so npm leaves it unchanged', () => {
		const pkg = read( 'package.json' );
		const lock = read( 'package-lock.json' );
		const newline = pkg.includes( '\r\n' ) ? '\r\n' : '\n';
		const asNpmWritesIt = `${ JSON.stringify( JSON.parse( lock ), null, indentOf( pkg ) ) }\n`.replace( /\n/g, newline );
		expect( lock === asNpmWritesIt, 'package-lock.json differs from npm\'s own formatting: regenerate it with `npm install`' ).toBe( true );
	} );
} );
