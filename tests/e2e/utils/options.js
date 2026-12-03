// @ts-check
const { wpCli } = require( './wp-cli' );

/**
 * Reads an option straight from the database.
 *
 * @param {string} name Option name.
 * @return {any} Stored value, or null when the option does not exist.
 */
function readOption( name ) {
	// `option get` would return the registered default for a missing option.
	const rows = JSON.parse( wpCli( [ 'option', 'list', `--search=${ name }`, '--format=json' ] ) );
	if ( ! rows.length ) {
		return null;
	}
	return JSON.parse( wpCli( [ 'option', 'get', name, '--format=json' ] ) );
}

/**
 * Puts an option back to a value read with readOption().
 *
 * @param {string} name  Option name.
 * @param {any}    value Value to restore; null deletes the option.
 */
function restoreOption( name, value ) {
	if ( value === null ) {
		wpCli( [ 'option', 'delete', name ] );
	} else {
		wpCli( [ 'option', 'update', name, JSON.stringify( value ), '--format=json' ] );
	}
}

module.exports = { readOption, restoreOption };
