// @ts-check
const { test, expect } = require( '@playwright/test' );
const { readOptions, restoreOptions, restoreOptionsOperations } = require( './utils/options' );
const { deletePostsOperation, postField, readMenuOrders, restoreMenuOrdersOperation, updatePost } = require( './utils/posts' );
const { runFixtures } = require( './utils/fixtures' );

const SETTINGS_URL = '/wp-admin/tools.php?page=sortline';
const OPTION = 'sortline_post_types';
const INITIALIZED_OPTION = 'sortline_initialized_post_types';
const BOOKS = `#sortline-post-types input[name="${ OPTION }[]"][value="sco_book"]`;

/**
 * Reads the menu_order of a post.
 *
 * @param {number} id Post ID.
 * @return {Promise<number>} menu_order.
 */
async function menuOrder( id ) {
	return Number( await postField( id, 'menu_order' ) );
}

/**
 * Sets the menu_order of a post, as the Order field of the editor does.
 *
 * @param {number} id    Post ID.
 * @param {number} order New menu_order.
 * @return {Promise<void>}
 */
function setMenuOrder( id, order ) {
	return updatePost( id, { menu_order: order } );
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
	/** @type {Record<string, number>} */
	let existing = {};

	test.beforeEach( async () => {
		( { [ OPTION ]: sortable, [ INITIALIZED_OPTION ]: initialized } = await readOptions( [ OPTION, INITIALIZED_OPTION ] ) );
		// Enabling Books reorders the Books the site already has: remember their order.
		existing = await readMenuOrders( 'sco_book' );
		// Start from a Books post type that has never been ordinabile.
		await restoreOptions( [
			[ OPTION, null ],
			[ INITIALIZED_OPTION, null ],
		] );

		const created = [
			[ 'oldest', '2020-01-01 10:00:00', 'publish' ],
			[ 'draft', '2022-01-01 10:00:00', 'draft' ],
			[ 'newest', '2024-01-01 10:00:00', 'publish' ],
			[ 'trashed', '2025-01-01 10:00:00', 'trash' ],
		];
		const ids = await runFixtures(
			created.map( ( [ key, date, status ] ) => ( {
				op: 'create_post',
				post_type: 'sco_book',
				fields: { post_title: `Initial order ${ key }`, post_status: status, post_date: date, menu_order: 50 },
			} ) )
		);
		books = Object.fromEntries( created.map( ( [ key ], index ) => [ key, ids[ index ] ] ) );
	} );

	test.afterEach( async () => {
		await runFixtures( [
			deletePostsOperation( Object.values( books ) ),
			restoreMenuOrdersOperation( existing ),
			...restoreOptionsOperations( [
				[ OPTION, sortable ],
				[ INITIALIZED_OPTION, initialized ],
			] ),
		] );
	} );

	test( 'the first enabling orders posts by date, newest first; re-enabling keeps the order', async ( { page } ) => {
		await saveBooks( page, true );

		// Compare positions, not exact values: the site may have other Books.
		const before = {
			newest: await menuOrder( books.newest ),
			draft: await menuOrder( books.draft ),
			oldest: await menuOrder( books.oldest ),
		};
		expect( before.newest ).toBeLessThan( before.draft );
		expect( before.draft ).toBeLessThan( before.oldest );
		expect( await menuOrder( books.trashed ) ).toBe( 50 );

		// The user swaps the newest and the oldest post, then disables and re-enables Books.
		await setMenuOrder( books.oldest, before.newest );
		await setMenuOrder( books.newest, before.oldest );
		const reordered = { ...before, newest: before.oldest, oldest: before.newest };

		await saveBooks( page, false );
		expect( await menuOrder( books.oldest ) ).toBe( reordered.oldest );
		expect( await menuOrder( books.newest ) ).toBe( reordered.newest );

		await saveBooks( page, true );
		expect( await menuOrder( books.oldest ) ).toBe( reordered.oldest );
		expect( await menuOrder( books.draft ) ).toBe( reordered.draft );
		expect( await menuOrder( books.newest ) ).toBe( reordered.newest );
	} );
} );
