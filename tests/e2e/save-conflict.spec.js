// @ts-check
const { test, expect } = require( '@playwright/test' );
const { runFixture, runFixtures } = require( './utils/fixtures' );
const { readOptions, restoreOptionsOperations } = require( './utils/options' );
const {
	createPost,
	createPostOperation,
	deletePosts,
	deletePostsOperation,
	postField,
	readMenuOrders,
	readMenuOrdersOperation,
	restoreMenuOrdersOperation,
	updatePost,
} = require( './utils/posts' );
const { createUser, deleteUser } = require( './utils/users' );
const { drag } = require( './utils/drag' );

const OPTION = 'sortline_post_types';
const INITIALIZED_OPTION = 'sortline_initialized_post_types';
const SORTABLE = [ 'post', 'sco_book', 'sco_issue', 'sco_note' ];

const BOOKS_URL = '/wp-admin/edit.php?post_type=sco_book&page=sortline-reorder-sco_book';
const ROWS = '#sortline-list > li.sortline-item';
const CONFLICT_MESSAGE = 'The order has changed since this page was opened. Reload the page to see the current order; your changes here will be lost.';

const EDITOR = { login: 'sco_conflict_editor', password: 'sco-conflict-password' };

/**
 * Reads the IDs of the rows, in the order the list shows them.
 *
 * @param {import('@playwright/test').Page} page
 * @return {Promise<number[]>}
 */
async function listedIds( page ) {
	return page.locator( ROWS ).evaluateAll( ( items ) => items.map( ( item ) => Number( item.getAttribute( 'data-id' ) ) ) );
}

/**
 * Moves a row right before another one with drag and drop.
 *
 * @param {import('@playwright/test').Page} page
 * @param {number}                          id     Post ID of the row to move.
 * @param {number}                          before Post ID of the row it goes before.
 */
async function moveBefore( page, id, before ) {
	await drag( page, page.locator( `${ ROWS }[data-id="${ id }"]` ), page.locator( `${ ROWS }[data-id="${ before }"]` ), 'before' );
}

/**
 * Clicks "Save order" and returns the HTTP status of the request.
 *
 * @param {import('@playwright/test').Page} page
 * @return {Promise<number>}
 */
async function clickSave( page ) {
	const response = page.waitForResponse( ( r ) => r.url().includes( 'admin-ajax.php' ) && r.request().method() === 'POST' );
	await page.getByRole( 'button', { name: 'Save order' } ).click();
	return ( await response ).status();
}

/**
 * Reads the stored menu_order of some posts.
 *
 * @param {number[]} ids
 * @return {Promise<number[]>} menu_order, in the same order; undefined for a post that is gone.
 */
async function storedOrders( ids ) {
	const stored = await readMenuOrders( 'sco_book' );
	return ids.map( ( id ) => stored[ id ] );
}

