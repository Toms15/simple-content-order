#!/usr/bin/env node
/**
 * Runs Plugin Check inside wp-env and fails on any error or warning.
 *
 * `wp plugin check` always exits with 0, so the exit code is derived from its
 * output: the run passes only when Plugin Check reports no findings at all.
 */
import { spawnSync } from 'node:child_process';

const result = spawnSync(
	'npx',
	[
		'wp-env',
		'run',
		'cli',
		'wp',
		'plugin',
		'check',
		'simple-content-order',
		'--use-pcpignore',
	],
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
