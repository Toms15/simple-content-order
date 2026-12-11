// @ts-check
const { test, expect } = require( '@playwright/test' );
const { runFixtures } = require( './utils/fixtures' );
const { readOptions, restoreOption, restoreOptionsOperations } = require( './utils/options' );
const { createPost, createPostOperation, deletePostsOperation } = require( './utils/posts' );

const OPTION = 'sortline_post_types';
const INITIALIZED_OPTION = 'sortline_initialized_post_types';

// The keyword keeps the site's other posts out of the loop.
const KEYWORD = 'Qloopfixture';
const DATE_ORDER = [ `${ KEYWORD } Alpha`, `${ KEYWORD } Charlie`, `${ KEYWORD } Bravo` ];
const MANUAL_ORDER = [ `${ KEYWORD } Bravo`, `${ KEYWORD } Charlie`, `${ KEYWORD } Alpha` ];
const LOOP_TITLES = '.wp-block-query .wp-block-post-title';
// The help of the toggle, switched off and switched on.
const HELP_OFF = 'Show the content in the manual order set on the Reorder screen, instead of the "Order by" setting.';
const HELP_ON = 'The loop shows the content in the manual order set on the Reorder screen: the "Order by" setting is ignored.';

/**
 * Returns the markup of a Query Loop block that lists post titles.
 *
 * @param {Record<string, any>} query The block's `query` attribute, on top of the defaults.
 * @return {string} Block markup.
 */
function queryLoop( query ) {
	const attributes = {
		queryId: 7,
		query: { perPage: 10, pages: 0, offset: 0, postType: 'post', order: 'desc', orderBy: 'date', search: KEYWORD, inherit: false, ...query },
	};
	return `<!-- wp:query ${ JSON.stringify( attributes ) } --><div class="wp-block-query"><!-- wp:post-template --><!-- wp:post-title /--><!-- /wp:post-template --></div><!-- /wp:query -->`;
}

/**
 * Returns the post titles the editor preview of the Query Loop shows.
 *
 * The post being edited in the loop is rendered twice, as blocks and as a
 * hidden preview: only the visible titles count.
 *
 * @param {import('@playwright/test').Page} page
 * @return {import('@playwright/test').Locator}
 */
function previewTitles( page ) {
	return page.frameLocator( 'iframe[name="editor-canvas"]' ).locator( LOOP_TITLES ).filter( { visible: true } );
}

/**
 * Opens a page in the block editor with its Query Loop block selected and the block settings shown.
 *
 * @param {import('@playwright/test').Page} page
 * @param {number}                          id   Page ID.
 */
async function editQueryLoop( page, id ) {
	await page.goto( `/wp-admin/post.php?post=${ id }&action=edit` );
	await page.waitForFunction( () => window.wp?.data?.select( 'core/block-editor' ).getBlocks().length > 0 );
	await page.evaluate( () => {
		const { dispatch, select } = window.wp.data;
		dispatch( 'core/preferences' ).set( 'core/edit-post', 'welcomeGuide', false );
		const block = select( 'core/block-editor' ).getBlocks().find( ( { name } ) => 'core/query' === name );
		dispatch( 'core/block-editor' ).selectBlock( block.clientId );
		dispatch( 'core/interface' ).enableComplementaryArea( 'core', 'edit-post/block' );
	} );
}

/**
 * Updates the `query` attribute of the selected Query Loop block.
 *
 * @param {import('@playwright/test').Page} page
 * @param {Record<string, any>}             query Keys to change.
 */
async function setQuery( page, query ) {
	await page.evaluate( ( changes ) => {
		const { dispatch, select } = window.wp.data;
		const block = select( 'core/block-editor' ).getSelectedBlock();
		dispatch( 'core/block-editor' ).updateBlockAttributes( block.clientId, { query: { ...block.attributes.query, ...changes } } );
	}, query );
}

/**
 * Returns the `orderBy` of the selected Query Loop block.
 *
 * @param {import('@playwright/test').Page} page
 * @return {Promise<string>}
 */
function selectedOrderBy( page ) {
	return page.evaluate( () => window.wp.data.select( 'core/block-editor' ).getSelectedBlock().attributes.query.orderBy );
}

