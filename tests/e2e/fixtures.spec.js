// @ts-check
const { test, expect } = require( '@playwright/test' );
const { runFixture } = require( './utils/fixtures' );
const { createUser, deleteUser } = require( './utils/users' );

// The REST route the tests prepare their data with, loaded from tests/e2e/mu-plugins only in wp-env
// (build.spec.js checks that the distributable zip holds no tests folder).
const ROUTE = '/?rest_route=/sortline-fixtures/v1/run';
const OPERATIONS = { operations: [ { op: 'read_option', name: 'blogname' } ] };

test.describe( 'Fixtures endpoint of the tests', () => {
	test( 'answers an administrator who sends the REST nonce', async () => {
		expect( typeof ( await runFixture( 'read_option', { name: 'blogname' } ) ) ).toBe( 'string' );
	} );

	test( 'refuses a visitor, and the admin\'s cookies without the REST nonce', async ( { page, playwright } ) => {
		const anonymous = await playwright.request.newContext( { baseURL: test.info().project.use.baseURL } );
		try {
			expect( ( await anonymous.post( ROUTE, { data: OPERATIONS } ) ).status() ).toBe( 401 );
		} finally {
			await anonymous.dispose();
		}

		// page.request carries the admin's cookies; without a nonce WordPress treats the request as logged out.
		expect( ( await page.request.post( ROUTE, { data: OPERATIONS } ) ).status() ).toBe( 401 );
	} );

	test.describe( 'for an editor', () => {
		const USER = 'sco_e2e_fixtures_editor';
		const PASSWORD = 'sco-e2e-fixtures-editor-password';

		test.beforeAll( async () => {
			await createUser( USER, 'editor', PASSWORD );
		} );

		test.afterAll( async () => {
			await deleteUser( USER );
		} );

		test.use( { storageState: { cookies: [], origins: [] } } );

		test( 'refuses an authenticated editor', async ( { page } ) => {
			await page.goto( '/wp-login.php' );
			await expect( page.locator( '#user_login' ) ).toBeFocused();
			await page.locator( '#user_login' ).fill( USER );
			await page.locator( '#user_pass' ).fill( PASSWORD );
			await page.locator( '#wp-submit' ).click();
			await expect( page.locator( '#wpadminbar' ) ).toBeVisible();

			const nonce = ( await ( await page.request.get( '/wp-admin/admin-ajax.php?action=rest-nonce' ) ).text() ).trim();
			const response = await page.request.post( ROUTE, { headers: { 'X-WP-Nonce': nonce }, data: OPERATIONS } );
			expect( response.status() ).toBe( 403 );
			expect( ( await response.json() ).code ).toBe( 'rest_forbidden' );
		} );
	} );
} );
