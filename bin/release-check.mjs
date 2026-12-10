#!/usr/bin/env node
/**
 * Checks that a release tag matches the plugin's version everywhere it is
 * written: the `Version` header and the `VERSION` constant of sortline.php,
 * the `Stable tag` of readme.txt and an entry `= <tag> =` in its Changelog.
 *
 * Usage: node bin/release-check.mjs [--root=<plugin dir>] <tag>
 *
 * The root defaults to the repository; bin/wporg-svn.sh points it at the
 * unpacked distributable zip, so the check reads the files that get deployed.
 * Exits 0 when everything agrees, 1 with one line per mismatch otherwise.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

let root = join( dirname( fileURLToPath( import.meta.url ) ), '..' );
const tags = [];
for ( const arg of process.argv.slice( 2 ) ) {
	if ( arg.startsWith( '--root=' ) ) {
		root = arg.slice( '--root='.length );
	} else {
		tags.push( arg );
	}
}

if ( tags.length !== 1 ) {
	console.error( 'Usage: node bin/release-check.mjs [--root=<plugin dir>] <tag>' );
	process.exit( 2 );
}
const [ tag ] = tags;

/**
 * Reads a file of the plugin, or null when it is missing.
 *
 * @param {string} name File name relative to the root.
 * @return {string|null} Contents.
 */
function read( name ) {
	try {
		return readFileSync( join( root, name ), 'utf8' );
	} catch {
		return null;
	}
}

/**
 * The first match of a pattern's capture group, or null.
 *
 * @param {string|null} text    Text to search.
 * @param {RegExp}      pattern Pattern with one capture group.
 * @return {string|null} Captured value.
 */
function find( text, pattern ) {
	return text?.match( pattern )?.[ 1 ].trim() ?? null;
}

const mainFile = read( 'sortline.php' );
const readme = read( 'readme.txt' );
const found = [
	[ 'the Version header of sortline.php', find( mainFile, /^[\s*]*Version:[ \t]*(\S+)[ \t]*$/m ) ],
	[ 'the VERSION constant of sortline.php', find( mainFile, /^const VERSION\s*=\s*'([^']*)';/m ) ],
	[ 'the Stable tag of readme.txt', find( readme, /^Stable tag:[ \t]*(\S+)[ \t]*$/m ) ],
];

// The Changelog section runs from its heading to the next `== … ==` heading.
const changelog = readme?.match( /^==[ \t]*Changelog[ \t]*==[ \t]*$([\s\S]*?)(?=^==[^=]|(?![\s\S]))/m )?.[ 1 ] ?? null;
const entries = changelog === null ? [] : [ ...changelog.matchAll( /^=[ \t]*(\S+)[ \t]*=[ \t]*$/gm ) ].map( ( match ) => match[ 1 ] );

const errors = [];
if ( ! /^\d+\.\d+\.\d+$/.test( tag ) ) {
	errors.push( `Tag "${ tag }" is not a version tag (expected MAJOR.MINOR.PATCH, such as 1.2.3, without a "v").` );
}
for ( const [ where, value ] of found ) {
	if ( value === null ) {
		errors.push( `Could not find ${ where }.` );
	} else if ( value !== tag ) {
		errors.push( `Tag "${ tag }" does not match ${ where }: "${ value }".` );
	}
}
if ( changelog === null ) {
	errors.push( 'Could not find the Changelog of readme.txt.' );
} else if ( ! entries.includes( tag ) ) {
	errors.push( `Tag "${ tag }" has no entry in the Changelog of readme.txt ("= ${ tag } =").` );
}

if ( errors.length > 0 ) {
	for ( const error of errors ) {
		console.error( process.env.GITHUB_ACTIONS ? `::error title=Release check::${ error }` : error );
	}
	console.error( 'Bump the version in sortline.php (header and VERSION) and the Stable tag in readme.txt, add its Changelog entry, then tag that commit.' );
	process.exit( 1 );
}

console.log( `Tag ${ tag } matches the plugin version, the readme Stable tag and a Changelog entry.` );
