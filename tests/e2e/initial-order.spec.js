// @ts-check
const { test, expect } = require( '@playwright/test' );
const { wpCli } = require( './utils/wp-cli' );
const { readOption, restoreOption } = require( './utils/options' );

const SETTINGS_URL = '/wp-admin/tools.php?page=simple-content-order';
const OPTION = 'simple_content_order_post_types';
const INITIALIZED_OPTION = 'simple_content_order_initialized_post_types';
const BOOKS = `#simple-content-order-post-types input[name="${ OPTION }[]"][value="sco_book"]`;

/**
 * Reads the menu_order of a post.
 *
 * @param {number} id Post ID.
 * @return {number} menu_order.
 */
function menuOrder( id ) {
	return Number( wpCli( [ 'post', 'get', String( id ), '--field=menu_order' ] ) );
}

/**
 * Sets the menu_order of a post.
 *
 * @param {number} id    Post ID.
 * @param {number} order New menu_order.
 */
function setMenuOrder( id, order ) {
	wpCli( [ 'post', 'update', String( id ), `--menu_order=${ order }` ] );
}

/**
 * Saves the Impostazioni di ordinamento with Books checked or not.
 *
 * @param {import('@playwright/test').Page} page
 * @param {boolean}                         enabled
 */
async function saveBooks( page, enabled ) {
	await page.goto( SETTINGS_URL );
	await page.locator( BOOKS ).setChecked( enabled );
	await page.locator( '#submit' ).click();
	await expect( page.locator( '#setting-error-settings_updated' ) ).toContainText( 'Settings saved.' );
}

test.describe( 'Initial manual order', () => {
	/** @type {any} */
	let sortable;
	/** @type {any} */
	let initialized;
	/** @type {Record<string, number>} */
	let books = {};

	test.beforeEach( () => {
		sortable = readOption( OPTION );
		initialized = readOption( INITIALIZED_OPTION );
		// Start from a Books post type that has never been ordinabile.
		restoreOption( OPTION, null );
		restoreOption( INITIALIZED_OPTION, null );

		books = {};
		for ( const [ key, date, status ] of [
			[ 'oldest', '2020-01-01 10:00:00', 'publish' ],
			[ 'draft', '2022-01-01 10:00:00', 'draft' ],
			[ 'newest', '2024-01-01 10:00:00', 'publish' ],
			[ 'trashed', '2025-01-01 10:00:00', 'trash' ],
		] ) {
			books[ key ] = Number(
				wpCli( [
					'post',
					'create',
					'--post_type=sco_book',
					`--post_title=Initial order ${ key }`,
					`--post_status=${ status }`,
					`--post_date=${ date }`,
					'--menu_order=50',
					'--porcelain',
				] )
			);
		}
	} );

	test.afterEach( () => {
		const ids = Object.values( books ).map( String );
		if ( ids.length ) {
			wpCli( [ 'post', 'delete', ...ids, '--force' ] );
		}
		restoreOption( OPTION, sortable );
		restoreOption( INITIALIZED_OPTION, initialized );
	} );

	test( 'the first enabling orders posts by date, newest first; re-enabling keeps the order', async ( { page } ) => {
		await saveBooks( page, true );

		// Relative positions, in case the site has other Books.
		const newest = menuOrder( books.newest );
		expect( menuOrder( books.draft ) ).toBe( newest + 1 );
		expect( menuOrder( books.oldest ) ).toBe( newest + 2 );
		expect( menuOrder( books.trashed ) ).toBe( 50 );

		// The user puts the oldest post first, then disables and re-enables Books.
		setMenuOrder( books.oldest, newest );
		setMenuOrder( books.newest, newest + 2 );

		await saveBooks( page, false );
		expect( menuOrder( books.oldest ) ).toBe( newest );
		expect( menuOrder( books.newest ) ).toBe( newest + 2 );

		await saveBooks( page, true );
		expect( menuOrder( books.oldest ) ).toBe( newest );
		expect( menuOrder( books.draft ) ).toBe( newest + 1 );
		expect( menuOrder( books.newest ) ).toBe( newest + 2 );
	} );
} );
