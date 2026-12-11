#!/usr/bin/env node
/**
 * Prints the minimum WordPress version the plugin declares, read from the
 * `Requires at least` header of the main plugin file, so nothing else has to
 * repeat it by hand.
 *
 * Usage:
 *   node bin/wp-min-version.mjs                 → 6.5
 *   node bin/wp-min-version.mjs --core          → https://wordpress.org/wordpress-6.5.zip
 *   node bin/wp-min-version.mjs --core FILE.php → the same, read from FILE.php
 *
 * With --core it prints a wp-env core source for that version, the value of
 * WP_ENV_CORE in the CI job that runs the suite on the minimum (.github/workflows/test.yml).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice( 2 );
const core = args.includes( '--core' );
const file =
	args.find( ( arg ) => arg !== '--core' ) ??
	join( dirname( fileURLToPath( import.meta.url ) ), '..', 'sortline.php' );

const version = readFileSync( file, 'utf8' ).match(
	/^[\s*]*Requires at least:[ \t]*(\d+\.\d+(?:\.\d+)?)[ \t]*$/m
)?.[ 1 ];

if ( ! version ) {
	process.stderr.write( `No "Requires at least" header with a version in ${ file }.\n` );
	process.exit( 1 );
}

process.stdout.write(
	`${ core ? `https://wordpress.org/wordpress-${ version }.zip` : version }\n`
);
