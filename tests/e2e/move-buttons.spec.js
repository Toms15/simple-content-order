// @ts-check
const { test, expect } = require( '@playwright/test' );
const { readOption, restoreOption } = require( './utils/options' );
const { createPost, deletePosts, readMenuOrders, restoreMenuOrders } = require( './utils/posts' );
const { drag } = require( './utils/drag' );

const OPTION = 'simple_content_order_post_types';
const INITIALIZED_OPTION = 'simple_content_order_initialized_post_types';
const SORTABLE = [ 'post', 'sco_book', 'sco_issue', 'sco_note' ];

const BOOKS_URL = '/wp-admin/edit.php?post_type=sco_book&page=simple-content-order-reorder-sco_book';
const SAVE_ACTION = 'simple-content-order-save-order';

const ROWS = '#simple-content-order-list > li.simple-content-order-item';
const TITLES = [ 'Alpha', 'Bravo', 'Charlie', 'Delta' ].map( ( title ) => `Arrow ${ title }` );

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
 * Returns the "Move up" or "Move down" button of a post, found by its accessible name.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string}                          title     Post title.
 * @param {'up'|'down'}                     direction
 */
function moveButton( page, title, direction ) {
	return page.getByRole( 'button', { name: `Move “${ title }” ${ direction }`, exact: true } );
}

/**
 * Records every message the page announces with wp.a11y.speak().
 *
 * @param {import('@playwright/test').Page} page
 */
async function recordAnnouncements( page ) {
	await page.evaluate( () => {
		const w = /** @type {any} */ ( window );
		w.scoSpoken = [];
		const a11y = w.wp.a11y;
		// The module's own properties are read-only: the whole object is swapped.
		w.wp.a11y = {
			...a11y,
			speak: ( /** @type {string} */ message, /** @type {string} */ politeness ) => {
				w.scoSpoken.push( message );
				return a11y.speak( message, politeness );
			},
		};
	} );
}

/**
 * Returns the messages announced since recordAnnouncements().
 *
 * @param {import('@playwright/test').Page} page
 * @return {Promise<string[]>}
 */
function announcements( page ) {
	return page.evaluate( () => /** @type {any} */ ( window ).scoSpoken );
}

