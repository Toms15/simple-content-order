#!/usr/bin/env node
/**
 * Builds the distributable plugin and runs Plugin Check on it inside wp-env,
 * failing on any error or warning.
 *
 * Plugin Check sees exactly the files that ship: it checks
 * build/simple-content-order (produced by bin/build.sh from the git-tracked
 * files minus .distignore), reached through the plugin's wp-env mapping.
 *
 * `wp plugin check` always exits with 0, so the exit code is derived from its
 * output: the run passes only when Plugin Check reports no findings at all.
 */
import { spawnSync } from 'node:child_process';

const BUILD_IN_CONTAINER =
	'/var/www/html/wp-content/plugins/simple-content-order/build/simple-content-order';

const build = spawnSync( 'bash', [ 'bin/build.sh' ], { stdio: 'inherit' } );
if ( build.status !== 0 ) {
	process.stderr.write( '\nBuilding the plugin failed.\n' );
	process.exit( 1 );
}

const result = spawnSync(
	'npx',
	[ 'wp-env', 'run', 'cli', 'wp', 'plugin', 'check', BUILD_IN_CONTAINER ],
	{ encoding: 'utf8' }
);

const output = `${ result.stdout ?? '' }${ result.stderr ?? '' }`;
process.stdout.write( output );

const clean =
	result.status === 0 &&
	output.includes( 'Success: Checks complete. No errors found.' ) &&
	! /^FILE: /m.test( output );

if ( ! clean ) {
	process.stderr.write( '\nPlugin Check reported findings (or failed to run).\n' );
	process.exit( 1 );
}
