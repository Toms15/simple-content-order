// @ts-check
const path = require( 'node:path' );
const { request } = require( '@playwright/test' );

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8888';
// Written by global.setup.js before any test runs.
const ADMIN_STATE = path.resolve( __dirname, '../../../artifacts/storage-states/admin.json' );

/** @type {Promise<{ context: import('@playwright/test').APIRequestContext, nonce: string }>|null} */
let session = null;

/**
 * Opens, once per worker, a request context logged in as the admin, with its REST nonce.
 *
 * @return {Promise<{ context: import('@playwright/test').APIRequestContext, nonce: string }>}
 */
function adminSession() {
	if ( ! session ) {
		session = ( async () => {
			const context = await request.newContext( { baseURL: BASE_URL, storageState: ADMIN_STATE } );
			const response = await context.get( '/wp-admin/admin-ajax.php?action=rest-nonce' );
			const nonce = ( await response.text() ).trim();
			if ( ! response.ok() || ! /^[0-9a-f]+$/.test( nonce ) ) {
				await context.dispose();
				throw new Error( `Could not get a REST nonce for the admin: ${ response.status() } ${ nonce }` );
			}
			return { context, nonce };
		} )();
		session.catch( () => {
			session = null;
		} );
	}
	return session;
}

/**
 * Runs operations of the fixtures endpoint (see tests/e2e/mu-plugins/sortline-fixtures.php)
 * in one request, in order.
 *
 * @param {Array<{ op: string } & Record<string, any>>} operations
 * @return {Promise<any[]>} Results, one per operation.
 */
async function runFixtures( operations ) {
	if ( ! operations.length ) {
		return [];
	}
	const { context, nonce } = await adminSession();
	const response = await context.post( '/?rest_route=/sortline-fixtures/v1/run', {
		headers: { 'X-WP-Nonce': nonce },
		data: { operations },
		timeout: 300_000,
	} );
	const body = await response.text();
	if ( ! response.ok() ) {
		throw new Error( `Fixtures request failed (${ response.status() }): ${ body }` );
	}
	return JSON.parse( body ).results;
}

/**
 * Runs one operation of the fixtures endpoint.
 *
 * @param {string}              op   Operation name.
 * @param {Record<string, any>} args Its arguments.
 * @return {Promise<any>} Its result.
 */
async function runFixture( op, args = {} ) {
	return ( await runFixtures( [ { op, ...args } ] ) )[ 0 ];
}

module.exports = { runFixture, runFixtures };
