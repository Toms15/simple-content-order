// @ts-check
const { test: setup, expect } = require( '@playwright/test' );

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
} );
