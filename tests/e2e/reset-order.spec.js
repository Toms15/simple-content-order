// @ts-check
const { test, expect } = require( '@playwright/test' );
const { readOption, restoreOption } = require( './utils/options' );
const { createPost, deletePosts, readMenuOrders, restoreMenuOrders, setMenuOrder } = require( './utils/posts' );
const { wpCli } = require( './utils/wp-cli' );

const OPTION = 'simple_content_order_post_types';
const INITIALIZED_OPTION = 'simple_content_order_initialized_post_types';
const SORTABLE = [ 'post', 'sco_book', 'sco_issue', 'sco_note' ];

const BOOKS_URL = '/wp-admin/edit.php?post_type=sco_book&page=simple-content-order-reorder-sco_book';

const ROWS = '#simple-content-order-list > li.simple-content-order-item';
const SAVE_ACTION = 'simple-content-order-save-order';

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
 * Reads, from the database, the Books the Pagina Ordina lists in the order of
 * the first enabling: publication date, newest first, then highest ID first.
 *
 * @return {number[]} Post IDs, first to last.
 */
function booksByDate() {
	return JSON.parse(
		wpCli( [
			'eval',
			"echo wp_json_encode( array_map( 'intval', get_posts( array( 'post_type' => 'sco_book', 'post_status' => array_values( array_diff( get_post_stati(), array( 'trash', 'auto-draft' ) ) ), 'posts_per_page' => -1, 'orderby' => array( 'date' => 'DESC', 'ID' => 'DESC' ), 'fields' => 'ids' ) ) ) );",
		] )
	);
}

/**
 * Creates Books whose ordine manuale is the reverse of their publication date,
 * first in the list ahead of the site's other Books. Two of them share the
 * same moment, so only their ID tells them apart.
 *
 * @return {number[]} Post IDs, in the ordine manuale.
 */
function createScrambledBooks() {
	const dates = [ '2001-01-01 09:00:00', '2002-02-02 09:00:00', '2003-03-03 09:00:00', '2003-03-03 09:00:00' ];
	return dates.map( ( date, index ) =>
		createPost( 'sco_book', {
			post_title: `Reset ${ [ 'Alpha', 'Bravo', 'Charlie', 'Delta' ][ index ] }`,
			post_status: index === 1 ? 'draft' : 'publish',
			post_date: date,
			menu_order: -400 + index * 100,
		} )
	);
}

/**
 * Logs in with a username and password.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string}                          user
 * @param {string}                          password
 */
