// @ts-check
const { runFixture, runFixtures } = require( './fixtures' );

/**
 * Reads an option straight from the database.
 *
 * @param {string} name Option name.
 * @return {Promise<any>} Stored value, or null when the option does not exist.
 */
function readOption( name ) {
	return runFixture( 'read_option', { name } );
}

/**
 * Reads several options in one request.
 *
 * @param {string[]} names Option names.
 * @return {Promise<Record<string, any>>} Stored values keyed by name, null for a missing option.
 */
async function readOptions( names ) {
	const values = await runFixtures( names.map( ( name ) => ( { op: 'read_option', name } ) ) );
	return Object.fromEntries( names.map( ( name, index ) => [ name, values[ index ] ] ) );
}

/**
 * Puts an option back to a value read with readOption().
 *
 * @param {string} name  Option name.
 * @param {any}    value Value to restore; null deletes the option.
 * @return {Promise<void>}
 */
async function restoreOption( name, value ) {
	await restoreOptions( [ [ name, value ] ] );
}

/**
 * Puts several options back in one request, in the order given.
 *
 * @param {Array<[string, any]>} entries Option names and values; a null value deletes the option.
 * @return {Promise<void>}
 */
async function restoreOptions( entries ) {
	await runFixtures( restoreOptionsOperations( entries ) );
}

/**
 * Turns options to restore into operations, to run with others in one runFixtures() request.
 *
 * @param {Array<[string, any]>} entries Option names and values; a null value deletes the option.
 * @return {Array<{ op: string } & Record<string, any>>}
 */
function restoreOptionsOperations( entries ) {
	return entries.map( ( [ name, value ] ) => ( { op: 'restore_option', name, value } ) );
}

module.exports = { readOption, readOptions, restoreOption, restoreOptions, restoreOptionsOperations };