test.describe( 'Pagina Ordina: "Move up" and "Move down"', () => {
	/** @type {any} */
	let sortable;
	/** @type {any} */
	let initialized;
	/** @type {Record<string, number>} */
	let menuOrders;
	/** @type {number[]} */
	let books = [];

	test.beforeAll( () => {
		sortable = readOption( OPTION );
		initialized = readOption( INITIALIZED_OPTION );
	} );

	test.beforeEach( () => {
		restoreOption( INITIALIZED_OPTION, SORTABLE );
		restoreOption( OPTION, SORTABLE );
		// Saving renumbers every Book of the site, not only the ones the test creates.
		menuOrders = readMenuOrders( 'sco_book' );
		// First in the list, ahead of the site's other Books.
		books = TITLES.map( ( title, index ) =>
			createPost( 'sco_book', { post_title: title, post_status: 'publish', menu_order: -400 + index * 100 } )
		);
	} );

	test.afterEach( () => {
		deletePosts( books );
		restoreMenuOrders( menuOrders );
		restoreOption( OPTION, sortable );
		restoreOption( INITIALIZED_OPTION, initialized );
	} );

	test( 'every row has both buttons, disabled only at the ends of the list', async ( { page } ) => {
		await page.goto( BOOKS_URL );
		const rows = page.locator( ROWS );
		const count = await rows.count();
		expect( count ).toBeGreaterThanOrEqual( books.length );

		// Every row has one of each.
		await expect( page.locator( `${ ROWS } button.simple-content-order-move-up` ) ).toHaveCount( count );
		await expect( page.locator( `${ ROWS } button.simple-content-order-move-down` ) ).toHaveCount( count );

		// Only the first can't go up and only the last can't go down.
		const states = await rows.evaluateAll( ( items ) =>
			items.map( ( item ) => [
				/** @type {HTMLButtonElement} */ ( item.querySelector( '.simple-content-order-move-up' ) ).disabled,
				/** @type {HTMLButtonElement} */ ( item.querySelector( '.simple-content-order-move-down' ) ).disabled,
			] )
		);
		expect( states[ 0 ] ).toEqual( [ true, false ] );
		expect( states[ count - 1 ] ).toEqual( [ false, true ] );
		expect( states.slice( 1, -1 ).every( ( [ up, down ] ) => ! up && ! down ) ).toBe( true );

		// The ends follow the rows: Bravo moved to the top gets the disabled "Move up", Alpha loses it.
		await moveButton( page, TITLES[ 1 ], 'up' ).click();
		await expect( moveButton( page, TITLES[ 1 ], 'up' ) ).toBeDisabled();
		await expect( moveButton( page, TITLES[ 0 ], 'up' ) ).toBeEnabled();

		// The last row moved up hands its disabled "Move down" to the row now last.
		const last = rows.last();
		const lastId = await last.getAttribute( 'data-id' );
		const beforeLast = rows.nth( count - 2 );
		const beforeLastId = await beforeLast.getAttribute( 'data-id' );
		await last.locator( '.simple-content-order-move-up' ).click();
		await expect( rows.last() ).toHaveAttribute( 'data-id', String( beforeLastId ) );
		await expect( rows.last().locator( '.simple-content-order-move-down' ) ).toBeDisabled();
		await expect( page.locator( `${ ROWS }[data-id="${ lastId }"] .simple-content-order-move-down` ) ).toBeEnabled();
	} );

	test( 'drag and drop moves the disabled buttons to the new ends of the list', async ( { page } ) => {
		const [ alpha, bravo ] = books;
		await page.goto( BOOKS_URL );
		const rows = page.locator( ROWS );

		// Alpha, first, dragged below Bravo: Bravo can no longer go up, Alpha can.
		await drag( page, rows.first(), page.locator( `${ ROWS }[data-id="${ bravo }"]` ), 'after' );
		expect( ( await listedIds( page ) ).slice( 0, 2 ) ).toEqual( [ bravo, alpha ] );
		await expect( moveButton( page, TITLES[ 1 ], 'up' ) ).toBeDisabled();
		await expect( moveButton( page, TITLES[ 0 ], 'up' ) ).toBeEnabled();

		// The last row dragged above the one before it: the latter can no longer go down, the dragged one can.
		const count = await rows.count();
		const lastId = await rows.nth( count - 1 ).getAttribute( 'data-id' );
		const beforeLastId = await rows.nth( count - 2 ).getAttribute( 'data-id' );
		await drag( page, rows.nth( count - 1 ), rows.nth( count - 2 ), 'before' );
		await expect( rows.last() ).toHaveAttribute( 'data-id', String( beforeLastId ) );
		await expect( rows.last().locator( '.simple-content-order-move-down' ) ).toBeDisabled();
		await expect( page.locator( `${ ROWS }[data-id="${ lastId }"] .simple-content-order-move-down` ) ).toBeEnabled();

		// Only the two ends stay disabled.
		const disabled = await page.locator( `${ ROWS } .simple-content-order-item-move button:disabled` ).count();
		expect( disabled ).toBe( 2 );
	} );

	test( 'without the script the buttons are disabled', async ( { browser } ) => {
		const context = await browser.newContext( { javaScriptEnabled: false, storageState: 'artifacts/storage-states/admin.json' } );
		try {
			const page = await context.newPage();
			await page.goto( BOOKS_URL );
			const buttons = page.locator( `${ ROWS } .simple-content-order-item-move button` );
			const count = await buttons.count();
			expect( count ).toBeGreaterThanOrEqual( books.length * 2 );
			await expect( page.locator( `${ ROWS } .simple-content-order-item-move button:disabled` ) ).toHaveCount( count );
		} finally {
			await context.close();
		}
	} );

	test( 'the buttons are named after the post and work from the keyboard', async ( { page } ) => {
		const [ alpha, bravo, charlie, delta ] = books;
		await page.goto( BOOKS_URL );

		for ( const [ index, title ] of TITLES.entries() ) {
			const row = page.locator( `${ ROWS }[data-id="${ books[ index ] }"]` );
			await expect( row.getByRole( 'button', { name: `Move “${ title }” up`, exact: true } ) ).toHaveCount( 1 );
			await expect( row.getByRole( 'button', { name: `Move “${ title }” down`, exact: true } ) ).toHaveCount( 1 );
		}

		// Tab from Charlie's Edit link reaches its "Move up", then its "Move down".
		await page.locator( `${ ROWS }[data-id="${ charlie }"] a.simple-content-order-item-edit` ).focus();
		await page.keyboard.press( 'Tab' );
		await expect( moveButton( page, TITLES[ 2 ], 'up' ) ).toBeFocused();

		// Enter moves Charlie up.
		await page.keyboard.press( 'Enter' );
		expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( [ alpha, charlie, bravo, delta ] );

		// Space too.
		await page.keyboard.press( 'Space' );
		expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( [ charlie, alpha, bravo, delta ] );

		// Charlie is now first: its "Move up" is disabled and the focus is on its "Move down".
		await expect( moveButton( page, TITLES[ 2 ], 'up' ) ).toBeDisabled();
		await expect( moveButton( page, TITLES[ 2 ], 'down' ) ).toBeFocused();
		await page.keyboard.press( 'Space' );
		expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( [ alpha, charlie, bravo, delta ] );
	} );

	test( 'the focus stays on the moved post and its new position is announced', async ( { page } ) => {
		const [ alpha, bravo, charlie, delta ] = books;
		await page.goto( BOOKS_URL );
		await recordAnnouncements( page );
		const count = await page.locator( ROWS ).count();

		const deltaUp = moveButton( page, TITLES[ 3 ], 'up' );
		await deltaUp.focus();
		await page.keyboard.press( 'Enter' );
		expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( [ alpha, bravo, delta, charlie ] );
		await expect( deltaUp ).toBeFocused();
		expect( await announcements( page ) ).toEqual( [ `Moved to position 3 of ${ count }.` ] );

		await page.keyboard.press( 'Enter' );
		await expect( deltaUp ).toBeFocused();
		expect( ( await announcements( page ) ).at( -1 ) ).toBe( `Moved to position 2 of ${ count }.` );

		// At the top "Move up" turns disabled: the focus goes to the same post's "Move down".
		await page.keyboard.press( 'Enter' );
		expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( [ delta, alpha, bravo, charlie ] );
		await expect( deltaUp ).toBeDisabled();
		await expect( moveButton( page, TITLES[ 3 ], 'down' ) ).toBeFocused();
		expect( ( await announcements( page ) ).at( -1 ) ).toBe( `Moved to position 1 of ${ count }.` );

		// Down again.
		await page.keyboard.press( 'Enter' );
		await expect( moveButton( page, TITLES[ 3 ], 'down' ) ).toBeFocused();
		expect( ( await announcements( page ) ).at( -1 ) ).toBe( `Moved to position 2 of ${ count }.` );

		// The message reaches the polite live region screen readers read.
		await expect( page.locator( '#a11y-speak-polite' ) ).toContainText( `Moved to position 2 of ${ count }.` );
	} );

	test( 'moves with the buttons go through "Save order" and the unsaved changes warning', async ( { page } ) => {
		const [ alpha, bravo, charlie, delta ] = books;
		/** @type {string[]} */
		const requests = [];
		page.on( 'request', ( request ) => {
			if ( request.url().includes( 'admin-ajax.php' ) && ( request.postData() ?? '' ).includes( SAVE_ACTION ) ) {
				requests.push( request.url() );
			}
		} );
		/** @type {string[]} */
		const dialogs = [];
		page.on( 'dialog', ( dialog ) => {
			dialogs.push( dialog.type() );
			dialog.dismiss();
		} );

		await page.goto( BOOKS_URL );
		const save = page.getByRole( 'button', { name: 'Save order' } );
		await expect( save ).toBeDisabled();

		// A move enables "Save order" and sends nothing.
		await moveButton( page, TITLES[ 0 ], 'down' ).click();
		expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( [ bravo, alpha, charlie, delta ] );
		await expect( save ).toBeEnabled();
		expect( requests ).toHaveLength( 0 );
		expect( readMenuOrders( 'sco_book' )[ alpha ] ).toBe( -400 );

		// Leaving asks first, and staying keeps the changes.
		await page.locator( `${ ROWS }[data-id="${ alpha }"] a.simple-content-order-item-edit` ).click();
		await expect.poll( () => dialogs ).toEqual( [ 'beforeunload' ] );
		await expect( page ).toHaveURL( /page=simple-content-order-reorder-sco_book/ );
		expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( [ bravo, alpha, charlie, delta ] );

		// Moving it back leaves nothing to save.
		await moveButton( page, TITLES[ 0 ], 'up' ).click();
		expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( books );
		await expect( save ).toBeDisabled();

		// Saved with "Save order", the order sticks and leaving no longer asks.
		await moveButton( page, TITLES[ 3 ], 'up' ).click();
		await moveButton( page, TITLES[ 3 ], 'up' ).click();
		const expected = [ alpha, delta, bravo, charlie ];
		expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( expected );
		await save.click();
		await expect( page.locator( '#simple-content-order-notice' ) ).toHaveText( 'Order saved.' );
		await expect( save ).toBeDisabled();
		expect( requests ).toHaveLength( 1 );
		const stored = readMenuOrders( 'sco_book' );
		expect( expected.map( ( id ) => stored[ id ] ) ).toEqual( [ 0, 1, 2, 3 ] );

		// A new move hides the "Order saved." message, as a drag does.
		await moveButton( page, TITLES[ 1 ], 'up' ).click();
		await expect( page.locator( '#simple-content-order-notice' ) ).toBeHidden();
		await expect( save ).toBeEnabled();
		await moveButton( page, TITLES[ 1 ], 'down' ).click();
		await expect( save ).toBeDisabled();

		await page.locator( `${ ROWS }[data-id="${ alpha }"] a.simple-content-order-item-edit` ).click();
		await expect( page ).toHaveURL( new RegExp( `post\\.php\\?post=${ alpha }&action=edit` ) );
		expect( dialogs ).toEqual( [ 'beforeunload' ] );

		// After a reload the list shows the saved order.
		await page.goto( BOOKS_URL );
		expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( expected );
	} );
} );
