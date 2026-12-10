// @ts-check
const { test, expect } = require( '@playwright/test' );
const { runFixture } = require( './utils/fixtures' );
const { readOption, readOptions, restoreOption, restoreOptions } = require( './utils/options' );
const { createPosts, deletePosts, readMenuOrders, updatePost } = require( './utils/posts' );
const { ZIP_INSTALL_DIR, ZIP_INSTALL_OPTION, ZIP_INSTALL_ROW, build, installZipThroughAdmin, removeZipInstall } = require( './utils/zip-install' );

const OPTION = 'sortline_post_types';
const INITIALIZED_OPTION = 'sortline_initialized_post_types';

/**
 * Lists the names of the options starting with the plugin prefix.
 *
 * @return {Promise<string[]>}
 */
function prefixedOptions() {
	return runFixture( 'list_options', { prefix: 'sortline_' } );
}

// The working copy is mapped into wp-env, so deleting it would delete the repository: the
// tests delete a copy installed from the distributable zip, which shares the site's options.
test.describe( 'Uninstall', () => {
	/** @type {Record<string, any>} */
	let savedOptions = {};
	/** @type {number[]} */
	let books = [];

	test.beforeEach( async () => {
		await removeZipInstall();
		savedOptions = await readOptions( [ INITIALIZED_OPTION, OPTION ] );
		books = [];
	} );

	test.afterEach( async () => {
		await deletePosts( books );
		// The record of initialized post types first, so restoring the post types seeds no order.
		await restoreOptions( Object.entries( savedOptions ) );
		await removeZipInstall();
	} );

	test( 'deactivating keeps everything; deleting removes only the plugin options and keeps menu_order', async ( {
		page,
	} ) => {
		// Building and uploading the zip take longer than the default.
		test.setTimeout( 120_000 );
		build( [ '--zip' ] );
		await installZipThroughAdmin( page );

		// Use the plugin: Books become ordinabili and get an ordine manuale.
		books = await createPosts( 'sco_book', [
			{ post_title: 'Uninstall A', post_status: 'publish' },
			{ post_title: 'Uninstall B', post_status: 'publish' },
		] );
		await restoreOption( OPTION, [ 'sco_book' ] );
		await updatePost( books[ 0 ], { menu_order: 7 } );
		const orders = await readMenuOrders( 'sco_book' );
		expect( orders[ books[ 0 ] ] ).toBe( 7 );
		const options = await readOptions( [ OPTION, INITIALIZED_OPTION ] );
		expect( options[ OPTION ] ).toEqual( [ 'sco_book' ] );
		expect( options[ INITIALIZED_OPTION ] ).toContain( 'sco_book' );
		const blogname = await readOption( 'blogname' );

		// Deactivation removes nothing.
		await page.goto( '/wp-admin/plugins.php' );
		const row = page.locator( ZIP_INSTALL_ROW );
		await row.locator( '.deactivate a' ).click();
		await expect( page.locator( '#message' ) ).toContainText( 'Plugin deactivated.' );
		await expect( row ).toHaveClass( /\binactive\b/ );
		expect( await readOption( OPTION ) ).toEqual( options[ OPTION ] );
		expect( await readOption( INITIALIZED_OPTION ) ).toEqual( options[ INITIALIZED_OPTION ] );
		expect( await readMenuOrders( 'sco_book' ) ).toEqual( orders );

		// Deleting the plugin removes its options and nothing else.
		// One request must find the plugin and delete it: a repeat for a copy already gone
		// also answers success, but without the plugin's name.
		/** @type {string[]} */
		const deleteRequests = [];
		page.on( 'request', ( request ) => {
			if ( request.url().includes( 'admin-ajax.php' ) && request.postData()?.includes( 'action=delete-plugin' ) ) {
				deleteRequests.push( request.postData() ?? '' );
			}
		} );
		const deleted = page.waitForResponse(
			( response ) => response.url().includes( 'admin-ajax.php' ) && !! response.request().postData()?.includes( 'action=delete-plugin' )
		);
		page.once( 'dialog', ( dialog ) => dialog.accept() );
		await row.locator( '.delete a' ).click();
		const body = await ( await deleted ).json();
		expect( body.success ).toBe( true );
		expect( body.data.pluginName ).toBe( 'Sortline' );
		await expect( page.locator( '.plugin-deleted-tr' ) ).toHaveText( 'Sortline was successfully deleted.' );
		expect( deleteRequests ).toHaveLength( 1 );
		// A fresh request, which reads the plugins from the disk with no cache.
		expect( await runFixture( 'list_plugins' ) ).not.toContain( ZIP_INSTALL_DIR );

		expect( await readOption( OPTION ) ).toBeNull();
		expect( await readOption( INITIALIZED_OPTION ) ).toBeNull();
		// The fixtures' options share the prefix but belong to another plugin: they stay.
		const remaining = await prefixedOptions();
		expect( remaining.filter( ( name ) => ! name.startsWith( 'sortline_fixtures_' ) ) ).toEqual( [] );
		expect( remaining ).toContain( ZIP_INSTALL_OPTION );
		expect( await readOption( 'blogname' ) ).toBe( blogname );
		expect( await readMenuOrders( 'sco_book' ) ).toEqual( orders );
	} );
} );