async function logIn( page, user, password ) {
	await page.goto( '/wp-login.php' );
	await expect( page.locator( '#user_login' ) ).toBeFocused();
	await page.locator( '#user_login' ).fill( user );
	await page.locator( '#user_pass' ).fill( password );
	await page.locator( '#wp-submit' ).click();
	await expect( page.locator( '#wpadminbar' ) ).toBeVisible();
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

/**
 * Returns the "Reset order" button.
 *
 * @param {import('@playwright/test').Page} page
 */
function resetButton( page ) {
	return page.getByRole( 'button', { name: 'Reset order', exact: true } );
}

/**
 * Returns the "Save order" button.
 *
 * @param {import('@playwright/test').Page} page
 */
function saveButton( page ) {
	return page.getByRole( 'button', { name: 'Save order', exact: true } );
}

test.describe( 'Pagina Ordina: "Reset order"', () => {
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
		books = [];
	} );

	test.afterEach( () => {
		deletePosts( books );
		restoreMenuOrders( menuOrders );
		restoreOption( OPTION, sortable );
		restoreOption( INITIALIZED_OPTION, initialized );
	} );

	test( 'sits next to "Save order" as a secondary button, enabled', async ( { page } ) => {
		books = [ createPost( 'sco_book', { post_title: 'Reset Lone', post_status: 'publish' } ) ];
		await page.goto( BOOKS_URL );

		const reset = resetButton( page );
		await expect( reset ).toBeVisible();
		await expect( reset ).toBeEnabled();
		await expect( reset ).toHaveClass( /\bbutton\b/ );
		await expect( reset ).not.toHaveClass( /\bbutton-primary\b/ );

		// Right after "Save order", in the same bar.
		const next = await saveButton( page ).evaluate( ( save ) => save.nextElementSibling?.id );
		expect( next ).toBe( 'simple-content-order-reset' );
		const saveBox = /** @type {{ x: number, y: number, width: number, height: number }} */ ( await saveButton( page ).boundingBox() );
		const resetBox = /** @type {{ x: number, y: number, width: number, height: number }} */ ( await reset.boundingBox() );
		expect( Math.abs( resetBox.y - saveBox.y ) ).toBeLessThan( 4 );
		expect( resetBox.x ).toBeGreaterThan( saveBox.x + saveBox.width );
		expect( resetBox.x - ( saveBox.x + saveBox.width ) ).toBeLessThan( 24 );
	} );

	test( 'reorders the list by publication date, newest first, then highest ID first, only in the page', async ( { page } ) => {
		books = createScrambledBooks();
		const [ alpha, bravo, charlie, delta ] = books;
		/** @type {string[]} */
		const requests = [];
		page.on( 'request', ( request ) => {
			if ( request.url().includes( 'admin-ajax.php' ) ) {
				requests.push( request.postData() ?? '' );
			}
		} );

		await page.goto( BOOKS_URL );
		expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( books );
		const stored = readMenuOrders( 'sco_book' );

		await resetButton( page ).click();

		// The same rule as the first enabling, over every listed Book.
		const expected = booksByDate();
		expect( await listedIds( page ) ).toEqual( expected );
		// Delta and Charlie share the moment: the higher ID first. Bravo, a draft, by its date too.
		expect( expected.filter( ( id ) => books.includes( id ) ) ).toEqual( [ delta, charlie, bravo, alpha ] );

		// Nothing sent, nothing stored.
		expect( requests.filter( ( body ) => body.includes( SAVE_ACTION ) ) ).toHaveLength( 0 );
		expect( readMenuOrders( 'sco_book' ) ).toEqual( stored );

		// Every row carries what the rule needs.
		const dates = await page.locator( ROWS ).evaluateAll( ( items ) => items.map( ( item ) => item.getAttribute( 'data-date' ) ) );
		expect( dates.every( ( date ) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test( date ?? '' ) ) ).toBe( true );
	} );

	test( 'asks nothing, moves the disabled buttons to the new ends and enables "Save order" only if the order changed', async ( { page } ) => {
		books = createScrambledBooks();
		const [ alpha ] = books;
		/** @type {string[]} */
		const dialogs = [];
		page.on( 'dialog', ( dialog ) => {
			dialogs.push( dialog.type() );
			dialog.dismiss();
		} );

		await page.goto( BOOKS_URL );
		await expect( saveButton( page ) ).toBeDisabled();

		await resetButton( page ).click();
		const expected = booksByDate();
		expect( await listedIds( page ) ).toEqual( expected );
		expect( dialogs ).toEqual( [] );
		await expect( saveButton( page ) ).toBeEnabled();

		// Only the first row can't go up and only the last can't go down.
		const states = await page.locator( ROWS ).evaluateAll( ( items ) =>
			items.map( ( item ) =>
				[ 'top', 'up', 'down', 'bottom' ].map(
					( which ) => /** @type {HTMLButtonElement} */ ( item.querySelector( `.simple-content-order-move-${ which }` ) ).disabled
				)
			)
		);
		const count = states.length;
		expect( count ).toBeGreaterThan( 1 );
		expect( states[ 0 ] ).toEqual( [ true, true, false, false ] );
		expect( states[ count - 1 ] ).toEqual( [ false, false, true, true ] );
		expect( states.slice( 1, -1 ).every( ( row ) => row.every( ( disabled ) => ! disabled ) ) ).toBe( true );

		// Unsaved: leaving asks first, and staying keeps the reset order.
		await page.locator( `${ ROWS }[data-id="${ alpha }"] a.simple-content-order-item-edit` ).click();
		await expect.poll( () => dialogs ).toEqual( [ 'beforeunload' ] );
		await expect( page ).toHaveURL( /page=simple-content-order-reorder-sco_book/ );
		expect( await listedIds( page ) ).toEqual( expected );

		// Undone by not saving: leaving without saving, the list is as stored again.
		page.removeAllListeners( 'dialog' );
		page.on( 'dialog', ( dialog ) => dialog.accept() );
		await page.goto( BOOKS_URL );
		expect( ( await listedIds( page ) ).slice( 0, 4 ) ).toEqual( books );
	} );

	test( 'announces what it did and keeps the focus on the button', async ( { page } ) => {
		books = createScrambledBooks();
		await page.goto( BOOKS_URL );
		await recordAnnouncements( page );

		// From the keyboard.
		const reset = resetButton( page );
		await reset.focus();
		await page.keyboard.press( 'Enter' );
		expect( await listedIds( page ) ).toEqual( booksByDate() );
		await expect( reset ).toBeFocused();
		expect( await announcements( page ) ).toEqual( [ 'Order reset to publication date. Save to confirm it.' ] );
		await expect( page.locator( '#a11y-speak-polite' ) ).toContainText( 'Order reset to publication date. Save to confirm it.' );

		// Again: already in that order, nothing changes.
		const before = await listedIds( page );
		await page.keyboard.press( 'Space' );
		expect( await listedIds( page ) ).toEqual( before );
		await expect( reset ).toBeFocused();
		expect( await announcements( page ) ).toEqual( [
			'Order reset to publication date. Save to confirm it.',
			'The order is already by publication date.',
		] );
	} );

	test( 'is saved by "Save order" as any other order: positions from 0, state checked', async ( { page } ) => {
		books = createScrambledBooks();
		/** @type {URLSearchParams[]} */
		const saves = [];
		page.on( 'request', ( request ) => {
			const body = request.postData() ?? '';
			if ( request.url().includes( 'admin-ajax.php' ) && body.includes( SAVE_ACTION ) ) {
				saves.push( new URLSearchParams( body ) );
			}
		} );

		await page.goto( BOOKS_URL );
		const state = await page.locator( '#simple-content-order-list' ).getAttribute( 'data-state' );
		await resetButton( page ).click();
		const expected = booksByDate();
		await saveButton( page ).click();
		await expect( page.locator( '#simple-content-order-notice' ) ).toHaveText( 'Order saved.' );
		await expect( saveButton( page ) ).toBeDisabled();

		// The one save request there is, with the order shown and the state the page opened with.
		expect( saves ).toHaveLength( 1 );
		expect( saves[ 0 ].get( 'action' ) ).toBe( SAVE_ACTION );
		expect( saves[ 0 ].get( 'order' ) ).toBe( expected.join( ',' ) );
		expect( saves[ 0 ].get( 'state' ) ).toBe( state );

		const stored = readMenuOrders( 'sco_book' );
		expect( expected.map( ( id ) => stored[ id ] ) ).toEqual( expected.map( ( id, index ) => index ) );

		await page.goto( BOOKS_URL );
		expect( await listedIds( page ) ).toEqual( expected );
	} );

	test( 'is refused at save time if the order changed since the page was opened', async ( { page } ) => {
		books = createScrambledBooks();
		const [ alpha ] = books;
		await page.goto( BOOKS_URL );

		// Someone else changes the order meanwhile.
		setMenuOrder( alpha, 7 );
		const stored = readMenuOrders( 'sco_book' );

		await resetButton( page ).click();
		const response = page.waitForResponse( ( res ) => res.url().includes( 'admin-ajax.php' ) );
		await saveButton( page ).click();
		expect( ( await response ).status() ).toBe( 409 );
		await expect( page.locator( '#simple-content-order-notice' ) ).toContainText( 'The order has changed since this page was opened.' );
		await expect( saveButton( page ) ).toBeDisabled();
		expect( readMenuOrders( 'sco_book' ) ).toEqual( stored );

		// The way back stays: "Reset order" still works on the page.
		await expect( resetButton( page ) ).toBeEnabled();
	} );

	test( 'leaves the trashed posts, which the list does not show, untouched', async ( { page } ) => {
		books = createScrambledBooks();
		// Newer than every other Book: by publication date it would come first, were it listed.
		const trashed = createPost( 'sco_book', { post_title: 'Reset Trashed', post_status: 'publish', post_date: '2099-01-01 09:00:00', menu_order: 42 } );
		books.push( trashed );
		wpCli( [ 'eval', `wp_trash_post( ${ trashed } );` ] );

		await page.goto( BOOKS_URL );
		await expect( page.locator( `${ ROWS }[data-id="${ trashed }"]` ) ).toHaveCount( 0 );
		await resetButton( page ).click();
		expect( await listedIds( page ) ).not.toContain( trashed );
		await saveButton( page ).click();
		await expect( page.locator( '#simple-content-order-notice' ) ).toHaveText( 'Order saved.' );

		expect( readMenuOrders( 'sco_book' )[ trashed ] ).toBe( 42 );
		expect( wpCli( [ 'post', 'get', String( trashed ), '--field=post_status' ] ) ).toBe( 'trash' );
	} );

	test( 'with the list already in that order, changes nothing and leaves "Save order" off', async ( { page } ) => {
		books = createScrambledBooks();
		await page.goto( BOOKS_URL );
		// Reset and saved: the stored order is now the one by publication date.
		await resetButton( page ).click();
		await saveButton( page ).click();
		await expect( page.locator( '#simple-content-order-notice' ) ).toHaveText( 'Order saved.' );

		await page.goto( BOOKS_URL );
		const before = await listedIds( page );
		await expect( saveButton( page ) ).toBeDisabled();
		await resetButton( page ).click();
		expect( await listedIds( page ) ).toEqual( before );
		await expect( saveButton( page ) ).toBeDisabled();
	} );
} );

