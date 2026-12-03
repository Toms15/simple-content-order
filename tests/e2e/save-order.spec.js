// @ts-check
const { test, expect } = require( '@playwright/test' );
const { wpCli } = require( './utils/wp-cli' );
const { readOption, restoreOption } = require( './utils/options' );
const { createPost, deletePosts, readMenuOrders, restoreMenuOrders } = require( './utils/posts' );

const OPTION = 'simple_content_order_post_types';
const INITIALIZED_OPTION = 'simple_content_order_initialized_post_types';
const SORTABLE = [ 'post', 'sco_book', 'sco_issue', 'sco_note' ];

const BOOKS_URL = '/wp-admin/edit.php?post_type=sco_book&page=simple-content-order-reorder-sco_book';
const SAVE_ACTION = 'simple-content-order-save-order';
const BREAK_SAVE_OPTION = 'simple_content_order_fixtures_break_save';

const ROWS = '#simple-content-order-list > li.simple-content-order-item';

/**
 * Drags a row of the list above or below another one, as a user does with the mouse.
 *
 * @param {import('@playwright/test').Page}    page
 * @param {import('@playwright/test').Locator} source Row to drag.
 * @param {import('@playwright/test').Locator} target Row to drop it next to.
 * @param {'before'|'after'}                   where  Side of the target.
 */
async function drag( page, source, target, where ) {
	await source.scrollIntoViewIfNeeded();
	const from = await source.locator( '.simple-content-order-item-title' ).boundingBox();
	if ( ! from ) {
		throw new Error( 'The row to drag is not visible.' );
	}
	const x = from.x + 10;
	await page.mouse.move( x, from.y + from.height / 2 );
	await page.mouse.down();
	// Past jQuery UI's drag threshold, so the drag starts.
	await page.mouse.move( x, from.y + from.height / 2 + ( 'after' === where ? 6 : -6 ), { steps: 2 } );

	const to = await target.boundingBox();
	if ( ! to ) {
		throw new Error( 'The row to drop next to is not visible.' );
	}
	await page.mouse.move( x, to.y + to.height * ( 'after' === where ? 0.8 : 0.2 ), { steps: 10 } );
	await page.mouse.up();
}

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
 * Records every "Save order" request the page sends.
 *
 * @param {import('@playwright/test').Page} page
 * @return {import('@playwright/test').Request[]} Requests sent so far, kept up to date.
 */
function recordSaveRequests( page ) {
	/** @type {import('@playwright/test').Request[]} */
	const requests = [];
	page.on( 'request', ( request ) => {
		if ( request.url().includes( 'admin-ajax.php' ) && ( request.postData() ?? '' ).includes( SAVE_ACTION ) ) {
			requests.push( request );
		}
	} );
	return requests;
}

