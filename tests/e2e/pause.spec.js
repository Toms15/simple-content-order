// @ts-check
const { test, expect } = require( '@playwright/test' );
const { readOption, restoreOption } = require( './utils/options' );
const { createPost, deletePosts, readMenuOrders, restoreMenuOrders } = require( './utils/posts' );

const OPTION = 'sortline_post_types';
const INITIALIZED_OPTION = 'sortline_initialized_post_types';
const PAUSES_OPTION = 'sortline_paused_post_types';
const PLUGIN_ROW = 'tr[data-plugin="sortline/sortline.php"]';
const ROWS = '#sortline-list > li.sortline-item';

/**
 * Reads the IDs of the Books Pagina Ordina rows, first to last.
 *
 * @param {import('@playwright/test').Page} page
 * @return {Promise<number[]>}
 */
async function listedBooks( page ) {
	await page.goto( '/wp-admin/edit.php?post_type=sco_book&page=sortline-reorder-sco_book' );
	return page.locator( ROWS ).evaluateAll( ( items ) => items.map( ( item ) => Number( item.getAttribute( 'data-id' ) ) ) );
}

/**
 * Clicks the plugin's Deactivate or Activate link on the Plugins screen.
 *
 * @param {import('@playwright/test').Page} page
 * @param {'deactivate'|'activate'}         action
 */
async function togglePlugin( page, action ) {
	await page.goto( '/wp-admin/plugins.php' );
	await page.locator( `${ PLUGIN_ROW } .${ action } a` ).click();
	await expect( page.locator( '#message' ) ).toContainText( action === 'activate' ? 'Plugin activated.' : 'Plugin deactivated.' );
}

/**
 * Ticks or unticks Books on the Impostazioni di ordinamento and saves.
 *
 * @param {import('@playwright/test').Page} page
 * @param {boolean}                         checked
 */
async function setBooksSortable( page, checked ) {
	await page.goto( '/wp-admin/tools.php?page=sortline' );
	await page.locator( '#sortline-post-types input[value="sco_book"]' ).setChecked( checked );
	await page.getByRole( 'button', { name: 'Save Changes' } ).click();
	await expect( page.locator( '#setting-error-settings_updated' ) ).toBeVisible();
}

test.describe( "Pausa dell'ordinamento", () => {
	/** @type {Record<string, any>} */
	const options = {};
	/** @type {Record<string, number>} */
	let books;
	/** @type {number[]} */
	let created = [];

	test.beforeAll( async () => {
		for ( const name of [ OPTION, INITIALIZED_OPTION, PAUSES_OPTION ] ) {
			options[ name ] = await readOption( name );
		}
	} );

	test.beforeEach( async () => {
		await restoreOption( INITIALIZED_OPTION, [ 'sco_book' ] );
		await restoreOption( OPTION, [ 'sco_book' ] );
		await restoreOption( PAUSES_OPTION, null );
		books = await readMenuOrders( 'sco_book' );
		created = [];
	} );

	test.afterEach( async ( { page } ) => {
		await page.goto( '/wp-admin/plugins.php' );
		const activate = page.locator( `${ PLUGIN_ROW } .activate a` );
		if ( await activate.count() ) {
			await activate.click();
		}
		await deletePosts( created );
		await restoreMenuOrders( books );
	} );

	test.afterAll( async () => {
		for ( const [ name, value ] of Object.entries( options ) ) {
			await restoreOption( name, value );
		}
	} );

	test( 'posts created while the plugin is inactive go first when it is activated again', async ( { page } ) => {
		const before = await createPost( 'sco_book', { post_title: 'Before the pause', post_status: 'publish' } );
		created.push( before );
		const order = await listedBooks( page );
		expect( order[ 0 ] ).toBe( before );

		await togglePlugin( page, 'deactivate' );
		const older = await createPost( 'sco_book', { post_title: 'Created while inactive, older', post_status: 'publish', post_date: '2001-01-01 10:00:00' } );
		const newer = await createPost( 'sco_book', { post_title: 'Created while inactive, newer', post_status: 'publish' } );
		created.push( older, newer );
		await togglePlugin( page, 'activate' );

		expect( await listedBooks( page ) ).toEqual( [ newer, older, ...order ] );
		expect( await readOption( PAUSES_OPTION ) ).toEqual( [] );
	} );

	test( 'posts created while the post type is out of the settings go first when it is ticked again', async ( { page } ) => {
		const order = await listedBooks( page );

		await setBooksSortable( page, false );
		const during = await createPost( 'sco_book', { post_title: 'Created while out of the settings', post_status: 'publish', post_date: '2001-01-01 10:00:00' } );
		created.push( during );
		await setBooksSortable( page, true );

		expect( await listedBooks( page ) ).toEqual( [ during, ...order ] );
	} );
} );
