// @ts-check
const { test, expect } = require( '@playwright/test' );
const { wpCli } = require( './utils/wp-cli' );
const { readOption, restoreOption } = require( './utils/options' );
const { createPost, deletePosts, readMenuOrders } = require( './utils/posts' );
const { ZIP_INSTALL_DIR, ZIP_INSTALL_OPTION, ZIP_INSTALL_ROW, build, installZipThroughAdmin, removeZipInstall } = require( './utils/zip-install' );

const OPTION = 'simple_content_order_post_types';
const INITIALIZED_OPTION = 'simple_content_order_initialized_post_types';

/**
 * Lists the names of the options starting with the plugin prefix.
 *
 * @return {string[]}
 */
function prefixedOptions() {
	return JSON.parse( wpCli( [ 'option', 'list', '--search=simple_content_order_*', '--field=option_name', '--format=json' ] ) ).sort();
}

// The working copy is mapped into wp-env, so deleting it would delete the repository: the
// tests delete a copy installed from the distributable zip, which shares the site's options.
test.describe( 'Uninstall', () => {
	/** @type {Record<string, any>} */
	let savedOptions = {};
	/** @type {number[]} */
	let books = [];

	test.beforeEach( () => {
		removeZipInstall();
		savedOptions = { [ INITIALIZED_OPTION ]: readOption( INITIALIZED_OPTION ), [ OPTION ]: readOption( OPTION ) };
		books = [];
	} );

	test.afterEach( () => {
		deletePosts( books );
		// The record of initialized post types first, so restoring the post types seeds no order.
		for ( const [ name, value ] of Object.entries( savedOptions ) ) {
			restoreOption( name, value );
		}
		removeZipInstall();
	} );

	test( 'deactivating keeps everything; deleting removes only the plugin options and keeps menu_order', async ( {
		page,
	} ) => {
		// Building, uploading and the many WP-CLI round trips take longer than the default.
		test.setTimeout( 120_000 );
		build( [ '--zip' ] );
		await installZipThroughAdmin( page );

		// Use the plugin: Books become ordinabili and get an ordine manuale.
		books = [ createPost( 'sco_book', { post_title: 'Uninstall A', post_status: 'publish' } ) ];
		books.push( createPost( 'sco_book', { post_title: 'Uninstall B', post_status: 'publish' } ) );
		wpCli( [ 'option', 'update', OPTION, '["sco_book"]', '--format=json' ] );
		wpCli( [ 'post', 'update', String( books[ 0 ] ), '--menu_order=7' ] );
		const orders = readMenuOrders( 'sco_book' );
		expect( orders[ books[ 0 ] ] ).toBe( 7 );
		const options = { [ OPTION ]: readOption( OPTION ), [ INITIALIZED_OPTION ]: readOption( INITIALIZED_OPTION ) };
		expect( options[ OPTION ] ).toEqual( [ 'sco_book' ] );
		expect( options[ INITIALIZED_OPTION ] ).toContain( 'sco_book' );
		const blogname = wpCli( [ 'option', 'get', 'blogname' ] );

		// Deactivation removes nothing.
		await page.goto( '/wp-admin/plugins.php' );
		const row = page.locator( ZIP_INSTALL_ROW );
		await row.locator( '.deactivate a' ).click();
		await expect( page.locator( '#message' ) ).toContainText( 'Plugin deactivated.' );
		await expect( row ).toHaveClass( /\binactive\b/ );
		expect( readOption( OPTION ) ).toEqual( options[ OPTION ] );
		expect( readOption( INITIALIZED_OPTION ) ).toEqual( options[ INITIALIZED_OPTION ] );
		expect( readMenuOrders( 'sco_book' ) ).toEqual( orders );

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
		expect( body.data.pluginName ).toBe( 'Simple Content Order' );
		await expect( page.locator( '.plugin-deleted-tr' ) ).toHaveText( 'Simple Content Order was successfully deleted.' );
		expect( deleteRequests ).toHaveLength( 1 );
		wpCli( [ 'cache', 'flush' ] );
		expect( JSON.parse( wpCli( [ 'plugin', 'list', '--field=name', '--format=json' ] ) ) ).not.toContain( ZIP_INSTALL_DIR );

		expect( readOption( OPTION ) ).toBeNull();
		expect( readOption( INITIALIZED_OPTION ) ).toBeNull();
		// The fixtures' options share the prefix but belong to another plugin: they stay.
		const remaining = prefixedOptions();
		expect( remaining.filter( ( name ) => ! name.startsWith( 'simple_content_order_fixtures_' ) ) ).toEqual( [] );
		expect( remaining ).toContain( ZIP_INSTALL_OPTION );
		expect( wpCli( [ 'option', 'get', 'blogname' ] ) ).toBe( blogname );
		expect( readMenuOrders( 'sco_book' ) ).toEqual( orders );
	} );
} );
