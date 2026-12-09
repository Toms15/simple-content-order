// @ts-check
const { test, expect } = require( '@playwright/test' );
const { wpCli } = require( './utils/wp-cli' );
const { readOption, restoreOption } = require( './utils/options' );
const { createPost, deletePosts } = require( './utils/posts' );

const OPTION = 'simple_content_order_post_types';
const INITIALIZED_OPTION = 'simple_content_order_initialized_post_types';
const PAUSES_OPTION = 'simple_content_order_paused_post_types';
const SORTABLE = [ 'post', 'sco_book', 'sco_issue', 'sco_note' ];

const BOOKS_URL = '/wp-admin/edit.php?post_type=sco_book&page=simple-content-order-reorder-sco_book';

/**
 * Makes the given post types ordinabili without initializing their ordine manuale,
 * so the site's posts keep their menu_order.
 *
 * @param {string[]} postTypes
 */
function setSortable( postTypes ) {
	// Restoring the options after each test takes the post types out and starts a pausa
	// dell'ordinamento: dropped, so the Books created as fixtures meanwhile are not moved first.
	restoreOption( PAUSES_OPTION, null );
	restoreOption( INITIALIZED_OPTION, SORTABLE );
	restoreOption( OPTION, postTypes );
}

/**
 * Creates a Book with WP-CLI.
 *
 * @param {Record<string, string|number>} fields Post fields, e.g. post_title.
 * @return {number} Post ID.
 */
function createBook( fields ) {
	return createPost( 'sco_book', fields );
}

/**
 * Returns the links of the submenu that holds the given link, in menu order.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string}                          href Href of a link in the submenu.
 * @return {Promise<Array<{text: string, href: string}>>}
 */
async function submenuOf( page, href ) {
	return page.locator( `#adminmenu .wp-submenu a[href="${ href }"]` ).evaluate( ( link ) =>
		Array.from( link.closest( '.wp-submenu' )?.querySelectorAll( 'li:not(.wp-submenu-head) > a' ) ?? [] ).map( ( a ) => ( {
			text: a.textContent?.trim() ?? '',
			href: a.getAttribute( 'href' ) ?? '',
		} ) )
	);
}

