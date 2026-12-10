// @ts-check
const { runFixture } = require( './fixtures' );

/**
 * Creates a user with the given role; one left with that login by an interrupted run is replaced.
 *
 * @param {string} login    User login; the email is `<login>@example.org`.
 * @param {string} role     Role slug.
 * @param {string} password Password.
 * @return {Promise<void>}
 */
async function createUser( login, role, password ) {
	await runFixture( 'create_user', { login, role, password } );
}

/**
 * Deletes a user, if there is one with that login.
 *
 * @param {string} login User login.
 * @return {Promise<void>}
 */
async function deleteUser( login ) {
	await runFixture( 'delete_user', { login } );
}

module.exports = { createUser, deleteUser };
