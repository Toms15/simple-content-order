// @ts-check
const { test, expect } = require( '@playwright/test' );

const PLUGIN_ROW = 'tr[data-plugin="simple-content-order/simple-content-order.php"]';

/**
 * Fails if the current page shows PHP errors, notices or activation problems.
 *
 * @param {import('@playwright/test').Page} page
 */
async function expectNoPhpOutput( page ) {
	const body = await page.locator( 'body' ).innerText();
	expect( body ).not.toMatch( /(Fatal error|Parse error|Warning|Notice|Deprecated):\s/ );
	expect( body ).not.toContain( 'unexpected output' );
	expect( body ).not.toContain( 'could not be activated' );
}

test.describe( 'Plugin activation', () => {
	test.afterAll( async ( { browser } ) => {
		// Leave the plugin active for the following suites.
		const page = await browser.newPage( { storageState: 'artifacts/storage-states/admin.json' } );
		await page.goto( '/wp-admin/plugins.php' );
		const activate = page.locator( `${ PLUGIN_ROW } .activate a` );
		if ( await activate.count() ) {
			await activate.click();
		}
		await page.close();
	} );

	test( 'deactivates and reactivates without errors or notices', async ( { page } ) => {
		await page.goto( '/wp-admin/plugins.php' );
		const row = page.locator( PLUGIN_ROW );
		await expect( row ).toHaveClass( /\bactive\b/ );
		await expect( row.locator( '.plugin-title strong' ) ).toHaveText( 'Simple Content Order' );

		await row.locator( '.deactivate a' ).click();
		await expect( page.locator( '#message' ) ).toContainText( 'Plugin deactivated.' );
		await expect( row ).toHaveClass( /\binactive\b/ );
		await expectNoPhpOutput( page );

		await row.locator( '.activate a' ).click();
		await expect( page.locator( '#message' ) ).toContainText( 'Plugin activated.' );
		await expect( row ).toHaveClass( /\bactive\b/ );
		await expectNoPhpOutput( page );
	} );
} );