/**
 * Logs in with the given user, in a page that starts logged out.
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

test.describe( 'Pagina Ordina', () => {
	/** @type {any} */
	let sortable;
	/** @type {any} */
	let initialized;
	/** @type {any} */
	let pauses;

	test.beforeAll( () => {
		sortable = readOption( OPTION );
		initialized = readOption( INITIALIZED_OPTION );
		pauses = readOption( PAUSES_OPTION );
	} );

	test.beforeEach( () => {
		setSortable( SORTABLE );
	} );

	test.afterEach( () => {
		restoreOption( OPTION, sortable );
		restoreOption( INITIALIZED_OPTION, initialized );
		restoreOption( PAUSES_OPTION, pauses );
	} );

	test( 'adds "Reorder" right after "All items" in the post type menu', async ( { page } ) => {
		await page.goto( '/wp-admin/' );

		const posts = await submenuOf( page, 'edit.php' );
		const allPosts = posts.findIndex( ( item ) => item.href === 'edit.php' );
		expect( posts[ allPosts + 1 ] ).toEqual( { text: 'Reorder', href: 'edit.php?page=simple-content-order-reorder-post' } );

		const books = await submenuOf( page, 'edit.php?post_type=sco_book' );
		const allBooks = books.findIndex( ( item ) => item.href === 'edit.php?post_type=sco_book' );
		expect( books[ allBooks + 1 ] ).toEqual( {
			text: 'Reorder',
			href: 'edit.php?post_type=sco_book&page=simple-content-order-reorder-sco_book',
		} );
		expect( books.filter( ( item ) => item.text === 'Reorder' ) ).toHaveLength( 1 );

		await page.locator( '#menu-posts-sco_book > a' ).hover();
		await page.locator( '#menu-posts-sco_book .wp-submenu a', { hasText: 'Reorder' } ).click();
		await expect( page ).toHaveURL( /edit\.php\?post_type=sco_book&page=simple-content-order-reorder-sco_book$/ );
		await expect( page.locator( '.wrap h1' ) ).toHaveText( 'Reorder Books' );
		await expect( page.locator( '#menu-posts-sco_book' ) ).toHaveClass( /wp-has-current-submenu/ );
		await expect( page.locator( '#menu-posts-sco_book .wp-submenu li.current a' ) ).toHaveText( 'Reorder' );
	} );

	test( 'adds "Reorder" next to "All items" inside another plugin menu', async ( { page } ) => {
		await page.goto( '/wp-admin/' );

		const items = await submenuOf( page, 'edit.php?post_type=sco_issue' );
		expect( items.map( ( item ) => item.text ) ).toEqual( [ 'Issues', 'Reorder', 'Fixture settings' ] );
		expect( items[ 1 ].href ).toBe( 'admin.php?page=simple-content-order-reorder-sco_issue' );

		await page.goto( '/wp-admin/admin.php?page=simple-content-order-reorder-sco_issue' );
		await expect( page.locator( '.wrap h1' ) ).toHaveText( 'Reorder Issues' );
		await expect( page.locator( '#toplevel_page_sco-fixture-plugin' ) ).toHaveClass( /wp-has-current-submenu/ );
		await expect( page.locator( '#toplevel_page_sco-fixture-plugin .wp-submenu li.current a' ) ).toHaveText( 'Reorder' );
	} );

	test( 'loads its stylesheet and script only on the Pagina Ordina', async ( { page } ) => {
		const STYLESHEET = 'link#simple-content-order-reorder-css';
		const SCRIPT = 'script#simple-content-order-reorder-js';

		await page.goto( BOOKS_URL );
		await expect( page.locator( STYLESHEET ) ).toHaveCount( 1 );
		await expect( page.locator( STYLESHEET ) ).toHaveAttribute( 'href', /\/simple-content-order\/assets\/css\/reorder\.css\?ver=\d+\.\d+\.\d+$/ );
		await expect( page.locator( SCRIPT ) ).toHaveCount( 1 );
		await expect( page.locator( SCRIPT ) ).toHaveAttribute( 'src', /\/simple-content-order\/assets\/js\/reorder\.js\?ver=\d+\.\d+\.\d+$/ );
		// Its dependencies come from WordPress itself.
		await expect( page.locator( 'script#jquery-ui-sortable-js' ) ).toHaveAttribute( 'src', /\/wp-includes\/js\/jquery\/ui\/sortable(\.min)?\.js/ );
		await expect( page.locator( 'script[src]:not([src*="/wp-includes/"]):not([src*="/wp-admin/"])' ) ).toHaveCount( 1 );

		for ( const url of [ '/wp-admin/', '/wp-admin/edit.php', '/wp-admin/edit.php?post_type=sco_book', '/wp-admin/tools.php?page=simple-content-order' ] ) {
			await page.goto( url );
			await expect( page.locator( STYLESHEET ), url ).toHaveCount( 0 );
			await expect( page.locator( SCRIPT ), url ).toHaveCount( 0 );
		}
	} );

	test( 'adds no entry for a post type without a menu or not ordinabile', async ( { page } ) => {
		setSortable( [ 'post', 'sco_note' ] );
		await page.goto( '/wp-admin/' );

		await expect( page.locator( '#adminmenu a[href*="simple-content-order-reorder-sco_note"]' ) ).toHaveCount( 0 );
		await expect( page.locator( '#adminmenu a[href*="simple-content-order-reorder-sco_book"]' ) ).toHaveCount( 0 );
		await expect( page.locator( '#adminmenu a[href*="simple-content-order-reorder-sco_issue"]' ) ).toHaveCount( 0 );
		await expect( page.locator( '#adminmenu a', { hasText: /^Reorder$/ } ) ).toHaveCount( 1 );

		// Nor a page behind the URL: WordPress refuses it, with 403 before 7.2 and 404 since.
		const response = await page.goto( BOOKS_URL );
		expect( [ 403, 404 ] ).toContain( response?.status() );
		await expect( page.locator( '#simple-content-order-list' ) ).toHaveCount( 0 );
	} );

	test.describe( 'list', () => {
		/** @type {Record<string, number>} */
		let books = {};

		test.beforeEach( () => {
			// menu_order puts them in an order that is neither by date nor by title.
			books = {
				draft: createBook( { post_title: 'List draft', post_status: 'draft', menu_order: -300 } ),
				published: createBook( { post_title: 'List published', post_status: 'publish', menu_order: -400 } ),
				untitled: createBook( { post_title: '', post_status: 'publish', menu_order: -250 } ),
				pending: createBook( { post_title: 'List pending', post_status: 'pending', menu_order: -200 } ),
				private: createBook( { post_title: 'List private', post_status: 'private', menu_order: -100 } ),
				future: createBook( { post_title: 'List future', post_status: 'future', post_date: '2035-01-01 10:00:00', menu_order: -50 } ),
				trashed: createBook( { post_title: 'List trashed', post_status: 'trash', menu_order: -350 } ),
				autoDraft: createBook( { post_title: 'List auto-draft', post_status: 'auto-draft', menu_order: -150 } ),
			};
		} );

		test.afterEach( () => {
			deletePosts( Object.values( books ) );
		} );

		test( 'shows every post but trash and auto-draft in the ordine manuale, with title, status, ID and Edit link', async ( {
			page,
		} ) => {
			await page.goto( BOOKS_URL );

			const list = page.locator( 'ol#simple-content-order-list' );
			// The list is named by the page heading.
			await expect( page.getByRole( 'list', { name: 'Reorder Books' } ) ).toHaveAttribute( 'id', 'simple-content-order-list' );
			await expect( list ).toHaveAttribute( 'aria-labelledby', 'simple-content-order-title' );
			await expect( page.locator( 'h1#simple-content-order-title' ) ).toHaveText( 'Reorder Books' );
			const ids = ( await list.locator( '> li.simple-content-order-item' ).evaluateAll( ( items ) =>
				items.map( ( item ) => Number( item.getAttribute( 'data-id' ) ) )
			) ).filter( ( id ) => Object.values( books ).includes( id ) );
			expect( ids ).toEqual( [ books.published, books.draft, books.untitled, books.pending, books.private, books.future ] );

			const expected = [
				[ books.published, 'List published', 'Published' ],
				[ books.draft, 'List draft', 'Draft' ],
				[ books.untitled, '(no title)', 'Published' ],
				[ books.pending, 'List pending', 'Pending' ],
				[ books.private, 'List private', 'Private' ],
				[ books.future, 'List future', 'Scheduled' ],
			];
			for ( const [ id, title, status ] of expected ) {
				const row = list.locator( `> li[data-id="${ id }"]` );
				await expect( row.locator( '.simple-content-order-item-title' ) ).toHaveText( String( title ) );
				await expect( row.locator( '.simple-content-order-status' ) ).toHaveText( String( status ) );
				await expect( row.locator( '.simple-content-order-item-id' ) ).toHaveText( `ID: ${ id }` );

				const edit = row.getByRole( 'link', { name: `Edit “${ title }”` } );
				await expect( edit ).toHaveAttribute( 'href', new RegExp( `/wp-admin/post\\.php\\?post=${ id }&action=edit$` ) );
			}

			// No pagination and no form: the order is saved with a button.
			await expect( page.locator( '.tablenav-pages, .pagination-links' ) ).toHaveCount( 0 );
			await expect( page.locator( '.wrap form' ) ).toHaveCount( 0 );

			// The Edit link opens the post.
			await list.locator( `> li[data-id="${ books.draft }"] a.simple-content-order-item-edit` ).click();
			await expect( page ).toHaveURL( new RegExp( `post\\.php\\?post=${ books.draft }&action=edit` ) );
		} );
	} );

	test.describe( 'with ~1000 posts', () => {
		const COUNT = 1000;
		// One of them, well below the first screen, has a title that wraps over several lines.
		const LONG = 600;
		/** @type {number[]} */
		let ids = [];

		test.beforeAll( () => {
			ids = JSON.parse(
				wpCli( [
					'eval',
					`$ids = array(); for ( $i = 0; $i < ${ COUNT }; $i++ ) { $ids[] = wp_insert_post( array( 'post_type' => 'sco_book', 'post_status' => 'publish', 'post_title' => ( ${ LONG } === $i ? str_repeat( 'A book with a title long enough to wrap ', 12 ) : 'Bulk book ' ) . $i, 'menu_order' => 1000000 + $i ) ); } global $wpdb; foreach ( $ids as $i => $id ) { $wpdb->update( $wpdb->posts, array( 'menu_order' => 1000000 + $i ), array( 'ID' => $id ) ); clean_post_cache( $id ); } echo wp_json_encode( $ids );`,
				] )
			);
		} );

		test.afterAll( () => {
			deletePosts( ids );
		} );

		test( 'lists all of them on one page and stays fluid', async ( { page } ) => {
			test.setTimeout( 120_000 );

			const start = Date.now();
			const response = await page.goto( BOOKS_URL, { waitUntil: 'load' } );
			const loaded = Date.now() - start;
			expect( response?.status() ).toBe( 200 );

			const rows = page.locator( '#simple-content-order-list > li.simple-content-order-item' );
			const listed = await rows.evaluateAll( ( items ) => items.map( ( item ) => Number( item.getAttribute( 'data-id' ) ) ) );
			// All of them, after the site's other Books, in the ordine manuale.
			expect( listed.slice( -COUNT ) ).toEqual( ids );

			const timing = await page.evaluate( () => {
				const nav = /** @type {PerformanceNavigationTiming} */ ( performance.getEntriesByType( 'navigation' )[ 0 ] );
				// Time a full style and layout pass over the list, then a scroll to its end.
				const list = /** @type {HTMLElement} */ ( document.getElementById( 'simple-content-order-list' ) );
				const t0 = performance.now();
				list.style.maxWidth = '720px';
				void list.offsetHeight;
				const layout = performance.now() - t0;
				const t1 = performance.now();
				list.lastElementChild?.scrollIntoView();
				void document.documentElement.scrollTop;
				const scroll = performance.now() - t1;
				return {
					server: nav.responseStart - nav.requestStart,
					domContentLoaded: nav.domContentLoadedEventEnd - nav.startTime,
					layout,
					scroll,
					bytes: nav.transferSize,
				};
			} );
			// eslint-disable-next-line no-console
			console.log( `Pagina Ordina with ${ listed.length } rows: ${ JSON.stringify( { loaded, ...timing } ) }` );

			// Generous bounds for a CI runner; a sluggish page would blow them by far.
			expect( timing.server ).toBeLessThan( 3000 );
			expect( timing.domContentLoaded ).toBeLessThan( 5000 );
			expect( timing.layout ).toBeLessThan( 200 );
			expect( timing.scroll ).toBeLessThan( 200 );
			await expect( rows.last() ).toBeInViewport();

			// Compact rows: the second line holds small buttons, so 1000 rows stay a list one can scroll through.
			const sizes = await rows.last().evaluate( ( row ) => ( {
				row: row.getBoundingClientRect().height,
				buttons: Array.from( row.querySelectorAll( '.simple-content-order-item-move button' ), ( button ) => {
					const box = button.getBoundingClientRect();
					return [ box.width, box.height ];
				} ),
			} ) );
			expect( sizes.buttons ).toHaveLength( 4 );
			for ( const [ width, height ] of sizes.buttons ) {
				expect( width ).toBeLessThanOrEqual( 30 );
				expect( height ).toBeLessThanOrEqual( 24 );
			}
			expect( sizes.row ).toBeLessThanOrEqual( 60 );
		} );

		for ( const [ label, loaded, width, whileDragging ] of /** @type {[string, number, number, boolean][]} */ ( [
			[ '1280px wide', 1280, 1280, false ],
			[ '600px wide', 600, 600, false ],
			[ 'loaded 1280px wide, then 600px', 1280, 600, false ],
			[ 'loaded 1280px wide, then 600px while a row is dragged', 1280, 600, true ],
		] ) ) {
			test( `rows out of view keep their real height, a long title included, ${ label }`, async ( { page } ) => {
				test.setTimeout( 120_000 );
				await page.setViewportSize( { width: loaded, height: 800 } );
				await page.goto( BOOKS_URL );
				const list = page.locator( '#simple-content-order-list' );
				// The script lets every row be laid out once before the ones out of view are skipped.
				await expect( list ).toHaveClass( /simple-content-order-list-measured/ );
				const longRow = page.locator( `#simple-content-order-item-${ ids[ LONG ] }` );
				if ( width !== loaded ) {
					// Shown once at the first width, so the browser remembers its size then, and out of view again.
					const nextFrames = () => page.evaluate( () => new Promise( ( resolve ) => requestAnimationFrame( () => requestAnimationFrame( resolve ) ) ) );
					await longRow.scrollIntoViewIfNeeded();
					await page.locator( `#simple-content-order-item-${ ids[ LONG + 1 ] }` ).scrollIntoViewIfNeeded();
					await nextFrames();
					await page.evaluate( () => window.scrollTo( 0, 0 ) );
					await nextFrames();
					// The narrower list wraps the long title over more lines: the row out of view grows once measured again.
					const height = await longRow.evaluate( ( row ) => row.getBoundingClientRect().height );
					if ( whileDragging ) {
						// The list gets narrower while the first row is held (as when the admin menu is folded):
						// the rows are measured again once it is dropped.
						const title = page.locator( '#simple-content-order-list > li .simple-content-order-item-title' ).first();
						const box = /** @type {{ x: number, y: number, height: number }} */ ( await title.boundingBox() );
						await page.mouse.move( box.x + 5, box.y + box.height / 2 );
						await page.mouse.down();
						await page.mouse.move( box.x + 5, box.y + box.height / 2 + 8, { steps: 2 } );
						await expect( page.locator( '#simple-content-order-list > .ui-sortable-helper' ) ).toHaveCount( 1 );
						await list.evaluate( ( element, max ) => ( /** @type {HTMLElement} */ ( element ).style.maxWidth = `${ max }px` ), width - 200 );
						await page.mouse.move( box.x + 5, box.y + box.height / 2, { steps: 2 } );
						// Past the wait after which a resizing is taken as over, the row still held.
						await page.waitForTimeout( 500 );
						// Measured as the row is dropped, not only after the next change of the list: read right
						// after jQuery UI handles the mouseup on the document, before any timer can run.
						await longRow.evaluate( ( row ) =>
							window.addEventListener(
								'mouseup',
								() => ( /** @type {any} */ ( window ).scoDroppedHeight = row.getBoundingClientRect().height ),
								{ once: true }
							)
						);
						await page.mouse.up();
						expect( await page.evaluate( () => /** @type {any} */ ( window ).scoDroppedHeight ) ).toBeGreaterThan( height );
						await expect( page.locator( '#simple-content-order-list > .ui-sortable-helper' ) ).toHaveCount( 0 );
					} else {
						await page.setViewportSize( { width, height: 800 } );
					}
					await expect.poll( () => longRow.evaluate( ( row ) => row.getBoundingClientRect().height ) ).toBeGreaterThan( height );
				}

				/**
				 * Reads where a row sits in the list and how tall it is.
				 *
				 * @param {number} id Post ID.
				 */
				const place = ( id ) =>
					page.locator( `#simple-content-order-item-${ id }` ).evaluate( ( row ) => {
						const listTop = /** @type {HTMLElement} */ ( row.parentElement ).getBoundingClientRect().top;
						const box = row.getBoundingClientRect();
						return { top: box.top - listTop, height: box.height };
					} );

				// Out of view: the sizes the sortable list works with while dragging.
				const long = ids[ LONG ];
				const after = ids[ LONG + 1 ];
				const last = ids[ COUNT - 1 ];
				const before = { long: await place( long ), after: await place( after ), last: await place( last ) };

				// In view, laid out for real.
				await page.locator( `#simple-content-order-item-${ long }` ).scrollIntoViewIfNeeded();
				await page.evaluate( () => new Promise( ( resolve ) => requestAnimationFrame( () => requestAnimationFrame( resolve ) ) ) );
				const shown = await place( long );
				const shownAfter = await place( after );
				await page.locator( `#simple-content-order-item-${ last }` ).scrollIntoViewIfNeeded();
				await page.evaluate( () => new Promise( ( resolve ) => requestAnimationFrame( () => requestAnimationFrame( resolve ) ) ) );
				const shownLast = await place( last );

				// The long title wraps, so its row is taller than the others.
				expect( shown.height ).toBeGreaterThan( shownAfter.height + 10 );
				// Nothing moves once in view: where a row is dropped is where it shows.
				expect( before.long ).toEqual( shown );
				expect( before.after ).toEqual( shownAfter );
				expect( before.last ).toEqual( shownLast );
			} );
		}
	} );
} );

