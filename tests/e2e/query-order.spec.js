// @ts-check
const { test, expect } = require( '@playwright/test' );
const { readOption, restoreOption } = require( './utils/options' );
const { createPost, deletePosts } = require( './utils/posts' );

const OPTION = 'sortline_post_types';
const INITIALIZED_OPTION = 'sortline_initialized_post_types';

// The month filter keeps the site's other Books out of the list without setting an orderby.
const BOOKS_LIST_URL = '/wp-admin/edit.php?post_type=sco_book&m=199901';
const TITLES = '#the-list tr .row-title';

test.describe( 'Ordine manuale in the admin list', () => {
	/** @type {any} */
	let sortable;
	/** @type {any} */
	let initialized;
	/** @type {number[]} */
	let books = [];

	test.beforeAll( async () => {
		sortable = await readOption( OPTION );
		initialized = await readOption( INITIALIZED_OPTION );
	} );

	test.beforeEach( async () => {
		// Marked as initialized, so enabling Books doesn't renumber the site's Books.
		await restoreOption( INITIALIZED_OPTION, [ 'sco_book' ] );
		await restoreOption( OPTION, [ 'sco_book' ] );

		// Ordine manuale Bravo, Charlie, Alpha; by date Alpha, Charlie, Bravo.
		books = [
			await createPost( 'sco_book', { post_title: 'Query Alpha', post_status: 'publish', post_date: '1999-01-30 10:00:00', menu_order: 2 } ),
			await createPost( 'sco_book', { post_title: 'Query Bravo', post_status: 'publish', post_date: '1999-01-10 10:00:00', menu_order: 0 } ),
			await createPost( 'sco_book', { post_title: 'Query Charlie', post_status: 'publish', post_date: '1999-01-20 10:00:00', menu_order: 1 } ),
		];
	} );

	test.afterEach( async () => {
		await deletePosts( books );
		await restoreOption( OPTION, sortable );
		await restoreOption( INITIALIZED_OPTION, initialized );
	} );

	test( 'lists a post type ordinabile in the ordine manuale', async ( { page } ) => {
		await page.goto( BOOKS_LIST_URL );

		await expect( page.locator( TITLES ) ).toHaveText( [ 'Query Bravo', 'Query Charlie', 'Query Alpha' ] );
	} );

	test( 'keeps the sort of a clicked column', async ( { page } ) => {
		await page.goto( BOOKS_LIST_URL );
		await page.locator( 'thead th#title a' ).click();

		await expect( page ).toHaveURL( /orderby=title/ );
		await expect( page.locator( TITLES ) ).toHaveText( [ 'Query Alpha', 'Query Bravo', 'Query Charlie' ] );
	} );

	test( 'lists a post type that is not ordinabile by date', async ( { page } ) => {
		await restoreOption( OPTION, [] );
		await page.goto( BOOKS_LIST_URL );

		await expect( page.locator( TITLES ) ).toHaveText( [ 'Query Alpha', 'Query Charlie', 'Query Bravo' ] );
	} );
} );
