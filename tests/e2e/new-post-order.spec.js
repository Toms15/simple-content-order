// @ts-check
const { test, expect } = require( '@playwright/test' );
const { runFixtures } = require( './utils/fixtures' );
const { readOptions, restoreOption, restoreOptionsOperations } = require( './utils/options' );
const { createPost, deletePostsOperation, postField, readMenuOrders, readMenuOrdersOperation, restoreMenuOrdersOperation } = require( './utils/posts' );

const OPTION = 'sortline_post_types';
const INITIALIZED_OPTION = 'sortline_initialized_post_types';
const SORTABLE = [ 'post', 'sco_book', 'sco_issue', 'sco_note' ];
const ISSUES_IN_BLOCK_EDITOR_OPTION = 'sortline_fixtures_issues_in_block_editor';

const ROWS = '#sortline-list > li.sortline-item';

/**
 * Reads the stored status of a post.
 *
 * @param {number} id Post ID.
 * @return {Promise<string>} Post status.
 */
function postStatus( id ) {
	return postField( id, 'post_status' );
}

/**
 * Reads the IDs of the Pagina Ordina rows of a post type, first to last.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string}                          postType Post type slug.
 * @return {Promise<number[]>}
 */
async function listedIds( page, postType ) {
	const urls = {
		post: 'edit.php?page=sortline-reorder-post',
		sco_book: 'edit.php?post_type=sco_book&page=sortline-reorder-sco_book',
		sco_issue: 'admin.php?page=sortline-reorder-sco_issue',
	};
	await page.goto( `/wp-admin/${ urls[ /** @type {keyof typeof urls} */ ( postType ) ] }` );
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

	test.beforeAll( async () => {
		( { [ OPTION ]: sortable, [ INITIALIZED_OPTION ]: initialized } = await readOptions( [ OPTION, INITIALIZED_OPTION ] ) );
	} );

	test.beforeEach( async () => {
		[ , , books, posts ] = await runFixtures( [
			...restoreOptionsOperations( [
				[ INITIALIZED_OPTION, SORTABLE ],
				[ OPTION, SORTABLE ],
			] ),
			readMenuOrdersOperation( 'sco_book' ),
			readMenuOrdersOperation( 'post' ),
		] );
		created = [];
	} );

	test.afterEach( async () => {
		await runFixtures( [
			deletePostsOperation( created ),
			restoreMenuOrdersOperation( books ),
			restoreMenuOrdersOperation( posts ),
			...restoreOptionsOperations( [
				[ OPTION, sortable ],
				[ INITIALIZED_OPTION, initialized ],
				[ ISSUES_IN_BLOCK_EDITOR_OPTION, null ],
			] ),
		] );
	} );

	test( 'a Book published in the classic editor comes first; the others keep their order', async ( { page } ) => {
		created.push(
			await createPost( 'sco_book', { post_title: 'New first Alpha', post_status: 'publish', menu_order: -1000 } ),
			await createPost( 'sco_book', { post_title: 'New first Bravo', post_status: 'draft', menu_order: -900 } )
		);
		const before = await listedIds( page, 'sco_book' );
		const ordersBefore = await readMenuOrders( 'sco_book' );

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
		const { [ id ]: placed, ...ordersAfter } = await readMenuOrders( 'sco_book' );
		expect( placed ).toBe( -1001 );
		expect( ordersAfter ).toEqual( ordersBefore );
	} );

	test( 'a Book autosaved, then published, in the classic editor with an Order field comes first', async ( { page } ) => {
		// Below 0, so a post published with the 0 of the Order field would not come first.
		created.push( await createPost( 'sco_book', { post_title: 'New first Delta', post_status: 'publish', menu_order: -1000 } ) );
		const before = await listedIds( page, 'sco_book' );

		await page.goto( '/wp-admin/post-new.php?post_type=sco_book' );
		await expect( page.locator( 'input[name="menu_order"]' ) ).toHaveValue( '0' );
		const id = Number( await page.locator( '#post_ID' ).inputValue() );
		created.push( id );

		// Leaving the title autosaves the auto-draft, which turns it into a draft.
		await page.locator( '#title' ).fill( 'New first autosaved' );
		await page.locator( '#title' ).blur();
		await expect.poll( () => postStatus( id ), { timeout: 15_000 } ).toBe( 'draft' );
		expect( ( await readMenuOrders( 'sco_book' ) )[ id ] ).toBe( -1001 );

		// The form still holds the Order field drawn on the auto-draft.
		await expect( page.locator( 'input[name="menu_order"]' ) ).toHaveValue( '0' );
		await page.locator( '#publish' ).click();
		await expect( page.locator( '#message' ) ).toContainText( 'Post published.' );

		expect( await listedIds( page, 'sco_book' ) ).toEqual( [ id, ...before ] );
		expect( ( await readMenuOrders( 'sco_book' ) )[ id ] ).toBe( -1001 );
	} );

	test( 'an Issue autosaved, then published, in the block editor with an Order field comes first', async ( { page } ) => {
		// Posts have no Order field in the block editor: the REST API never gives them menu_order.
		await restoreOption( ISSUES_IN_BLOCK_EDITOR_OPTION, '1' );
		created.push( await createPost( 'sco_issue', { post_title: 'New first Echo', post_status: 'publish', menu_order: -1000 } ) );
		const before = await listedIds( page, 'sco_issue' );

		await page.goto( '/wp-admin/post-new.php?post_type=sco_issue' );
		await page.waitForFunction( () => window.wp?.data?.select( 'core/editor' )?.getCurrentPostId() );
		const { id, shownOrder } = await page.evaluate( async () => {
			const { dispatch, select } = window.wp.data;
			dispatch( 'core/preferences' ).set( 'core/edit-post', 'welcomeGuide', false );
			dispatch( 'core/editor' ).editPost( { title: 'New first autosaved in blocks' } );
			return {
				id: select( 'core/editor' ).getCurrentPostId(),
				shownOrder: select( 'core/editor' ).getEditedPostAttribute( 'menu_order' ),
			};
		} );
		created.push( id );
		// The Order field the editor shows, read from the auto-draft.
		expect( shownOrder ).toBe( 0 );

		await page.evaluate( () => window.wp.data.dispatch( 'core/editor' ).autosave() );
		expect( await postStatus( id ) ).toBe( 'draft' );

		await page.evaluate( async () => {
			const { dispatch } = window.wp.data;
			dispatch( 'core/editor' ).editPost( { status: 'publish' } );
			await dispatch( 'core/editor' ).savePost();
		} );
		expect( await postStatus( id ) ).toBe( 'publish' );

		expect( await listedIds( page, 'sco_issue' ) ).toEqual( [ id, ...before ] );
		expect( ( await readMenuOrders( 'sco_issue' ) )[ id ] ).toBe( -1001 );
	} );

	test( 'a post saved as draft in the block editor comes first', async ( { page } ) => {
		created.push( await createPost( 'post', { post_title: 'New first Charlie', post_status: 'publish', menu_order: -1000 } ) );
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