test.describe( 'Pagina Ordina for other roles', () => {
	const USERS = {
		editor: [ 'sco_e2e_reorder_editor', 'sco-e2e-reorder-editor-password' ],
		author: [ 'sco_e2e_reorder_author', 'sco-e2e-reorder-author-password' ],
	};

	/** @type {any} */
	let sortable;
	/** @type {any} */
	let initialized;
	/** @type {any} */
	let pauses;

	/**
	 * Deletes the test users, if a previous interrupted run left them behind.
	 */
	function deleteUsers() {
		for ( const [ user ] of Object.values( USERS ) ) {
			try {
				wpCli( [ 'user', 'delete', user, '--yes' ] );
			} catch {
				// The user does not exist.
			}
		}
	}

	test.beforeAll( () => {
		sortable = readOption( OPTION );
		initialized = readOption( INITIALIZED_OPTION );
		pauses = readOption( PAUSES_OPTION );
		setSortable( SORTABLE );
		deleteUsers();
		for ( const [ role, [ user, password ] ] of Object.entries( USERS ) ) {
			wpCli( [ 'user', 'create', user, `${ user }@example.org`, `--role=${ role }`, `--user_pass=${ password }` ] );
		}
	} );

	test.afterAll( () => {
		deleteUsers();
		restoreOption( OPTION, sortable );
		restoreOption( INITIALIZED_OPTION, initialized );
		restoreOption( PAUSES_OPTION, pauses );
	} );

	test.use( { storageState: { cookies: [], origins: [] } } );

	test( 'an editor, who can edit others\' posts, gets the entry and the page', async ( { page } ) => {
		await logIn( page, ...USERS.editor );

		await expect( page.locator( '#adminmenu a[href="edit.php?post_type=sco_book&page=simple-content-order-reorder-sco_book"]' ) ).toHaveCount( 1 );

		const response = await page.goto( BOOKS_URL );
		expect( response?.status() ).toBe( 200 );
		await expect( page.locator( '.wrap h1' ) ).toHaveText( 'Reorder Books' );
	} );

	test( 'an author, who cannot edit others\' posts, gets neither', async ( { page } ) => {
		await logIn( page, ...USERS.author );

		await expect( page.locator( '#adminmenu a[href*="page=simple-content-order-reorder-"]' ) ).toHaveCount( 0 );

		for ( const url of [ BOOKS_URL, '/wp-admin/edit.php?page=simple-content-order-reorder-post' ] ) {
			const response = await page.goto( url );
			expect( response?.status(), url ).toBe( 403 );
			await expect( page.locator( 'body' ) ).toContainText( 'Sorry, you are not allowed to access this page.' );
			await expect( page.locator( '#simple-content-order-list' ) ).toHaveCount( 0 );
		}
	} );
} );
