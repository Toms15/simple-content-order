// @ts-check
const { execFileSync } = require( 'node:child_process' );

/**
 * Runs a WP-CLI command in the wp-env `cli` container and returns its output.
 *
 * @param {string[]} args WP-CLI arguments, without the leading `wp`.
 * @return {string} Trimmed standard output.
 */
function wpCli( args ) {
	return execFileSync( 'npx', [ 'wp-env', 'run', 'cli', 'wp', ...args ], {
		encoding: 'utf8',
		stdio: [ 'ignore', 'pipe', 'pipe' ],
	} ).trim();
}

module.exports = { wpCli };
