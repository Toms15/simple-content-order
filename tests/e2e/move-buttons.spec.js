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
 * Returns a move button of a post ("Move up", "Move down", "Move to the top" or
 * "Move to the bottom"), found by its accessible name.
 *
 * @param {import('@playwright/test').Page}           page
 * @param {string}                                    title     Post title.
 * @param {'up'|'down'|'to the top'|'to the bottom'} direction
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

test.describe( 'Pagina Ordina: the move buttons', () => {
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

		// Only the buttons at the two ends stay disabled.
		const disabled = await page.locator( `${ ROWS } .simple-content-order-item-move button:disabled` ).count();
		expect( disabled ).toBe( 4 );
	} );

	test.describe( 'without the script', () => {
		// Inherits the logged-in storageState from the config.
		test.use( { javaScriptEnabled: false } );

		test( 'the buttons are disabled', async ( { page } ) => {
			await page.goto( BOOKS_URL );
			const buttons = page.locator( `${ ROWS } .simple-content-order-item-move button` );
			const count = await buttons.count();
			expect( count ).toBeGreaterThanOrEqual( books.length * 4 );
			await expect( page.locator( `${ ROWS } .simple-content-order-item-move button:disabled` ) ).toHaveCount( count );
		} );
	} );

	test( 'the buttons are named after the post and work from the keyboard', async ( { page } ) => {
		const [ alpha, bravo, charlie, delta ] = books;
		await page.goto( BOOKS_URL );

		for ( const [ index, title ] of TITLES.entries() ) {
			const row = page.locator( `${ ROWS }[data-id="${ books[ index ] }"]` );
			await expect( row.getByRole( 'button', { name: `Move “${ title }” up`, exact: true } ) ).toHaveCount( 1 );
			await expect( row.getByRole( 'button', { name: `Move “${ title }” down`, exact: true } ) ).toHaveCount( 1 );
		}

		// Tab from Charlie's Edit link reaches its "Move to the top", then its "Move up".
		await page.locator( `${ ROWS }[data-id="${ charlie }"] a.simple-content-order-item-edit` ).focus();
		await page.keyboard.press( 'Tab' );
		await expect( moveButton( page, TITLES[ 2 ], 'to the top' ) ).toBeFocused();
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

	test( 'each row has two lines: title, Edit link, ID and status, then the buttons', async ( { page } ) => {
		await page.goto( BOOKS_URL );
		const row = page.locator( `${ ROWS }[data-id="${ books[ 1 ] }"]` );
		const details = row.locator( '> .simple-content-order-item-details' );
		const actions = row.locator( '> .simple-content-order-item-move' );
		await expect( details ).toHaveCount( 1 );
		await expect( actions ).toHaveCount( 1 );

		// The first line holds the title, its Edit link, the ID and the status.
		for ( const part of [ '.simple-content-order-item-title', 'a.simple-content-order-item-edit', '.simple-content-order-item-id', '.simple-content-order-status' ] ) {
			await expect( details.locator( part ) ).toHaveCount( 1 );
		}
		await expect( details.locator( '.simple-content-order-item-title' ) ).toHaveText( TITLES[ 1 ] );

		// The parts of the first line sit side by side, the buttons below them.
		const boxes = await details.locator( '> *' ).evaluateAll( ( parts ) => parts.map( ( part ) => part.getBoundingClientRect().toJSON() ) );
		const top = Math.min( ...boxes.map( ( box ) => box.top ) );
		const bottom = Math.max( ...boxes.map( ( box ) => box.bottom ) );
		expect( bottom - top ).toBeLessThan( 30 );
		const actionsBox = /** @type {{ y: number }} */ ( await actions.boundingBox() );
		expect( actionsBox.y ).toBeGreaterThanOrEqual( bottom );
	} );

	test( 'the four buttons come in the order top, up, down, bottom, with only an icon and a tooltip', async ( { page } ) => {
		await page.goto( BOOKS_URL );
		const row = page.locator( `${ ROWS }[data-id="${ books[ 1 ] }"]` );
		const buttons = row.locator( '.simple-content-order-item-move button' );
		await expect( buttons ).toHaveCount( 4 );
		const classes = await buttons.evaluateAll( ( items ) =>
			items.map( ( item ) => Array.from( item.classList ).find( ( name ) => name.startsWith( 'simple-content-order-move-' ) ) )
		);
		expect( classes ).toEqual( [
			'simple-content-order-move-top',
			'simple-content-order-move-up',
			'simple-content-order-move-down',
			'simple-content-order-move-bottom',
		] );

		const title = TITLES[ 1 ];
		const names = [ `Move “${ title }” to the top`, `Move “${ title }” up`, `Move “${ title }” down`, `Move “${ title }” to the bottom` ];
		for ( const [ index, name ] of names.entries() ) {
			const button = buttons.nth( index );
			// Named after the post, the same text as the tooltip.
			await expect( button ).toHaveAccessibleName( name );
			await expect( button ).toHaveAttribute( 'title', name );
			// Only the icon shows: the name is screen-reader text, clipped to a pixel.
			await expect( button.locator( '.dashicons' ) ).toBeVisible();
			const shown = await button.evaluate( ( item ) =>
				Array.from( item.childNodes ).filter( ( node ) => {
					if ( node.nodeType === Node.TEXT_NODE ) {
						return ( node.textContent ?? '' ).trim() !== '';
					}
					const box = /** @type {HTMLElement} */ ( node ).getBoundingClientRect();
					return ! /** @type {HTMLElement} */ ( node ).classList.contains( 'dashicons' ) && box.width > 1 && box.height > 1;
				} ).length
			);
			expect( shown ).toBe( 0 );
		}
	} );

	test( '"Move to the top" and "Move to the bottom" are disabled only at the ends, and keep it so after any move', async ( { page } ) => {
		const [ alpha, bravo ] = books;
		await page.goto( BOOKS_URL );
		const rows = page.locator( ROWS );
		const count = await rows.count();

		/**
		 * Reads which buttons are disabled, row by row: [ top, up, down, bottom ].
		 *
		 * @return {Promise<boolean[][]>}
		 */
		const states = () =>
			rows.evaluateAll( ( items ) =>
				items.map( ( item ) =>
					[ 'top', 'up', 'down', 'bottom' ].map(
						( which ) => /** @type {HTMLButtonElement} */ ( item.querySelector( `.simple-content-order-move-${ which }` ) ).disabled
					)
				)
			);
		/**
		 * Checks that the first row can only go down, the last only up, every other both ways.
		 */
		const expectEnds = async () => {
			const current = await states();
			expect( current[ 0 ] ).toEqual( [ true, true, false, false ] );
			expect( current[ count - 1 ] ).toEqual( [ false, false, true, true ] );
			expect( current.slice( 1, -1 ).every( ( row ) => row.every( ( disabled ) => ! disabled ) ) ).toBe( true );
		};
		await expectEnds();

		// To the bottom and back to the top, with the buttons.
		await moveButton( page, TITLES[ 0 ], 'to the bottom' ).click();
		await expect( rows.last() ).toHaveAttribute( 'data-id', String( alpha ) );
		await expectEnds();
		await moveButton( page, TITLES[ 0 ], 'to the top' ).click();
		await expect( rows.first() ).toHaveAttribute( 'data-id', String( alpha ) );
		await expectEnds();

		// With the arrows.
		await moveButton( page, TITLES[ 1 ], 'up' ).click();
		await expect( rows.first() ).toHaveAttribute( 'data-id', String( bravo ) );
		await expectEnds();

		// With drag and drop.
		await drag( page, rows.first(), page.locator( `${ ROWS }[data-id="${ alpha }"]` ), 'after' );
		await expect( rows.first() ).toHaveAttribute( 'data-id', String( alpha ) );
		await expectEnds();
	} );

	test( '"Move to the top" and "Move to the bottom" go through "Save order" and the unsaved changes warning', async ( { page } ) => {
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

		// To the bottom: only the list changes.
		await moveButton( page, TITLES[ 0 ], 'to the bottom' ).click();
		expect( ( await listedIds( page ) ).at( -1 ) ).toBe( alpha );
		await expect( save ).toBeEnabled();
		expect( requests ).toHaveLength( 0 );
		expect( readMenuOrders( 'sco_book' )[ alpha ] ).toBe( -400 );

		// Leaving asks first.
		await page.locator( `${ ROWS }[data-id="${ bravo }"] a.simple-content-order-item-edit` ).click();
		await expect.poll( () => dialogs ).toEqual( [ 'beforeunload' ] );
		await expect( page ).toHaveURL( /page=simple-content-order-reorder-sco_book/ );

		// Back to the top: nothing left to save.
		await moveButton( page, TITLES[ 0 ], 'to the top' ).click();
		expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( books );
		await expect( save ).toBeDisabled();

		// Delta to the top, saved with "Save order".
		await moveButton( page, TITLES[ 3 ], 'to the top' ).click();
		const expected = [ delta, alpha, bravo, charlie ];
		expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( expected );
		await save.click();
		await expect( page.locator( '#simple-content-order-notice' ) ).toHaveText( 'Order saved.' );
		expect( requests ).toHaveLength( 1 );
		const stored = readMenuOrders( 'sco_book' );
		expect( expected.map( ( id ) => stored[ id ] ) ).toEqual( [ 0, 1, 2, 3 ] );

		await page.goto( BOOKS_URL );
		expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( expected );
		expect( dialogs ).toEqual( [ 'beforeunload' ] );
	} );

	test( '"Move to the top" and "Move to the bottom" announce the new position and keep the focus on the row', async ( { page } ) => {
		const [ alpha ] = books;
		await page.goto( BOOKS_URL );
		await recordAnnouncements( page );
		const count = await page.locator( ROWS ).count();

		// Charlie to the top, from the keyboard: the focus goes to its "Move down".
		await moveButton( page, TITLES[ 2 ], 'to the top' ).focus();
		await page.keyboard.press( 'Enter' );
		expect( ( await listedIds( page ) )[ 0 ] ).toBe( books[ 2 ] );
		await expect( moveButton( page, TITLES[ 2 ], 'down' ) ).toBeFocused();
		expect( await announcements( page ) ).toEqual( [ `Moved to position 1 of ${ count }.` ] );

		// Alpha to the bottom: the focus goes to its "Move up", in view at the end of the list.
		await moveButton( page, TITLES[ 0 ], 'to the bottom' ).focus();
		await page.keyboard.press( 'Space' );
		expect( ( await listedIds( page ) ).at( -1 ) ).toBe( alpha );
		const alphaUp = moveButton( page, TITLES[ 0 ], 'up' );
		await expect( alphaUp ).toBeFocused();
		await expect( alphaUp ).toBeInViewport();
		expect( ( await announcements( page ) ).at( -1 ) ).toBe( `Moved to position ${ count } of ${ count }.` );
		await expect( page.locator( '#a11y-speak-polite' ) ).toContainText( `Moved to position ${ count } of ${ count }.` );

		// Then up with the arrow, the focus still on the same row.
		await page.keyboard.press( 'Enter' );
		await expect( alphaUp ).toBeFocused();
		expect( ( await announcements( page ) ).at( -1 ) ).toBe( `Moved to position ${ count - 1 } of ${ count }.` );
	} );

	test( 'the whole row can be dragged, but not by its link or buttons', async ( { page } ) => {
		const [ alpha, bravo, charlie ] = books;
		await page.goto( BOOKS_URL );
		const row = ( /** @type {number} */ id ) => page.locator( `${ ROWS }[data-id="${ id }"]` );

		// By the ID, on the first line.
		await drag( page, row( alpha ), row( bravo ), 'after', { handle: '.simple-content-order-item-id' } );
		expect( ( await listedIds( page ) ).slice( 0, 3 ) ).toEqual( [ bravo, alpha, charlie ] );

		// By the empty space of the second line, next to the buttons.
		await drag( page, row( charlie ), row( bravo ), 'before', { handle: '.simple-content-order-item-move', x: 'end' } );
		expect( ( await listedIds( page ) ).slice( 0, 3 ) ).toEqual( [ charlie, bravo, alpha ] );

		// Not by a button nor by the Edit link.
		for ( const handle of [ '.simple-content-order-move-down', 'a.simple-content-order-item-edit' ] ) {
			await drag( page, row( charlie ), row( alpha ), 'after', { handle } );
			await expect( page.locator( '.simple-content-order-placeholder' ) ).toHaveCount( 0 );
			expect( ( await listedIds( page ) ).slice( 0, 3 ) ).toEqual( [ charlie, bravo, alpha ] );
		}
	} );

	test( 'on small screens the buttons are big enough to tap', async ( { page } ) => {
		await page.setViewportSize( { width: 600, height: 800 } );
		await page.goto( BOOKS_URL );
		const sizes = await page.locator( `${ ROWS }[data-id="${ books[ 1 ] }"] .simple-content-order-item-move button` ).evaluateAll( ( buttons ) =>
			buttons.map( ( button ) => {
				const box = button.getBoundingClientRect();
				return [ box.width, box.height ];
			} )
		);
		expect( sizes ).toHaveLength( 4 );
		for ( const [ w, h ] of sizes ) {
			expect( w ).toBeGreaterThanOrEqual( 32 );
			expect( h ).toBeGreaterThanOrEqual( 32 );
		}
	} );
} );
