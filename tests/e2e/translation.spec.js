// @ts-check
const path = require( 'node:path' );
const fs = require( 'node:fs' );
const { execFileSync } = require( 'node:child_process' );
const { test, expect } = require( '@playwright/test' );
const { runFixture, runFixtures } = require( './utils/fixtures' );
const { readOptions, restoreOptions, restoreOptionsOperations } = require( './utils/options' );
const { createPosts, deletePostsOperation, readMenuOrders, restoreMenuOrdersOperation } = require( './utils/posts' );
const { readPoEntries, entryKey } = require( './utils/po' );

const ROOT = path.resolve( __dirname, '../..' );
const POT = path.join( ROOT, 'languages/sortline.pot' );
const PO = path.join( ROOT, 'languages/sortline-it_IT.po' );
// Inside the plugin folder, so the wp-env container can write it; git-ignored and left out of the .pot.
const FRESH_POT = 'artifacts/i18n/sortline.pot';

const OPTION = 'sortline_post_types';
const INITIALIZED_OPTION = 'sortline_initialized_post_types';
const SORTABLE = [ 'post', 'sco_book', 'sco_issue', 'sco_note' ];

const SETTINGS_URL = '/wp-admin/tools.php?page=sortline';
const BOOKS_URL = '/wp-admin/edit.php?post_type=sco_book&page=sortline-reorder-sco_book';
const ROWS = '#sortline-list > li.sortline-item';
const TITLES = [ 'Libro Alfa', 'Libro Beta' ];