test.describe( 'Pagina Ordina: "Reset order" for other roles', () => {
	const EDITOR = [ 'sco_e2e_reset_editor', 'sco-e2e-reset-editor-password' ];

	/** @type {any} */
	let sortable;
	/** @type {any} */
	let initialized;
	/** @type {number[]} */
	let books = [];

	/**
	 * Deletes the test user, if a previous interrupted run left it behind.
	 */
	function deleteUser() {
		try {
			wpCli( [ 'user', 'delete', EDITOR[ 0 ], '--yes' ] );
		} catch {
			// The user does not exist.
		}
	}

	test.beforeAll( () => {
		sortable = readOption( OPTION );
		initialized = readOption( INITIALIZED_OPTION );
		restoreOption( INITIALIZED_OPTION, SORTABLE );
		restoreOption( OPTION, SORTABLE );
		deleteUser();
		wpCli( [ 'user', 'create', EDITOR[ 0 ], `${ EDITOR[ 0 ] }@example.org`, '--role=editor', `--user_pass=${ EDITOR[ 1 ] }` ] );
		books = [ createPost( 'sco_book', { post_title: 'Reset Editor', post_status: 'publish' } ) ];
	} );

	test.afterAll( () => {
		deletePosts( books );
		deleteUser();
		restoreOption( OPTION, sortable );
		restoreOption( INITIALIZED_OPTION, initialized );
	} );

	test.use( { storageState: { cookies: [], origins: [] } } );

	test( 'an editor, who may open the Pagina Ordina, gets it enabled too', async ( { page } ) => {
		await logIn( page, EDITOR[ 0 ], EDITOR[ 1 ] );
		await page.goto( BOOKS_URL );
		await expect( page.locator( ROWS ).first() ).toBeVisible();
		await expect( resetButton( page ) ).toBeVisible();
		await expect( resetButton( page ) ).toBeEnabled();
	} );
} );