test.describe( 'Manual order toggle of the Query Loop block', () => {
	/** @type {any} */
	let sortable;
	/** @type {any} */
	let initialized;
	/** @type {number[]} */
	let posts = [];

	test.beforeAll( async () => {
		( { [ OPTION ]: sortable, [ INITIALIZED_OPTION ]: initialized } = await readOptions( [ OPTION, INITIALIZED_OPTION ] ) );
	} );

	test.beforeEach( async () => {
		// Marked as initialized, so enabling Posts doesn't renumber the site's posts.
		[ , , ...posts ] = await runFixtures( [
			...restoreOptionsOperations( [
				[ INITIALIZED_OPTION, [ 'post' ] ],
				[ OPTION, [ 'post' ] ],
			] ),
			// Ordine manuale Bravo, Charlie, Alpha; by date Alpha, Charlie, Bravo.
			createPostOperation( 'post', { post_title: `${ KEYWORD } Alpha`, post_status: 'publish', post_date: '1999-01-30 10:00:00', menu_order: 2 } ),
			createPostOperation( 'post', { post_title: `${ KEYWORD } Bravo`, post_status: 'publish', post_date: '1999-01-10 10:00:00', menu_order: 0 } ),
			createPostOperation( 'post', { post_title: `${ KEYWORD } Charlie`, post_status: 'publish', post_date: '1999-01-20 10:00:00', menu_order: 1 } ),
		] );
	} );

	test.afterEach( async () => {
		await runFixtures( [
			deletePostsOperation( posts ),
			...restoreOptionsOperations( [
				[ OPTION, sortable ],
				[ INITIALIZED_OPTION, initialized ],
			] ),
		] );
	} );

	/**
	 * Creates a published page holding a Query Loop block; deleted with the posts after the test.
	 *
	 * @param {Record<string, any>} query The block's `query` attribute, on top of the defaults.
	 * @return {Promise<number>} Page ID.
	 */
	async function createLoopPage( query ) {
		const id = await createPost( 'page', { post_title: 'Query Loop fixture', post_status: 'publish', post_content: queryLoop( query ) } );
		posts.push( id );
		return id;
	}

	test( 'is off by default and leaves an existing loop in its order', async ( { page } ) => {
		const id = await createLoopPage( {} );

		await page.goto( `/?page_id=${ id }` );
		await expect( page.locator( LOOP_TITLES ) ).toHaveText( DATE_ORDER );

		await editQueryLoop( page, id );
		const toggle = page.getByRole( 'checkbox', { name: 'Manual order' } );
		await expect( toggle ).toBeVisible();
		await expect( toggle ).not.toBeChecked();
		await expect( previewTitles( page ) ).toHaveText( DATE_ORDER );
		expect( await selectedOrderBy( page ) ).toBe( 'date' );
	} );

	test( 'switched on, shows the ordine manuale in the preview and on the front end', async ( { page } ) => {
		const id = await createLoopPage( {} );

		await editQueryLoop( page, id );
		await page.getByRole( 'checkbox', { name: 'Manual order' } ).check();

		await expect( previewTitles( page ) ).toHaveText( MANUAL_ORDER );

		await page.keyboard.press( 'ControlOrMeta+s' );
		await expect
			.poll( () => page.evaluate( () => {
				const editor = window.wp.data.select( 'core/editor' );
				return ! editor.isSavingPost() && ! editor.isEditedPostDirty();
			} ) )
			.toBe( true );

		await page.goto( `/?page_id=${ id }` );
		await expect( page.locator( LOOP_TITLES ) ).toHaveText( MANUAL_ORDER );
	} );

	test( 'switched off, brings the loop back to the date order', async ( { page } ) => {
		const id = await createLoopPage( { orderBy: 'manual' } );

		await editQueryLoop( page, id );
		const toggle = page.getByRole( 'checkbox', { name: 'Manual order' } );
		await expect( toggle ).toBeChecked();
		await toggle.uncheck();

		await expect( previewTitles( page ) ).toHaveText( DATE_ORDER );
		expect( await selectedOrderBy( page ) ).toBe( 'date' );
	} );

	test( 'is hidden, and the date order restored, when the user makes the loop inherit the query', async ( { page } ) => {
		const id = await createLoopPage( { orderBy: 'manual' } );

		await editQueryLoop( page, id );
		await expect( page.getByRole( 'checkbox', { name: 'Manual order' } ) ).toBeChecked();
		await setQuery( page, { inherit: true } );

		await expect( page.getByRole( 'checkbox', { name: 'Manual order' } ) ).toHaveCount( 0 );
		await expect.poll( () => selectedOrderBy( page ) ).toBe( 'date' );
	} );

	test( 'is hidden, and the date order restored, when the user picks a post type that is not ordinabile', async ( { page } ) => {
		const id = await createLoopPage( { orderBy: 'manual' } );

		await editQueryLoop( page, id );
		await expect( page.getByRole( 'checkbox', { name: 'Manual order' } ) ).toBeChecked();
		await setQuery( page, { postType: 'page' } );

		await expect( page.getByRole( 'checkbox', { name: 'Manual order' } ) ).toHaveCount( 0 );
		await expect.poll( () => selectedOrderBy( page ) ).toBe( 'date' );
	} );

	test( 'is hidden for a post type that is not ordinabile', async ( { page } ) => {
		const id = await createLoopPage( { postType: 'page' } );

		await editQueryLoop( page, id );

		await expect( page.getByRole( 'heading', { name: 'Settings' } ).first() ).toBeVisible();
		await expect( page.getByRole( 'checkbox', { name: 'Manual order' } ) ).toHaveCount( 0 );
	} );

	test( 'leaves a saved loop as it is when its post type stopped being ordinabile', async ( { page } ) => {
		const id = await createLoopPage( { orderBy: 'manual' } );
		// Posts stop being ordinabile; Books still are, so the editor script loads.
		// Marked as initialized, so enabling Books doesn't renumber the site's Books.
		await restoreOption( INITIALIZED_OPTION, [ 'post', 'sco_book' ] );
		await restoreOption( OPTION, [ 'sco_book' ] );

		await page.goto( `/?page_id=${ id }` );
		await expect( page.locator( LOOP_TITLES ) ).toHaveText( DATE_ORDER );

		await editQueryLoop( page, id );
		await expect( page.getByRole( 'heading', { name: 'Settings' } ).first() ).toBeVisible();
		await expect( page.getByRole( 'checkbox', { name: 'Manual order' } ) ).toHaveCount( 0 );
		expect( await selectedOrderBy( page ) ).toBe( 'manual' );
		await expect( page.locator( '.components-notice.is-warning' ) ).toContainText( 'The manual order is not available for this post type' );
		await expect( page.locator( '.components-notice.is-warning .components-notice__dismiss' ) ).toHaveCount( 0 );
		// The REST API rejects `manual` for the post type, so the preview lists no posts.
		await expect( previewTitles( page ) ).toHaveCount( 0 );
		expect( await page.evaluate( () => window.wp.data.select( 'core/editor' ).isEditedPostDirty() ) ).toBe( false );
	} );

	test( 'says in its help that "Order by" is ignored only while it is on', async ( { page } ) => {
		const id = await createLoopPage( {} );

		await editQueryLoop( page, id );
		const toggle = page.getByRole( 'checkbox', { name: 'Manual order' } );
		await expect( toggle ).not.toBeChecked();
		await expect( toggle ).toHaveAccessibleDescription( HELP_OFF );

		await toggle.check();
		await expect( toggle ).toHaveAccessibleDescription( HELP_ON );

		await toggle.uncheck();
		await expect( toggle ).toHaveAccessibleDescription( HELP_OFF );
	} );

	test( 'shows its "Order by is ignored" help on a loop saved with the manual order', async ( { page } ) => {
		const id = await createLoopPage( { orderBy: 'manual' } );

		await editQueryLoop( page, id );
		const toggle = page.getByRole( 'checkbox', { name: 'Manual order' } );
		await expect( toggle ).toBeChecked();
		await expect( toggle ).toHaveAccessibleDescription( HELP_ON );
	} );

	test( 'switches off when another "Order by" option is picked', async ( { page } ) => {
		const id = await createLoopPage( { orderBy: 'manual' } );

		await editQueryLoop( page, id );
		const toggle = page.getByRole( 'checkbox', { name: 'Manual order' } );
		await expect( toggle ).toBeChecked();
		await setQuery( page, { orderBy: 'title', order: 'asc' } );

		await expect( toggle ).not.toBeChecked();
		await expect( toggle ).toHaveAccessibleDescription( HELP_OFF );
		await expect( previewTitles( page ) ).toHaveText( [ `${ KEYWORD } Alpha`, `${ KEYWORD } Bravo`, `${ KEYWORD } Charlie` ] );
	} );
} );