test.describe( 'Translation', () => {
	test( 'the bundled .pot lists every string of the source', () => {
		const fresh = path.join( ROOT, FRESH_POT );
		fs.rmSync( fresh, { force: true } );
		execFileSync( 'bash', [ 'bin/i18n.sh', 'pot', FRESH_POT ], { cwd: ROOT, stdio: [ 'ignore', 'pipe', 'pipe' ] } );

		try {
			const expected = readPoEntries( fresh ).map( entryKey ).sort();
			expect( expected.length ).toBeGreaterThan( 0 );
			expect( readPoEntries( POT ).map( entryKey ).sort() ).toEqual( expected );
		} finally {
			fs.rmSync( fresh, { force: true } );
		}
	} );

	test.describe( 'with the site in Italian', () => {
		/** @type {any} */
		let sortable;
		/** @type {any} */
		let initialized;
		/** @type {string|null} */
		let locale;
		/** @type {Record<string, number>} */
		let menuOrders;
		/** @type {number[]} */
		let books = [];

		test.beforeAll( async () => {
			( { [ OPTION ]: sortable, [ INITIALIZED_OPTION ]: initialized } = await readOptions( [ OPTION, INITIALIZED_OPTION ] ) );
		} );

		test.beforeEach( async () => {
			await restoreOptions( [
				[ INITIALIZED_OPTION, SORTABLE ],
				[ OPTION, SORTABLE ],
			] );
			// The admin's own language, which the admin screens and admin-ajax.php follow.
			locale = await runFixture( 'read_user_meta', { login: 'admin', key: 'locale' } );
			await runFixture( 'restore_user_meta', { login: 'admin', key: 'locale', value: 'it_IT' } );
			menuOrders = await readMenuOrders( 'sco_book' );
			books = await createPosts(
				'sco_book',
				TITLES.map( ( title, index ) => ( { post_title: title, post_status: 'publish', menu_order: -200 + index * 100 } ) )
			);
		} );

		test.afterEach( async () => {
			await runFixtures( [
				deletePostsOperation( books ),
				restoreMenuOrdersOperation( menuOrders ),
				// An empty locale is the same as none: the site's language.
				{ op: 'restore_user_meta', login: 'admin', key: 'locale', value: locale || null },
				...restoreOptionsOperations( [
					[ OPTION, sortable ],
					[ INITIALIZED_OPTION, initialized ],
				] ),
			] );
		} );

		/**
		 * Fails if the plugin shows any of its strings in English. Strings whose
		 * Italian is the same as the English (the plugin name, "ID: %d"…) are skipped.
		 *
		 * @param {string} text Text shown by the page, accessible names included.
		 */
		function expectNoEnglishStrings( text ) {
			const english = readPoEntries( PO ).filter( ( entry ) => entry.strings[ 0 ] !== entry.id );
			expect( english.length ).toBeGreaterThan( 0 );
			for ( const entry of english ) {
				const pattern = entry.id
					.split( /%(?:\d+\$)?[sd]/ )
					.map( ( part ) => part.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' ) )
					.join( '.+?' );
				expect( text, `"${ entry.id }" is shown in English` ).not.toMatch( new RegExp( pattern ) );
			}
		}

		/**
		 * Text of the plugin's screen and of its admin menu entries, screen-reader
		 * text included. The rest of the admin stays in English: the test site has
		 * no Italian language pack for WordPress itself.
		 *
		 * @param {import('@playwright/test').Page} page
		 * @return {Promise<string>}
		 */
		function shownText( page ) {
			return page.evaluate( () =>
				Array.from( document.querySelectorAll( '.wrap, #adminmenu a[href*="sortline"]' ), ( element ) => element.textContent ?? '' ).join( '\n' )
			);
		}

		test( 'the Impostazioni di ordinamento screen is in Italian', async ( { page } ) => {
			await page.goto( SETTINGS_URL );

			await expect( page.locator( '#menu-tools .wp-submenu a[href="tools.php?page=sortline"]' ) ).toHaveText( 'Ordine contenuti' );
			await expect( page.locator( '.wrap h1' ) ).toHaveText( 'Impostazioni di ordinamento' );
			await expect( page.locator( '.form-table th' ) ).toHaveText( 'Post type ordinabili' );
			await expect( page.locator( '#sortline-post-types legend' ) ).toHaveText( 'Post type ordinabili' );
			await expect( page.locator( '#sortline-post-types .description' ) ).toHaveText(
				'Scegli i post type i cui contenuti vuoi disporre in un ordine manuale.'
			);
			expectNoEnglishStrings( await shownText( page ) );
		} );

		test( 'the Pagina Ordina is in Italian, its script messages included', async ( { page } ) => {
			const [ alfa, beta ] = books;
			await page.goto( BOOKS_URL );

			await expect( page.locator( '#adminmenu a[href="edit.php?post_type=sco_book&page=sortline-reorder-sco_book"]' ) ).toHaveText( 'Ordina' );
			await expect( page.locator( '#sortline-title' ) ).toHaveText( 'Ordina Books' );
			await expect( page.locator( '.wrap > p.description' ) ).toHaveText(
				"Trascina gli elementi, o spostali con i pulsanti freccia, nell'ordine che preferisci, poi salva l'ordine."
			);
			await expect( page.locator( '.sortline-sidebar' ).getByRole( 'heading' ) ).toHaveText( 'Ordine' );
			const row = page.locator( `${ ROWS }[data-id="${ beta }"]` );
			await expect( row.getByRole( 'link', { name: `Modifica “${ TITLES[ 1 ] }”`, exact: true } ) ).toHaveCount( 1 );
			await expect( row.getByRole( 'button', { name: `Sposta “${ TITLES[ 1 ] }” in giù`, exact: true } ) ).toHaveCount( 1 );
			await expect( row.getByRole( 'button', { name: `Sposta “${ TITLES[ 1 ] }” in cima`, exact: true } ) ).toHaveAttribute( 'title', `Sposta “${ TITLES[ 1 ] }” in cima` );
			await expect( row.getByRole( 'button', { name: `Sposta “${ TITLES[ 1 ] }” in fondo`, exact: true } ) ).toHaveAttribute( 'title', `Sposta “${ TITLES[ 1 ] }” in fondo` );
			expectNoEnglishStrings( await shownText( page ) );

			// The script's own strings: the announcement of a move…
			await page.evaluate( () => {
				const w = /** @type {any} */ ( window );
				w.scoSpoken = [];
				const a11y = w.wp.a11y;
				w.wp.a11y = { ...a11y, speak: ( /** @type {string} */ message ) => w.scoSpoken.push( message ) };
			} );
			await row.getByRole( 'button', { name: `Sposta “${ TITLES[ 1 ] }” in su`, exact: true } ).click();
			await expect( page.locator( ROWS ).first() ).toHaveAttribute( 'data-id', String( beta ) );
			expect( await page.evaluate( () => /** @type {any} */ ( window ).scoSpoken ) ).toContain(
				`Spostato in posizione 1 di ${ await page.locator( ROWS ).count() }.`
			);

			// …and the message for a failed request that gives no reason.
			const save = page.getByRole( 'button', { name: 'Salva ordine', exact: true } );
			const notice = page.locator( '#sortline-notice' );
			await page.route( '**/wp-admin/admin-ajax.php', ( route ) => route.fulfill( { status: 500, body: '' } ) );
			await save.click();
			await expect( notice ).toHaveText( "Non è stato possibile salvare l'ordine. Riprova." );
			await page.unroute( '**/wp-admin/admin-ajax.php' );

			// The message of a save comes from the server, in Italian too.
			await save.click();
			await expect( notice ).toHaveText( 'Ordine salvato.' );
			const saved = await readMenuOrders( 'sco_book' );
			expect( saved[ beta ] ).toBeLessThan( saved[ alfa ] );

			// "Reset order" and what it announces, in Italian: whichever order the list is in now…
			const restored = 'Ordine ripristinato per data di pubblicazione. Salva per confermarlo.';
			const already = "L'ordine è già per data di pubblicazione.";
			const lastSpoken = async () => ( await page.evaluate( () => /** @type {any} */ ( window ).scoSpoken ) ).at( -1 );
			const reset = page.getByRole( 'button', { name: 'Ripristina ordine', exact: true } );
			await reset.click();
			expect( [ restored, already ] ).toContain( await lastSpoken() );
			// …out of that order once its first row moves down: reset…
			await page.locator( ROWS ).first().locator( '.sortline-move-down' ).click();
			await reset.click();
			expect( await lastSpoken() ).toBe( restored );
			// …and already in it.
			await reset.click();
			expect( await lastSpoken() ).toBe( already );
		} );
	} );
} );