test.describe( 'Pagina Ordina: a save is refused when the order changed since the page was opened', () => {
	/** @type {any} */
	let sortable;
	/** @type {any} */
	let initialized;
	/** @type {Record<string, number>} */
	let menuOrders;
	/** @type {number[]} */
	let books = [];
	/** @type {number[]} Posts a test creates on top of the Books, deleted after it. */
	let extra = [];

	test.beforeAll( async () => {
		( { [ OPTION ]: sortable, [ INITIALIZED_OPTION ]: initialized } = await readOptions( [ OPTION, INITIALIZED_OPTION ] ) );
	} );

	test.beforeEach( async () => {
		[ , , menuOrders, ...books ] = await runFixtures( [
			...restoreOptionsOperations( [
				[ INITIALIZED_OPTION, SORTABLE ],
				[ OPTION, SORTABLE ],
			] ),
			// Saving renumbers every Book of the site, not only the ones the test creates.
			readMenuOrdersOperation( 'sco_book' ),
			// First in the list, ahead of the site's other Books.
			...[ 'Alpha', 'Bravo', 'Charlie', 'Delta' ].map( ( title, index ) =>
				createPostOperation( 'sco_book', { post_title: `Conflict ${ title }`, post_status: 'publish', menu_order: -400 + index * 100 } )
			),
		] );
		extra = [];
	} );

	test.afterEach( async () => {
		await runFixtures( [
			deletePostsOperation( [ ...books, ...extra ] ),
			restoreMenuOrdersOperation( menuOrders ),
			...restoreOptionsOperations( [
				[ OPTION, sortable ],
				[ INITIALIZED_OPTION, initialized ],
			] ),
		] );
	} );

	/**
	 * Checks what a refused save leaves behind: the reload notice, the unsaved rows still on
	 * screen until the page is reloaded, "Save order" off, and the order stored by the other
	 * change still in place once reloaded.
	 *
	 * @param {import('@playwright/test').Page} page
	 * @param {number[]}                        unsaved  IDs of the first rows as the user left them.
	 * @param {number[]}                        current  IDs of the first rows of the stored order.
	 */
	async function expectConflict( page, unsaved, current ) {
		const notice = page.locator( '#sortline-notice' );
		await expect( notice ).toBeVisible();
		await expect( notice ).toHaveText( CONFLICT_MESSAGE );
		await expect( notice ).toHaveClass( /notice-error/ );
		expect( ( await listedIds( page ) ).slice( 0, unsaved.length ) ).toEqual( unsaved );

		const save = page.getByRole( 'button', { name: 'Save order' } );
		await expect( save ).toBeDisabled();

		// Moving a row keeps the request to reload, and still can't be saved.
		await page.locator( `${ ROWS }[data-id="${ unsaved[ 0 ] }"] .sortline-move-down` ).click();
		await expect( notice ).toHaveText( CONFLICT_MESSAGE );
		await expect( save ).toBeDisabled();
		await page.locator( `${ ROWS }[data-id="${ unsaved[ 0 ] }"] .sortline-move-up` ).click();
		expect( ( await listedIds( page ) ).slice( 0, unsaved.length ) ).toEqual( unsaved );

		// The changes are still unsaved: reloading asks first, and staying keeps them.
		/** @type {string[]} */
		const dialogs = [];
		const dismiss = ( /** @type {import('@playwright/test').Dialog} */ dialog ) => {
			dialogs.push( dialog.type() );
			dialog.dismiss();
		};
		page.on( 'dialog', dismiss );
		await page.locator( `${ ROWS }[data-id="${ unsaved[ 0 ] }"] a.sortline-item-edit` ).click();
		await expect.poll( () => dialogs ).toEqual( [ 'beforeunload' ] );
		await expect( page ).toHaveURL( /page=sortline-reorder-sco_book/ );
		expect( ( await listedIds( page ) ).slice( 0, unsaved.length ) ).toEqual( unsaved );
		page.off( 'dialog', dismiss );

		// Once reloaded, the page shows the stored order and saves again.
		page.on( 'dialog', ( dialog ) => dialog.accept() );
		await page.reload();
		expect( ( await listedIds( page ) ).slice( 0, current.length ) ).toEqual( current );
		await expect( notice ).toBeHidden();
		await expect( save ).toBeDisabled();
	}

	test( 'another user\'s save meanwhile: refused, nothing written, the changes stay on screen', async ( { page, browser } ) => {
		const [ alpha, bravo, charlie, delta ] = books;
		await createUser( EDITOR.login, 'editor', EDITOR.password );
		const editorContext = await browser.newContext( { storageState: { cookies: [], origins: [] } } );
		try {
			// The admin opens the page and starts moving rows.
			await page.goto( BOOKS_URL );
			await moveBefore( page, delta, alpha );

			// Meanwhile an editor opens the page, saves an order, then a second one from the same page.
			const editor = await editorContext.newPage();
			await editor.goto( '/wp-login.php' );
			await expect( editor.locator( '#user_login' ) ).toBeFocused();
			await editor.locator( '#user_login' ).fill( EDITOR.login );
			await editor.locator( '#user_pass' ).fill( EDITOR.password );
			await editor.locator( '#wp-submit' ).click();
			await expect( editor.locator( '#wpadminbar' ) ).toBeVisible();
			await editor.goto( BOOKS_URL );
			await moveBefore( editor, charlie, alpha );
			expect( await clickSave( editor ) ).toBe( 200 );
			await moveBefore( editor, bravo, charlie );
			expect( await clickSave( editor ) ).toBe( 200 );
			await expect( editor.locator( '#sortline-notice' ) ).toHaveText( 'Order saved.' );
			const editorOrder = [ bravo, charlie, alpha, delta ];
			expect( await storedOrders( editorOrder ) ).toEqual( [ 0, 1, 2, 3 ] );

			// The admin's save is refused and writes nothing.
			const before = await readMenuOrders( 'sco_book' );
			expect( await clickSave( page ) ).toBe( 409 );
			expect( await readMenuOrders( 'sco_book' ) ).toEqual( before );

			await expectConflict( page, [ delta, alpha, bravo, charlie ], editorOrder );
		} finally {
			await editorContext.close();
			await deleteUser( EDITOR.login );
		}
	} );

	test( 'a post created meanwhile: refused, nothing written', async ( { page } ) => {
		const [ alpha, bravo, charlie, delta ] = books;
		await page.goto( BOOKS_URL );
		await moveBefore( page, delta, alpha );

		// Created through WordPress, it goes first with the lowest menu_order minus one; no other post changes.
		const created = await createPost( 'sco_book', { post_title: 'Conflict created meanwhile', post_status: 'publish' } );
		extra.push( created );
		expect( await storedOrders( books ) ).toEqual( [ -400, -300, -200, -100 ] );
		expect( ( await storedOrders( [ created ] ) )[ 0 ] ).toBeLessThan( -400 );

		const before = await readMenuOrders( 'sco_book' );
		expect( await clickSave( page ) ).toBe( 409 );
		expect( await readMenuOrders( 'sco_book' ) ).toEqual( before );

		await expectConflict( page, [ delta, alpha, bravo, charlie ], [ created, alpha, bravo, charlie, delta ] );
	} );

	test( 'a post trashed meanwhile: refused, nothing written', async ( { page } ) => {
		const [ alpha, bravo, charlie, delta ] = books;
		await page.goto( BOOKS_URL );
		await moveBefore( page, delta, alpha );

		// wp_trash_post() itself: `wp post delete` won't trash a post type without the trash in its UI.
		await runFixture( 'trash_post', { id: bravo } );
		expect( await postField( bravo, 'post_status' ) ).toBe( 'trash' );

		const before = await readMenuOrders( 'sco_book' );
		expect( await clickSave( page ) ).toBe( 409 );
		expect( await readMenuOrders( 'sco_book' ) ).toEqual( before );

		await expectConflict( page, [ delta, alpha, bravo, charlie ], [ alpha, charlie, delta ] );
	} );

	test( 'a post deleted for good meanwhile: refused, nothing written', async ( { page } ) => {
		const [ alpha, bravo, charlie, delta ] = books;
		await page.goto( BOOKS_URL );
		await moveBefore( page, delta, alpha );

		await deletePosts( [ charlie ] );

		const before = await readMenuOrders( 'sco_book' );
		expect( await clickSave( page ) ).toBe( 409 );
		expect( await readMenuOrders( 'sco_book' ) ).toEqual( before );

		await expectConflict( page, [ delta, alpha, bravo ], [ alpha, bravo, delta ] );
	} );

	test( 'a post brought back into the list meanwhile: refused, nothing written', async ( { page } ) => {
		const [ alpha, bravo, charlie, delta ] = books;
		// In the trash when the page opens, so not listed.
		const restored = await createPost( 'sco_book', { post_title: 'Conflict restored meanwhile', post_status: 'trash', menu_order: -1000 } );
		extra.push( restored );
		await page.goto( BOOKS_URL );
		expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( books );
		await moveBefore( page, delta, alpha );

		// Restored from the trash: the set of posts the list shows changes, no menu_order does.
		await runFixtures( [
			{ op: 'untrash_post', id: restored },
			{ op: 'publish_post', id: restored },
		] );
		expect( await storedOrders( [ restored, ...books ] ) ).toEqual( [ -1000, -400, -300, -200, -100 ] );

		const before = await readMenuOrders( 'sco_book' );
		expect( await clickSave( page ) ).toBe( 409 );
		expect( await readMenuOrders( 'sco_book' ) ).toEqual( before );

		await expectConflict( page, [ delta, alpha, bravo, charlie ], [ restored, alpha, bravo, charlie, delta ] );
	} );

	test( 'with no concurrent change the page saves as before, again and again', async ( { page } ) => {
		const [ alpha, bravo, charlie, delta ] = books;
		await page.goto( BOOKS_URL );

		// Changes that leave the order alone: another post type's post, and a Book's status.
		extra.push( await createPost( 'post', { post_title: 'Conflict unrelated post', post_status: 'publish' } ) );
		await updatePost( charlie, { post_status: 'draft' } );

		await moveBefore( page, delta, alpha );
		expect( await clickSave( page ) ).toBe( 200 );
		await expect( page.locator( '#sortline-notice' ) ).toHaveText( 'Order saved.' );
		expect( await storedOrders( [ delta, alpha, bravo, charlie ] ) ).toEqual( [ 0, 1, 2, 3 ] );

		// A second save from the same page starts from the order just saved.
		await moveBefore( page, charlie, delta );
		expect( await clickSave( page ) ).toBe( 200 );
		await expect( page.locator( '#sortline-notice' ) ).toHaveText( 'Order saved.' );
		expect( await storedOrders( [ charlie, delta, alpha, bravo ] ) ).toEqual( [ 0, 1, 2, 3 ] );
		await expect( page.getByRole( 'button', { name: 'Save order' } ) ).toBeDisabled();

		await page.reload();
		expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( [ charlie, delta, alpha, bravo ] );
	} );
} );
