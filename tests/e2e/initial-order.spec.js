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
 * Reads the menu_order of every Book, in any status.
 *
 * @return {Array<{ID: number, menu_order: number}>}
 */
function bookOrders() {
	return JSON.parse(
		wpCli( [ 'post', 'list', '--post_type=sco_book', '--post_status=any,trash,auto-draft', '--fields=ID,menu_order', '--format=json' ] )
	);
}

/**
 * Puts back the menu_order read with bookOrders(), without touching post_modified.
 *
 * @param {Array<{ID: number, menu_order: number}>} posts
 */
function restoreMenuOrders( posts ) {
	if ( ! posts.length ) {
		return;
	}
	const pairs = posts.map( ( post ) => `${ Number( post.ID ) }=>${ Number( post.menu_order ) }` ).join( ',' );
	wpCli( [
		'eval',
		`global $wpdb; foreach ( array( ${ pairs } ) as $id => $order ) { $wpdb->update( $wpdb->posts, array( 'menu_order' => $order ), array( 'ID' => $id ) ); clean_post_cache( $id ); }`,
	] );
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
	/** @type {Array<{ID: number, menu_order: number}>} */
	let existing = [];

	test.beforeEach( () => {
		sortable = readOption( OPTION );
		initialized = readOption( INITIALIZED_OPTION );
		// Enabling Books reorders the Books the site already has: remember their order.
		existing = bookOrders();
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
		restoreMenuOrders( existing );
		restoreOption( OPTION, sortable );
		restoreOption( INITIALIZED_OPTION, initialized );
	} );

	test( 'the first enabling orders posts by date, newest first; re-enabling keeps the order', async ( { page } ) => {
		// Some twenty WP-CLI calls, over a second each: past the default 30 s on a slow machine.
		test.slow();
		await saveBooks( page, true );

		// Compare positions, not exact values: the site may have other Books.
		const before = {
			newest: menuOrder( books.newest ),
			draft: menuOrder( books.draft ),
			oldest: menuOrder( books.oldest ),
		};
		expect( before.newest ).toBeLessThan( before.draft );
		expect( before.draft ).toBeLessThan( before.oldest );
		expect( menuOrder( books.trashed ) ).toBe( 50 );

		// The user swaps the newest and the oldest post, then disables and re-enables Books.
		setMenuOrder( books.oldest, before.newest );
		setMenuOrder( books.newest, before.oldest );
		const reordered = { ...before, newest: before.oldest, oldest: before.newest };

		await saveBooks( page, false );
		expect( menuOrder( books.oldest ) ).toBe( reordered.oldest );
		expect( menuOrder( books.newest ) ).toBe( reordered.newest );

		await saveBooks( page, true );
		expect( menuOrder( books.oldest ) ).toBe( reordered.oldest );
		expect( menuOrder( books.draft ) ).toBe( reordered.draft );
		expect( menuOrder( books.newest ) ).toBe( reordered.newest );
	} );
} );
