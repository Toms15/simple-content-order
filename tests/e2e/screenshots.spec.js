// @ts-check
const fs = require( 'node:fs' );
const path = require( 'node:path' );
const { test, expect } = require( '@playwright/test' );
const { runFixtures } = require( './utils/fixtures' );
const { readMenuOrdersOperation } = require( './utils/posts' );

/**
 * Takes the WordPress.org screenshots, one per caption of readme.txt's
 * `== Screenshots ==` section, named `screenshot-<n>.png` as WordPress.org expects.
 *
 * `npm run screenshots` writes them to `.wordpress-org/`, the folder of the plugin's
 * WordPress.org assets; a plain test run writes them to `test-results/` and leaves the
 * committed ones alone.
 *
 * The data is prepared and removed through the fixtures endpoint. While the screenshots
 * are taken the fixtures mu-plugin swaps the test post types for Projects and Team
 * members, so the site looks like a real one; the posts, options and editor preferences
 * the run touches are put back, and the last check compares them with what was there.
 */
const ROOT = path.resolve( __dirname, '../..' );
const OUTPUT_DIR = path.resolve( ROOT, process.env.SORTLINE_SCREENSHOTS_DIR || 'test-results/wordpress-org' );

const SCREENSHOT_OPTION = 'sortline_fixtures_screenshots';
const OPTIONS = [ 'sortline_post_types', 'sortline_initialized_post_types', 'sortline_paused_post_types', SCREENSHOT_OPTION, 'blogname' ];
// Every post type the run could reach, the test ones and those of the screenshots.
const POST_TYPES = [ 'post', 'page', 'sco_book', 'sco_chapter', 'sco_issue', 'sco_note', 'project', 'team_member' ];
// Where the block editor keeps the admin's preferences, such as the open sidebar.
const PREFERENCES = { login: 'admin', key: 'wp_persisted_preferences' };

const PROJECTS = [
	[ 'Harbour Street Café rebrand', 'publish' ],
	[ 'Northfield Library wayfinding', 'publish' ],
	[ 'Alpine Trail Running Club website', 'draft' ],
	[ 'Riverside Bakery packaging', 'publish' ],
	[ 'City Museum annual report', 'pending' ],
	[ 'Greenline bike share app', 'publish' ],
	[ 'Olive & Thyme restaurant menus', 'private' ],
	[ 'Lakeside Music Festival posters', 'future' ],
	[ 'Copperfield Architects portfolio', 'publish' ],
	[ 'Willow Dental clinic signage', 'draft' ],
	[ 'Brightwater Yoga studio identity', 'publish' ],
	[ 'Meadow Farm market stall', 'pending' ],
	[ 'Summit Outdoor gear catalogue', 'publish' ],
	[ 'Old Town walking tour map', 'future' ],
	[ 'Kestrel Coffee Roasters labels', 'draft' ],
];

const REORDER_URL = '/wp-admin/edit.php?post_type=project&page=sortline-reorder-project';
const ROWS = '#sortline-list > li.sortline-item';

/**
 * Reads everything the run could change: the options, the menu_order of every post
 * (which also lists the posts) and the admin's editor preferences.
 *
 * @return {Promise<any>}
 */
async function readState() {
	const results = await runFixtures( [
		...OPTIONS.map( ( name ) => ( { op: 'read_option', name } ) ),
		...POST_TYPES.map( readMenuOrdersOperation ),
		{ op: 'read_user_meta', ...PREFERENCES },
	] );
	return {
		options: Object.fromEntries( OPTIONS.map( ( name, index ) => [ name, results[ index ] ] ) ),
		menuOrders: Object.fromEntries( POST_TYPES.map( ( type, index ) => [ type, results[ OPTIONS.length + index ] ] ) ),
		preferences: results[ results.length - 1 ],
	};
}

/**
 * Returns the markup of a Query Loop block listing Projects in the ordine manuale.
 *
 * @return {string}
 */
