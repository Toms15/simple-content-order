// @ts-check
const { test: setup, expect } = require( '@playwright/test' );
const { runFixtures } = require( './utils/fixtures' );

setup( 'log in as admin', async ( { page } ) => {
	await page.goto( '/wp-login.php' );
	// wp-login.php moves focus to the username field after load; wait for it
	// so the autofocus can't interfere with filling the form.
	await expect( page.locator( '#user_login' ) ).toBeFocused();
	await page.locator( '#user_login' ).fill( 'admin' );
	await page.locator( '#user_pass' ).fill( 'password' );
	await page.locator( '#wp-submit' ).click();
	await expect( page.locator( '#wpadminbar' ) ).toBeVisible();
	await page.context().storageState( { path: 'artifacts/storage-states/admin.json' } );

	// A run of the WordPress.org screenshots stopped halfway would leave the site with
	// their post types instead of the test ones (see tests/e2e/screenshots.spec.js).
	await runFixtures( [ { op: 'restore_option', name: 'sortline_fixtures_screenshots', value: null } ] );
} );
