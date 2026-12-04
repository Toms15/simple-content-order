// @ts-check
const { test, expect } = require( '@playwright/test' );
const { readOption, restoreOption } = require( './utils/options' );
const { createPost, deletePosts, readMenuOrders, restoreMenuOrders } = require( './utils/posts' );

const OPTION = 'simple_content_order_post_types';
const INITIALIZED_OPTION = 'simple_content_order_initialized_post_types';
const SORTABLE = [ 'post', 'sco_book', 'sco_issue', 'sco_note' ];

const ROWS = '#simple-content-order-list > li.simple-content-order-item';

/**
 * Reads the IDs of the Pagina Ordina rows of a post type, first to last.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string}                          postType Post type slug.
 * @return {Promise<number[]>}
 */
async function listedIds( page, postType ) {
	const parent = 'post' === postType ? 'edit.php' : `edit.php?post_type=${ postType }&`;
	const separator = 'post' === postType ? '?' : '';
	await page.goto( `/wp-admin/${ parent }${ separator }page=simple-content-order-reorder-${ postType }` );
	return page.locator( ROWS ).evaluateAll( ( items ) => items.map( ( item ) => Number( item.getAttribute( 'data-id' ) ) ) );
}

test.describe( 'New posts go to the top of the ordine manuale', () => {
	/** @type {any} */
	let sortable;
	/** @type {any} */
	let initialized;
	/** @type {Record<string, number>} */
	let books;
	/** @type {Record<string, number>} */
	let posts;
	/** @type {number[]} */
	let created = [];

	test.beforeAll( () => {
		sortable = readOption( OPTION );
		initialized = readOption( INITIALIZED_OPTION );
	} );

	test.beforeEach( () => {
		restoreOption( INITIALIZED_OPTION, SORTABLE );
		restoreOption( OPTION, SORTABLE );
		books = readMenuOrders( 'sco_book' );
		posts = readMenuOrders( 'post' );
		created = [];
	} );

	test.afterEach( () => {
		deletePosts( created );
		restoreMenuOrders( books );
		restoreMenuOrders( posts );
		restoreOption( OPTION, sortable );
		restoreOption( INITIALIZED_OPTION, initialized );
	} );

	test( 'a Book published in the classic editor comes first; the others keep their order', async ( { page } ) => {
		created.push(
			createPost( 'sco_book', { post_title: 'New first Alpha', post_status: 'publish', menu_order: -1000 } ),
			createPost( 'sco_book', { post_title: 'New first Bravo', post_status: 'draft', menu_order: -900 } )
		);
		const before = await listedIds( page, 'sco_book' );
		const ordersBefore = readMenuOrders( 'sco_book' );

		await page.goto( '/wp-admin/post-new.php?post_type=sco_book' );
		await page.locator( '#title' ).fill( 'New first from the editor' );
		await page.locator( '#publish' ).click();
		await expect( page.locator( '#message' ) ).toContainText( 'Post published.' );
		const id = Number( new URL( page.url() ).searchParams.get( 'post' ) );
		created.push( id );

		// Editing it again leaves it where it is.
		await page.locator( '#title' ).fill( 'New first from the editor, edited' );
		await page.locator( '#publish' ).click();
		await expect( page.locator( '#message' ) ).toContainText( 'Post updated.' );

		expect( await listedIds( page, 'sco_book' ) ).toEqual( [ id, ...before ] );
		const { [ id ]: placed, ...ordersAfter } = readMenuOrders( 'sco_book' );
		expect( placed ).toBe( -1001 );
		expect( ordersAfter ).toEqual( ordersBefore );
	} );

	test( 'a post saved as draft in the block editor comes first', async ( { page } ) => {
		created.push( createPost( 'post', { post_title: 'New first Charlie', post_status: 'publish', menu_order: -1000 } ) );
		const before = await listedIds( page, 'post' );

		await page.goto( '/wp-admin/post-new.php' );
		await page.waitForFunction( () => window.wp?.data?.select( 'core/editor' )?.getCurrentPostId() );
		// The editor opens an auto-draft and saves it through the REST API.
		const id = await page.evaluate( async () => {
			const { dispatch, select } = window.wp.data;
			dispatch( 'core/preferences' ).set( 'core/edit-post', 'welcomeGuide', false );
			dispatch( 'core/editor' ).editPost( { title: 'New first from the block editor' } );
			await dispatch( 'core/editor' ).savePost();
			return select( 'core/editor' ).getCurrentPostId();
		} );
		created.push( id );

		expect( await listedIds( page, 'post' ) ).toEqual( [ id, ...before ] );
	} );
} );