function queryLoop() {
	const attributes = {
		queryId: 1,
		query: { perPage: 6, pages: 0, offset: 0, postType: 'project', order: 'desc', orderBy: 'manual', inherit: false },
	};
	return [
		`<!-- wp:query ${ JSON.stringify( attributes ) } --><div class="wp-block-query">`,
		'<!-- wp:post-template --><!-- wp:post-title {"isLink":true} /--><!-- /wp:post-template -->',
		'</div><!-- /wp:query -->',
	].join( '' );
}

/**
 * Saves a screenshot of the window, down to the bottom of an element when one is given.
 *
 * @param {import('@playwright/test').Page}    page
 * @param {number}                             number Screenshot number, from 1.
 * @param {import('@playwright/test').Locator} [end]  Element the screenshot ends below.
 */
async function shoot( page, number, end ) {
	const viewport = /** @type {{ width: number, height: number }} */ ( page.viewportSize() );
	let height = viewport.height;
	if ( end ) {
		const box = await end.boundingBox();
		expect( box, 'the element to show is visible' ).toBeTruthy();
		height = Math.min( viewport.height, Math.ceil( /** @type {any} */ ( box ).y + /** @type {any} */ ( box ).height + 24 ) );
		// Down to the end of the admin menu item the cut would split in two.
		const items = await page.locator( '#adminmenu > li' ).evaluateAll( ( elements ) =>
			elements.map( ( element ) => {
				const { top, bottom } = element.getBoundingClientRect();
				return { top, bottom };
			} )
		);
		const split = items.find( ( { top, bottom } ) => top < height && bottom > height );
		if ( split ) {
			height = Math.min( viewport.height, Math.ceil( split.bottom ) );
		}
	}
	const file = path.join( OUTPUT_DIR, `screenshot-${ number }.png` );
	await page.screenshot( { path: file, clip: { x: 0, y: 0, width: viewport.width, height }, animations: 'disabled', caret: 'hide' } );
	expect( fs.statSync( file ).size ).toBeGreaterThan( 0 );
}

/**
 * The captions of readme.txt's Screenshots section, in order.
 *
 * @return {string[]}
 */
function captions() {
	const readme = fs.readFileSync( path.join( ROOT, 'readme.txt' ), 'utf8' );
	const section = readme.match( /^== Screenshots ==\n([\s\S]*?)(?=^== )/m );
	return section ? [ ...section[ 1 ].matchAll( /^(\d+)\. (.+)$/gm ) ].map( ( match ) => match[ 2 ] ) : [];
}