test.describe( 'Pagina Ordina: drag and drop and "Save order"', () => {
	/** @type {any} */
	let sortable;
	/** @type {any} */
	let initialized;
	/** @type {Record<string, number>} */
	let menuOrders;

	test.beforeAll( () => {
		sortable = readOption( OPTION );
		initialized = readOption( INITIALIZED_OPTION );
	} );

	test.beforeEach( () => {
		restoreOption( INITIALIZED_OPTION, SORTABLE );
		restoreOption( OPTION, SORTABLE );
		// Saving renumbers every Book of the site, not only the ones the test creates.
		menuOrders = readMenuOrders( 'sco_book' );
	} );

	test.afterEach( () => {
		restoreMenuOrders( menuOrders );
		restoreOption( OPTION, sortable );
		restoreOption( INITIALIZED_OPTION, initialized );
	} );

	test.describe( 'with a few posts', () => {
		/** @type {number[]} */
		let books = [];

		test.beforeEach( () => {
			// First in the list, ahead of the site's other Books.
			books = [ 'Alpha', 'Bravo', 'Charlie', 'Delta' ].map( ( title, index ) =>
				createPost( 'sco_book', { post_title: `Drag ${ title }`, post_status: 'publish', menu_order: -400 + index * 100 } )
			);
		} );

		test.afterEach( () => {
			deletePosts( books );
		} );

		test( 'reorders rows with drag and drop and saves only on "Save order"', async ( { page } ) => {
			const [ alpha, bravo, charlie, delta ] = books;
			const requests = recordSaveRequests( page );
			await page.goto( BOOKS_URL );

			const save = page.getByRole( 'button', { name: 'Save order' } );
			await expect( save ).toBeDisabled();
			expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( [ alpha, bravo, charlie, delta ] );

			await drag( page, page.locator( `${ ROWS }[data-id="${ delta }"]` ), page.locator( `${ ROWS }[data-id="${ alpha }"]` ), 'before' );
			expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( [ delta, alpha, bravo, charlie ] );
			await drag( page, page.locator( `${ ROWS }[data-id="${ alpha }"]` ), page.locator( `${ ROWS }[data-id="${ bravo }"]` ), 'after' );
			const expected = [ delta, bravo, alpha, charlie ];
			expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( expected );

			// Nothing has been sent yet.
			expect( requests ).toHaveLength( 0 );
			expect( readMenuOrders( 'sco_book' )[ delta ] ).toBe( -100 );
			await expect( save ).toBeEnabled();

			const response = page.waitForResponse( ( r ) => r.url().includes( 'admin-ajax.php' ) && r.request().method() === 'POST' );
			await save.click();
			expect( ( await response ).status() ).toBe( 200 );
			expect( requests ).toHaveLength( 1 );

			const notice = page.locator( '#simple-content-order-notice' );
			await expect( notice ).toBeVisible();
			await expect( notice ).toHaveText( 'Order saved.' );
			await expect( notice ).toHaveClass( /notice-success/ );
			await expect( save ).toBeDisabled();

			// The whole list was sent: its first rows got menu_order 0 to 3.
			const stored = readMenuOrders( 'sco_book' );
			expect( expected.map( ( id ) => stored[ id ] ) ).toEqual( [ 0, 1, 2, 3 ] );

			// After a reload the list shows the saved order.
			await page.reload();
			expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( expected );
			await expect( page.locator( '#simple-content-order-notice' ) ).toBeHidden();
			await expect( save ).toBeDisabled();
		} );

		test( 'warns before leaving with unsaved changes, and not once they are saved', async ( { page } ) => {
			const [ alpha, , , delta ] = books;
			await page.goto( BOOKS_URL );

			// No changes: leaving needs no confirmation.
			/** @type {string[]} */
			const dialogs = [];
			page.on( 'dialog', ( dialog ) => {
				dialogs.push( dialog.type() );
				dialog.dismiss();
			} );

			await drag( page, page.locator( `${ ROWS }[data-id="${ delta }"]` ), page.locator( `${ ROWS }[data-id="${ alpha }"]` ), 'before' );

			// Leaving through the Edit link: the browser asks, and staying keeps the changes.
			await page.locator( `${ ROWS }[data-id="${ alpha }"] a.simple-content-order-item-edit` ).click();
			await expect.poll( () => dialogs ).toEqual( [ 'beforeunload' ] );
			await expect( page ).toHaveURL( /page=simple-content-order-reorder-sco_book/ );
			expect( ( await listedIds( page ) ).slice( 0, 2 ) ).toEqual( [ delta, alpha ] );

			// Moving the row back where it was leaves nothing unsaved.
			await drag( page, page.locator( `${ ROWS }[data-id="${ delta }"]` ), page.locator( `${ ROWS }[data-id="${ books[ 2 ] }"]` ), 'after' );
			expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( books );
			await expect( page.getByRole( 'button', { name: 'Save order' } ) ).toBeDisabled();

			// Changed and saved: leaving needs no confirmation.
			await drag( page, page.locator( `${ ROWS }[data-id="${ delta }"]` ), page.locator( `${ ROWS }[data-id="${ alpha }"]` ), 'before' );
			await page.getByRole( 'button', { name: 'Save order' } ).click();
			await expect( page.locator( '#simple-content-order-notice' ) ).toHaveText( 'Order saved.' );
			await page.locator( `${ ROWS }[data-id="${ alpha }"] a.simple-content-order-item-edit` ).click();
			await expect( page ).toHaveURL( new RegExp( `post\\.php\\?post=${ alpha }&action=edit` ) );
			expect( dialogs ).toEqual( [ 'beforeunload' ] );
		} );

		test( 'shows the reason when the order is refused, and keeps the changes', async ( { page } ) => {
			const [ alpha, , , delta ] = books;
			await page.goto( BOOKS_URL );
			// As when the page has been open for longer than a nonce lasts.
			await page.locator( '#simple-content-order-list' ).evaluate( ( list ) => list.setAttribute( 'data-nonce', 'expired' ) );

			await drag( page, page.locator( `${ ROWS }[data-id="${ delta }"]` ), page.locator( `${ ROWS }[data-id="${ alpha }"]` ), 'before' );
			const response = page.waitForResponse( ( r ) => r.url().includes( 'admin-ajax.php' ) && r.request().method() === 'POST' );
			await page.getByRole( 'button', { name: 'Save order' } ).click();
			expect( ( await response ).status() ).toBe( 403 );

			const notice = page.locator( '#simple-content-order-notice' );
			await expect( notice ).toHaveText( 'Your session has expired. Please reload the page.' );
			await expect( notice ).toHaveClass( /notice-error/ );
			expect( ( await listedIds( page ) ).slice( 0, 2 ) ).toEqual( [ delta, alpha ] );
			await expect( page.getByRole( 'button', { name: 'Save order' } ) ).toBeEnabled();
			expect( readMenuOrders( 'sco_book' )[ delta ] ).toBe( -100 );
		} );

		test( 'a failed write answers 500, changes no post and keeps the changes on screen', async ( { page } ) => {
			const [ alpha, bravo, charlie, delta ] = books;
			await page.goto( BOOKS_URL );
			await drag( page, page.locator( `${ ROWS }[data-id="${ delta }"]` ), page.locator( `${ ROWS }[data-id="${ alpha }"]` ), 'before' );

			wpCli( [ 'option', 'update', BREAK_SAVE_OPTION, '1' ] );
			try {
				const response = page.waitForResponse( ( r ) => r.url().includes( 'admin-ajax.php' ) && r.request().method() === 'POST' );
				await page.getByRole( 'button', { name: 'Save order' } ).click();
				expect( ( await response ).status() ).toBe( 500 );
			} finally {
				wpCli( [ 'option', 'delete', BREAK_SAVE_OPTION ] );
			}

			await expect( page.locator( '#simple-content-order-notice' ) ).toHaveText( 'The order could not be saved. Please try again.' );
			expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( [ delta, alpha, bravo, charlie ] );
			const stored = readMenuOrders( 'sco_book' );
			expect( books.map( ( id ) => stored[ id ] ) ).toEqual( [ -400, -300, -200, -100 ] );
			expect( readOption( INITIALIZED_OPTION ) ).toEqual( SORTABLE );
		} );

		test( 'the request checks the nonce and accepts only posts of the post type', async ( { page } ) => {
			const [ alpha, bravo ] = books;
			const post = createPost( 'post', { post_title: 'Not a book', menu_order: 7 } );
			try {
				await page.goto( BOOKS_URL );
				const nonce = await page.locator( '#simple-content-order-list' ).getAttribute( 'data-nonce' );

				/**
				 * Sends a "Save order" request with the admin's cookies.
				 *
				 * @param {Record<string, string>} fields
				 */
				const send = ( fields ) =>
					page.request.post( '/wp-admin/admin-ajax.php', { form: { action: SAVE_ACTION, post_type: 'sco_book', ...fields } } );

				const wrongNonce = await send( { nonce: 'wrong', order: `${ bravo },${ alpha }` } );
				expect( wrongNonce.status() ).toBe( 403 );

				const otherPostType = await send( { post_type: 'post', nonce: String( nonce ), order: `${ post }` } );
				expect( otherPostType.status() ).toBe( 403 );

				const foreign = await send( { nonce: String( nonce ), order: `${ bravo },${ alpha },${ post }` } );
				expect( foreign.status() ).toBe( 400 );
				expect( ( await foreign.json() ).success ).toBe( false );

				const stored = readMenuOrders( 'sco_book' );
				expect( [ stored[ alpha ], stored[ bravo ] ] ).toEqual( [ -400, -300 ] );
				expect( readMenuOrders( 'post' )[ post ] ).toBe( 7 );
			} finally {
				deletePosts( [ post ] );
			}
		} );
	} );

	test.describe( 'with ~1000 posts', () => {
		const COUNT = 1000;
		/** @type {number[]} */
		let ids = [];

		test.beforeAll( () => {
			// Ahead of the site's other Books, in an order no save has written yet.
			ids = JSON.parse(
				wpCli( [
					'eval',
					`$ids = array(); for ( $i = 0; $i < ${ COUNT }; $i++ ) { $ids[] = wp_insert_post( array( 'post_type' => 'sco_book', 'post_status' => 'publish', 'post_title' => 'Bulk drag ' . $i, 'menu_order' => -1000000 + $i ) ); } echo wp_json_encode( $ids );`,
				] )
			);
		} );

		test.afterAll( () => {
			deletePosts( ids );
		} );

		test( 'drag and drop and saving stay fluid', async ( { page } ) => {
			test.setTimeout( 120_000 );
			await page.goto( BOOKS_URL );
			expect( ( await listedIds( page ) ).slice( 0, COUNT ) ).toEqual( ids );
			// Every row is a drag handle, tagged by the quick setup of the list.
			const untagged = await page.locator( ROWS ).evaluateAll( ( items ) => items.filter( ( item ) => ! item.classList.contains( 'ui-sortable-handle' ) ).length );
			expect( untagged ).toBe( 0 );
			expect( await page.locator( ROWS ).count() ).toBeGreaterThanOrEqual( COUNT );

			// Time every pointer event of a drag over the whole list, as the browser handles it.
			await page.evaluate( () => {
				const timings = { down: 0, moves: /** @type {number[]} */ ( [] ), up: 0 };
				/** @type {any} */ ( window ).scoTimings = timings;
				const time = ( /** @type {string} */ type, /** @type {(t: number) => void} */ store ) =>
					document.addEventListener(
						type,
						() => {
							const start = performance.now();
							// Runs after the page's own handlers, once the event has been dispatched.
							setTimeout( () => store( performance.now() - start ), 0 );
						},
						true
					);
				time( 'mousedown', ( t ) => ( timings.down = t ) );
				time( 'mousemove', ( t ) => timings.moves.push( t ) );
				time( 'mouseup', ( t ) => ( timings.up = t ) );
			} );

			const rows = page.locator( ROWS );
			const start = Date.now();
			await drag( page, rows.nth( 0 ), rows.nth( 2 ), 'after' );
			const dragged = Date.now() - start;

			// The first row moved to third place: every row after it gets a new menu_order on save.
			const expected = [ ids[ 1 ], ids[ 2 ], ids[ 0 ], ...ids.slice( 3 ) ];
			expect( ( await listedIds( page ) ).slice( 0, COUNT ) ).toEqual( expected );

			const timings = await page.evaluate( () => /** @type {any} */ ( window ).scoTimings );
			// The move that starts the drag measures every row once; the others only follow the pointer.
			const moves = [ ...timings.moves ].sort( ( a, b ) => b - a );
			const dragStart = moves[ 0 ];
			const otherMoves = moves[ Math.floor( moves.length * 0.1 ) ];

			const saveStart = Date.now();
			const response = page.waitForResponse( ( r ) => r.url().includes( 'admin-ajax.php' ) && r.request().method() === 'POST' );
			await page.getByRole( 'button', { name: 'Save order' } ).click();
			const saveResponse = await response;
			await expect( page.locator( '#simple-content-order-notice' ) ).toHaveText( 'Order saved.' );
			const saved = Date.now() - saveStart;
			const body = await saveResponse.json();

			// eslint-disable-next-line no-console
			console.log(
				`Pagina Ordina with ${ COUNT } rows: ${ JSON.stringify( {
					dragged,
					down: timings.down,
					dragStart,
					otherMovesP90: otherMoves,
					moves: timings.moves.length,
					up: timings.up,
					saved,
					changed: body.data.changed,
				} ) }`
			);

			expect( body.data.changed ).toBeGreaterThanOrEqual( COUNT );
			// Generous bounds for a CI runner; a sluggish page would blow them by far.
			expect( timings.down ).toBeLessThan( 200 );
			expect( dragStart ).toBeLessThan( 500 );
			expect( otherMoves ).toBeLessThan( 50 );
			expect( timings.up ).toBeLessThan( 200 );
			expect( saved ).toBeLessThan( 3000 );

			await page.reload();
			expect( ( await listedIds( page ) ).slice( 0, COUNT ) ).toEqual( expected );
		} );
	} );
} );