test.describe( 'WordPress.org screenshots', () => {
	test.use( { viewport: { width: 1280, height: 800 } } );

	/** @type {any} */
	let before;
	/** @type {number[]} */
	let posts = [];
	/** @type {number} */
	let loopPage = 0;

	test.beforeAll( async () => {
		before = await readState();
		fs.mkdirSync( OUTPUT_DIR, { recursive: true } );

		// A request of its own: Projects are registered from the next request on, and only
		// a registered post type can be saved as ordinabile.
		await runFixtures( [
			{ op: 'restore_option', name: SCREENSHOT_OPTION, value: 1 },
			// The admin bar shows it.
			{ op: 'restore_option', name: 'blogname', value: 'Fieldnote Studio' },
		] );

		const year = new Date().getFullYear();
		const results = await runFixtures( [
			// Marked as initialized first, so enabling Projects doesn't renumber them.
			{ op: 'restore_option', name: 'sortline_initialized_post_types', value: [ 'project' ] },
			{ op: 'restore_option', name: 'sortline_post_types', value: [ 'project' ] },
			...PROJECTS.map( ( [ title, status ], index ) => ( {
				op: 'create_post',
				post_type: 'project',
				fields: {
					post_title: title,
					post_status: status,
					post_content: 'A project of the studio.',
					post_date: 'future' === status ? `${ year + 1 }-0${ index % 9 + 1 }-15 09:00:00` : `${ year - 1 }-${ String( index % 12 + 1 ).padStart( 2, '0' ) }-10 09:00:00`,
				},
				menu_order: index,
			} ) ),
			{
				op: 'create_post',
				post_type: 'page',
				fields: { post_title: 'Our work', post_status: 'publish', post_content: queryLoop() },
			},
		] );
		posts = results.slice( 2 );
		loopPage = posts[ posts.length - 1 ];
	} );

	test.afterAll( async () => {
		// beforeAll failed before reading the site: there is nothing to put back.
		if ( ! before ) {
			return;
		}
		// The test post types come back first, so the original settings can be saved again.
		await runFixtures( [
			{ op: 'delete_posts', ids: posts },
			{ op: 'restore_option', name: SCREENSHOT_OPTION, value: before.options[ SCREENSHOT_OPTION ] },
			{ op: 'restore_option', name: 'blogname', value: before.options.blogname },
		] );
		await runFixtures( [
			// The pauses last: putting the settings back records some.
			...[ 'sortline_post_types', 'sortline_initialized_post_types', 'sortline_paused_post_types' ].map( ( name ) => ( {
				op: 'restore_option',
				name,
				value: before.options[ name ],
			} ) ),
			{ op: 'restore_user_meta', ...PREFERENCES, value: before.preferences },
		] );

		expect( await readState(), 'the run leaves the site as it found it' ).toEqual( before );
	} );

	test( 'readme.txt has a caption for each of the four screenshots', () => {
		expect( captions() ).toHaveLength( 4 );
	} );

	test( 'screenshot 1: the Pagina Ordina with its sidebar and content in several statuses', async ( { page } ) => {
		await page.goto( REORDER_URL );
		await expect( page.locator( ROWS ) ).toHaveCount( PROJECTS.length );
		await expect( page.locator( '.sortline-sidebar' ) ).toBeVisible();
		for ( const status of [ 'Draft', 'Pending', 'Private', 'Scheduled' ] ) {
			await expect( page.locator( '.sortline-status', { hasText: status } ).first() ).toBeVisible();
		}

		await shoot( page, 1 );
	} );

	test( 'screenshot 2: an item being dragged', async ( { page } ) => {
		await page.goto( REORDER_URL );
		const rows = page.locator( ROWS );
		const source = rows.nth( 5 ).locator( '.sortline-item-title' );
		const target = rows.nth( 1 );

		const from = /** @type {any} */ ( await source.boundingBox() );
		const x = from.x + 10;
		await page.mouse.move( x, from.y + from.height / 2 );
		await page.mouse.down();
		await page.mouse.move( x, from.y + from.height / 2 - 6, { steps: 2 } );
		const to = /** @type {any} */ ( await target.boundingBox() );
		await page.mouse.move( x + 40, to.y + to.height * 0.6, { steps: 10 } );

		// The row follows the pointer and a placeholder marks where it will land.
		await expect( page.locator( '#sortline-list > .ui-sortable-helper' ) ).toHaveCount( 1 );
		await expect( page.locator( '#sortline-list > .ui-sortable-placeholder' ) ).toHaveCount( 1 );

		await shoot( page, 2 );
		// Dropped but never saved: the stored order stays as it is.
		await page.mouse.up();
	} );

	test( 'screenshot 3: the Impostazioni di ordinamento', async ( { page } ) => {
		await page.goto( '/wp-admin/tools.php?page=sortline' );
		await expect( page.getByRole( 'checkbox', { name: 'Projects' } ) ).toBeChecked();
		await expect( page.getByRole( 'checkbox', { name: 'Team members' } ) ).not.toBeChecked();

		await shoot( page, 3, page.locator( '#submit' ) );
	} );

	test( 'screenshot 4: the Manual order toggle of the Query Loop block', async ( { page } ) => {
		// WordPress.org shows the WordPress the plugin is tested up to, and the framing below
		// scrolls to the Display panel of its Query Loop settings, which older versions do not
		// have. On an older WordPress (the CI job on the minimum) it is skipped; the toggle
		// itself is checked there by tests/e2e/query-loop.spec.js.
		const home = await ( await page.request.get( '/' ) ).text();
		const running = home.match( /<meta name="generator" content="WordPress ([\d.]+)"/ )?.[ 1 ];
		expect( running ).toBeTruthy();
		const readme = fs.readFileSync( path.join( ROOT, 'readme.txt' ), 'utf8' );
		const testedUpTo = readme.match( /^Tested up to:[ \t]*(\S+)/m )?.[ 1 ];
		const [ major, minor ] = String( running ).split( '.' ).map( Number );
		const [ testedMajor, testedMinor ] = String( testedUpTo ).split( '.' ).map( Number );
		test.skip( major * 100 + minor < testedMajor * 100 + testedMinor, `The WordPress.org screenshots frame WordPress ${ testedUpTo }, not ${ running }.` );
		await page.goto( `/wp-admin/post.php?post=${ loopPage }&action=edit` );
		await page.waitForFunction( () => window.wp?.data?.select( 'core/block-editor' ).getBlocks().length > 0 );
		await page.evaluate( () => {
			const { dispatch, select } = window.wp.data;
			dispatch( 'core/preferences' ).set( 'core/edit-post', 'welcomeGuide', false );
			const block = select( 'core/block-editor' ).getBlocks().find( ( { name } ) => 'core/query' === name );
			dispatch( 'core/block-editor' ).selectBlock( block.clientId );
			dispatch( 'core/interface' ).enableComplementaryArea( 'core', 'edit-post/block' );
		} );

		const toggle = page.getByRole( 'checkbox', { name: 'Manual order' } );
		await expect( toggle ).toBeChecked();
		await expect( toggle ).toHaveAccessibleDescription( 'The loop shows the content in the manual order set on the Reorder screen: the "Order by" setting is ignored.' );
		// The block settings start at the Display panel: the core "Order by" field above it
		// keeps its own value while the toggle is on, and would contradict it.
		const orderBy = page.getByRole( 'combobox', { name: 'Order by' } );
		await page.locator( '.block-editor-block-inspector' ).getByRole( 'heading', { name: 'Display', exact: true } ).evaluate( ( heading ) => {
			let area = heading.parentElement;
			while ( area && ! ( area.scrollHeight > area.clientHeight && /auto|scroll/.test( getComputedStyle( area ).overflowY ) ) ) {
				area = area.parentElement;
			}
			if ( ! area ) {
				throw new Error( 'The block settings do not scroll.' );
			}
			// Blank room below the last panel, so Display can scroll up to the top.
			area.style.paddingBottom = `${ area.clientHeight }px`;
			const panel = heading.closest( '.components-tools-panel, .components-panel__body' ) || heading;
			// Right below the tabs, which stay at the top of the sidebar.
			const tabs = area.querySelector( '[role="tablist"]' );
			const top = tabs ? tabs.getBoundingClientRect().bottom : area.getBoundingClientRect().top;
			area.scrollTop += panel.getBoundingClientRect().top - top;
		} );
		// Hidden above the sidebar's tabs, which cover what scrolls under them.
		const tabs = /** @type {any} */ ( await page.locator( '.editor-sidebar [role="tablist"]' ).first().boundingBox() );
		const field = /** @type {any} */ ( await orderBy.boundingBox() );
		expect( field.y + field.height ).toBeLessThanOrEqual( tabs.y + tabs.height );
		await expect( toggle ).toBeInViewport( { ratio: 1 } );
		await expect( page.locator( '.block-editor-block-inspector' ).getByRole( 'heading', { name: 'Display', exact: true } ) ).toBeInViewport( { ratio: 1 } );
		const titles = page.frameLocator( 'iframe[name="editor-canvas"]' ).locator( '.wp-block-query .wp-block-post-title' ).filter( { visible: true } );
		await expect( titles ).toHaveText( PROJECTS.filter( ( [ , status ] ) => 'publish' === status ).slice( 0, 6 ).map( ( [ title ] ) => title ) );
		await page.mouse.move( 0, 0 );

		await shoot( page, 4 );
	} );
} );
