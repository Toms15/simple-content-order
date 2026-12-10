// @ts-check
const { test, expect } = require( '@playwright/test' );
const { readOption, restoreOption } = require( './utils/options' );
const { wpCli } = require( './utils/wp-cli' );
const { deletePosts } = require( './utils/posts' );

const OPTION = 'simple_content_order_post_types';
const INITIALIZED_OPTION = 'simple_content_order_initialized_post_types';
const SORTABLE = [ 'post', 'sco_book', 'sco_issue', 'sco_note' ];

const BOOKS_URL = '/wp-admin/edit.php?post_type=sco_book&page=simple-content-order-reorder-sco_book';
const ROWS = '#simple-content-order-list > li.simple-content-order-item';
// Enough rows for the list to scroll well past the first screen.
const COUNT = 40;

/**
 * Bounding box of an element, read in the page.
 *
 * @param {import('@playwright/test').Locator} locator
 * @return {Promise<{top: number, right: number, bottom: number, left: number, width: number, height: number}>}
 */
function box( locator ) {
	return locator.evaluate( ( element ) => {
		const { top, right, bottom, left, width, height } = element.getBoundingClientRect();
		return { top, right, bottom, left, width, height };
	} );
}

/**
 * Scrolls the page far down the list and waits for the layout to settle.
 *
 * @param {import('@playwright/test').Page} page
 */
async function scrollDown( page ) {
	await page.locator( ROWS ).nth( COUNT - 5 ).scrollIntoViewIfNeeded();
	await page.evaluate( () => new Promise( ( resolve ) => requestAnimationFrame( () => requestAnimationFrame( resolve ) ) ) );
	expect( await page.evaluate( () => window.scrollY ) ).toBeGreaterThan( 600 );
}

/**
 * Shows a message in the notice, as a save does.
 *
 * @param {import('@playwright/test').Page} page
 */
function showNotice( page ) {
	return page.evaluate( () => {
		const notice = /** @type {HTMLElement} */ ( document.getElementById( 'simple-content-order-notice' ) );
		notice.classList.add( 'notice-success' );
		/** @type {HTMLElement} */ ( notice.firstElementChild ).textContent = 'Order saved.';
		notice.hidden = false;
	} );
}

test.describe( 'Pagina Ordina: layout', () => {
	/** @type {any} */
	let sortable;
	/** @type {any} */
	let initialized;
	/** @type {number[]} */
	let books = [];

	test.beforeAll( () => {
		sortable = readOption( OPTION );
		initialized = readOption( INITIALIZED_OPTION );
		restoreOption( INITIALIZED_OPTION, SORTABLE );
		restoreOption( OPTION, SORTABLE );
		// First in the list, ahead of the site's other Books; in one go, as WP-CLI is slow to start.
		books = JSON.parse(
			wpCli( [
				'eval',
				`global $wpdb; $ids = array(); for ( $i = 0; $i < ${ COUNT }; $i++ ) { $id = wp_insert_post( array( 'post_type' => 'sco_book', 'post_status' => 'publish', 'post_title' => 'Layout book ' . $i ) ); $wpdb->update( $wpdb->posts, array( 'menu_order' => -10000 + $i ), array( 'ID' => $id ) ); clean_post_cache( $id ); $ids[] = $id; } echo wp_json_encode( $ids );`,
			] )
		);
	} );

	test.afterAll( () => {
		deletePosts( books );
		books = [];
		restoreOption( OPTION, sortable );
		restoreOption( INITIALIZED_OPTION, initialized );
	} );

	test.describe( 'the rows', () => {
		test( 'are separate white cards with a 1px border, 2px apart on the grey of the page', async ( { page } ) => {
			await page.goto( BOOKS_URL );
			const list = page.locator( '#simple-content-order-list' );

			// No box around the whole list any more.
			const listStyle = await list.evaluate( ( element ) => {
				const style = window.getComputedStyle( element );
				return { background: style.backgroundColor, border: style.borderTopWidth };
			} );
			expect( listStyle ).toEqual( { background: 'rgba(0, 0, 0, 0)', border: '0px' } );
			// The grey of the admin, whatever shade the WordPress version gives it.
			const pageBackground = await page.evaluate( () => window.getComputedStyle( document.body ).backgroundColor );
			const channels = ( pageBackground.match( /\d+/g ) ?? [] ).map( Number );
			expect( channels ).toHaveLength( 3 );
			for ( const channel of channels ) {
				expect( channel ).toBeGreaterThanOrEqual( 220 );
				expect( channel ).toBeLessThan( 250 );
			}

			const rows = await page.locator( ROWS ).evaluateAll( ( items ) =>
				items.slice( 0, 5 ).map( ( item ) => {
					const style = window.getComputedStyle( item );
					const { top, bottom } = item.getBoundingClientRect();
					return {
						top,
						bottom,
						background: style.backgroundColor,
						borders: [ style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth ],
						borderStyle: style.borderTopStyle,
					};
				} )
			);
			for ( const [ index, row ] of rows.entries() ) {
				expect( row.background ).toBe( 'rgb(255, 255, 255)' );
				expect( row.borders ).toEqual( [ '1px', '1px', '1px', '1px' ] );
				expect( row.borderStyle ).toBe( 'solid' );
				if ( index > 0 ) {
					expect( row.top - rows[ index - 1 ].bottom ).toBeCloseTo( 2, 1 );
				}
			}
		} );

		test( 'show the title and Edit, then the ID and the status on the right, the arrows on the right of a second line', async ( { page } ) => {
			await page.goto( BOOKS_URL );
			const row = page.locator( `${ ROWS }[data-id="${ books[ 1 ] }"]` );
			const rowBox = await box( row );
			const title = await box( row.locator( '.simple-content-order-item-title' ) );
			const edit = await box( row.locator( '.simple-content-order-item-edit' ) );
			const id = await box( row.locator( '.simple-content-order-item-id' ) );
			const status = await box( row.locator( '.simple-content-order-status' ) );
			const move = await box( row.locator( '.simple-content-order-item-move' ) );
			const buttons = await row.locator( '.simple-content-order-item-move button' ).evaluateAll( ( items ) =>
				items.map( ( item ) => item.getBoundingClientRect().toJSON() )
			);

			// First line, left to right: title, Edit … ID, status.
			expect( edit.left ).toBeGreaterThan( title.right );
			expect( id.left ).toBeGreaterThan( edit.right + 100 );
			expect( status.left ).toBeGreaterThan( id.right );
			// The status stays right next to the ID, at the right end of the row.
			expect( status.left - id.right ).toBeLessThan( 16 );
			expect( rowBox.right - status.right ).toBeLessThan( 16 );
			const firstLine = [ title, edit, id, status ];
			expect( Math.max( ...firstLine.map( ( part ) => part.bottom ) ) - Math.min( ...firstLine.map( ( part ) => part.top ) ) ).toBeLessThan( 30 );

			// Second line: the buttons, below the first one, against the right end of the row.
			expect( move.top ).toBeGreaterThanOrEqual( Math.max( ...firstLine.map( ( part ) => part.bottom ) ) - 1 );
			expect( buttons ).toHaveLength( 4 );
			expect( rowBox.right - buttons[ 3 ].right ).toBeLessThan( 16 );
			expect( Math.abs( buttons[ 3 ].right - status.right ) ).toBeLessThan( 2 );
			expect( buttons[ 0 ].left ).toBeGreaterThan( rowBox.left + rowBox.width / 2 );
		} );

		test( 'are dragged and dropped with the gaps: the placeholder takes the row\'s place, 2px from its neighbours', async ( { page } ) => {
			await page.goto( BOOKS_URL );
			const list = page.locator( '#simple-content-order-list' );
			await expect( list ).toHaveClass( /simple-content-order-list-measured/ );

			const second = page.locator( `${ ROWS }[data-id="${ books[ 1 ] }"]` );
			const height = ( await box( second ) ).height;
			const title = /** @type {{ x: number, y: number, height: number }} */ ( await second.locator( '.simple-content-order-item-title' ).boundingBox() );
			await page.mouse.move( title.x + 5, title.y + title.height / 2 );
			await page.mouse.down();
			await page.mouse.move( title.x + 5, title.y + title.height / 2 + 8, { steps: 2 } );

			const placeholder = page.locator( '#simple-content-order-list > .simple-content-order-placeholder' );
			await expect( placeholder ).toHaveCount( 1 );
			const spaces = await placeholder.evaluate( ( element ) => {
				const own = element.getBoundingClientRect();
				// The row held floats above the list: the neighbours are the rows in place.
				const neighbour = ( /** @type {'previousElementSibling'|'nextElementSibling'} */ side ) => {
					let sibling = element[ side ];
					while ( sibling && sibling.classList.contains( 'ui-sortable-helper' ) ) {
						sibling = sibling[ side ];
					}
					return /** @type {Element} */ ( sibling ).getBoundingClientRect();
				};
				return { height: own.height, before: own.top - neighbour( 'previousElementSibling' ).bottom, after: neighbour( 'nextElementSibling' ).top - own.bottom };
			} );
			expect( spaces.height ).toBeCloseTo( height, 0 );
			expect( spaces.before ).toBeCloseTo( 2, 1 );
			expect( spaces.after ).toBeCloseTo( 2, 1 );

			// Dropped below the next row.
			const third = /** @type {{ y: number, height: number }} */ ( await page.locator( `${ ROWS }[data-id="${ books[ 2 ] }"]` ).boundingBox() );
			await page.mouse.move( title.x + 5, third.y + third.height * 0.8, { steps: 10 } );
			await page.mouse.up();
			await expect( placeholder ).toHaveCount( 0 );
			const ids = await page.locator( ROWS ).evaluateAll( ( items ) => items.slice( 0, 3 ).map( ( item ) => Number( item.getAttribute( 'data-id' ) ) ) );
			expect( ids ).toEqual( [ books[ 0 ], books[ 2 ], books[ 1 ] ] );
			await expect( page.getByRole( 'button', { name: 'Save order' } ) ).toBeEnabled();

			// The gaps are back as they were, the measured heights unchanged.
			const gaps = await page.locator( ROWS ).evaluateAll( ( items ) =>
				items.slice( 0, 4 ).map( ( item, index, all ) => ( index ? item.getBoundingClientRect().top - all[ index - 1 ].getBoundingClientRect().bottom : 2 ) )
			);
			for ( const gap of gaps ) {
				expect( gap ).toBeCloseTo( 2, 1 );
			}
		} );
	} );

	test.describe( 'the move buttons', () => {
		test( 'show a Phosphor icon as inline SVG in the text colour, hidden from screen readers', async ( { page } ) => {
			const requests = /** @type {string[]} */ ( [] );
			page.on( 'request', ( request ) => {
				if ( [ 'font', 'stylesheet', 'script' ].includes( request.resourceType() ) || /phosphor/i.test( request.url() ) ) {
					requests.push( request.url() );
				}
			} );
			await page.goto( BOOKS_URL );

			const icons = await page.locator( `${ ROWS }[data-id="${ books[ 1 ] }"] .simple-content-order-item-move button` ).evaluateAll( ( buttons ) =>
				buttons.map( ( button ) => {
					const svg = /** @type {SVGSVGElement} */ ( button.querySelector( 'svg' ) );
					const style = window.getComputedStyle( svg );
					return {
						icons: button.querySelectorAll( 'svg' ).length,
						dashicons: button.querySelectorAll( '.dashicons' ).length,
						fill: svg.getAttribute( 'fill' ),
						hidden: svg.getAttribute( 'aria-hidden' ),
						viewBox: svg.getAttribute( 'viewBox' ),
						// currentColor: the icon takes the colour of its button.
						sameColour: style.fill === window.getComputedStyle( button ).color,
						size: [ svg.getBoundingClientRect().width, svg.getBoundingClientRect().height ],
					};
				} )
			);
			expect( icons ).toHaveLength( 4 );
			for ( const icon of icons ) {
				expect( icon ).toEqual( { icons: 1, dashicons: 0, fill: 'currentColor', hidden: 'true', viewBox: '0 0 256 256', sameColour: true, size: [ 16, 16 ] } );
			}

			// No CDN, no web font: no font, stylesheet or script from outside the site, nothing from Phosphor.
			const origin = new URL( page.url() ).origin;
			expect( requests.filter( ( url ) => ! url.startsWith( origin ) && ! url.startsWith( `blob:${ origin }` ) || /phosphor/i.test( url ) ) ).toEqual( [] );
			expect( requests.some( ( url ) => url.includes( 'reorder.css' ) ) ).toBe( true );
		} );

		test( 'are frameless, with a light frame on hover, a clear focus ring from the keyboard, and faded when disabled', async ( { page } ) => {
			await page.goto( BOOKS_URL );
			const row = page.locator( `${ ROWS }[data-id="${ books[ 1 ] }"]` );
			const down = row.locator( '.simple-content-order-move-down' );
			const up = row.locator( '.simple-content-order-move-up' );
			await expect( down ).toBeEnabled();

			/**
			 * @param {import('@playwright/test').Locator} button
			 */
			const look = ( button ) =>
				button.evaluate( ( element ) => {
					const style = window.getComputedStyle( element );
					return { border: style.borderTopColor, background: style.backgroundColor, shadow: style.boxShadow, color: style.color };
				} );

			// At rest: only the icon.
			const rest = await look( down );
			expect( rest.border ).toBe( 'rgba(0, 0, 0, 0)' );
			expect( rest.background ).toBe( 'rgba(0, 0, 0, 0)' );
			expect( rest.shadow ).toBe( 'none' );

			// Hover: a light background and border.
			await down.hover();
			const hover = await look( down );
			expect( hover.border ).not.toBe( 'rgba(0, 0, 0, 0)' );
			expect( hover.background ).not.toBe( 'rgba(0, 0, 0, 0)' );
			await page.mouse.move( 0, 0 );

			// A click gives no ring; the keyboard does.
			await down.click();
			await page.mouse.move( 0, 0 );
			await expect( down ).toBeFocused();
			expect( ( await look( down ) ).shadow ).toBe( 'none' );
			await page.locator( `${ ROWS }[data-id="${ books[ 3 ] }"] .simple-content-order-move-down` ).focus();
			await page.keyboard.press( 'Shift+Tab' );
			const focused = page.locator( `${ ROWS }[data-id="${ books[ 3 ] }"] .simple-content-order-move-up` );
			await expect( focused ).toBeFocused();
			expect( await focused.evaluate( ( element ) => element.matches( ':focus-visible' ) ) ).toBe( true );
			const ring = await look( focused );
			expect( ring.shadow ).not.toBe( 'none' );
			expect( ring.border ).toBe( 'rgb(34, 113, 177)' );

			// Disabled: fainter than the enabled ones.
			const first = page.locator( ROWS ).first();
			const disabled = await look( first.locator( '.simple-content-order-move-up' ) );
			await expect( first.locator( '.simple-content-order-move-up' ) ).toBeDisabled();
			expect( disabled.color ).not.toBe( rest.color );
			expect( disabled.color ).toBe( 'rgb(195, 196, 199)' );
			expect( await up.evaluate( ( element ) => window.getComputedStyle( element ).cursor ) ).toBe( 'pointer' );
		} );

		test( 'are 32px with 20px icons below 782px, big enough to tap', async ( { page } ) => {
			await page.setViewportSize( { width: 600, height: 800 } );
			await page.goto( BOOKS_URL );
			const sizes = await page.locator( `${ ROWS }[data-id="${ books[ 1 ] }"] .simple-content-order-item-move button` ).evaluateAll( ( buttons ) =>
				buttons.map( ( button ) => {
					const own = button.getBoundingClientRect();
					const icon = /** @type {Element} */ ( button.querySelector( 'svg' ) ).getBoundingClientRect();
					return [ own.width, own.height, icon.width, icon.height ];
				} )
			);
			expect( sizes ).toEqual( Array( 4 ).fill( [ 32, 32, 20, 20 ] ) );
		} );
	} );

	test.describe( 'the sidebar', () => {
		test( 'sits on the right, 280px wide, and stays in view while the list scrolls', async ( { page } ) => {
			await page.setViewportSize( { width: 1280, height: 800 } );
			await page.goto( BOOKS_URL );
			const sidebar = page.locator( '.simple-content-order-sidebar' );
			const list = page.locator( '#simple-content-order-list' );

			const before = await box( sidebar );
			const listBox = await box( list );
			expect( before.width ).toBe( 280 );
			expect( before.left ).toBeGreaterThanOrEqual( listBox.right + 16 );
			expect( Math.abs( before.top - listBox.top ) ).toBeLessThan( 4 );

			await scrollDown( page );
			const after = await box( sidebar );
			expect( after.left ).toBe( before.left );
			// Just below the admin bar.
			expect( after.top ).toBeGreaterThanOrEqual( 32 );
			expect( after.top ).toBeLessThan( 60 );
			await expect( page.getByRole( 'button', { name: 'Save order' } ) ).toBeInViewport();
		} );

		test( 'is a box titled "Order", with "Save order" and its spinner, then "Reset order" quieter and apart, text only', async ( { page } ) => {
			await page.goto( BOOKS_URL );
			const sidebar = page.locator( '.simple-content-order-sidebar' );
			await expect( sidebar ).toHaveClass( /\bpostbox\b/ );
			await expect( sidebar.getByRole( 'heading', { name: 'Order', exact: true } ) ).toBeVisible();

			const save = sidebar.getByRole( 'button', { name: 'Save order', exact: true } );
			const reset = sidebar.getByRole( 'button', { name: 'Reset order', exact: true } );
			const spinner = sidebar.locator( '.spinner' );
			await expect( save ).toHaveClass( /\bbutton-primary\b/ );
			await expect( reset ).not.toHaveClass( /\bbutton-primary\b/ );
			await expect( reset ).toBeEnabled();

			// Spinner beside "Save order", on the same line.
			const saveBox = await box( save );
			const spinnerBox = await box( spinner );
			expect( spinnerBox.left ).toBeGreaterThanOrEqual( saveBox.right );
			expect( spinnerBox.left - saveBox.right ).toBeLessThan( 16 );
			expect( Math.abs( ( spinnerBox.top + spinnerBox.bottom ) / 2 - ( saveBox.top + saveBox.bottom ) / 2 ) ).toBeLessThan( 2 );

			// "Reset order" below, in a section of its own, and quieter than a button.
			const resetBox = await box( reset );
			expect( resetBox.top ).toBeGreaterThan( saveBox.bottom );
			const sections = await reset.evaluate( ( button ) => {
				const section = /** @type {HTMLElement} */ ( button.parentElement );
				return {
					apart: ! section.contains( document.getElementById( 'simple-content-order-save' ) ),
					border: window.getComputedStyle( section ).borderTopWidth,
					background: window.getComputedStyle( button ).backgroundColor,
					buttonBorder: window.getComputedStyle( button ).borderTopWidth,
				};
			} );
			expect( sections ).toEqual( { apart: true, border: '1px', background: 'rgba(0, 0, 0, 0)', buttonBorder: '0px' } );

			// Only text: no icon in the box.
			await expect( sidebar.locator( 'svg, .dashicons, img' ) ).toHaveCount( 0 );
		} );

		test( '"Reset order" looks disabled, not like a live link, until the script enables it', async ( { page } ) => {
			// Without the script the page keeps it as rendered: disabled.
			await page.route( '**/assets/js/reorder.js*', ( route ) => route.abort() );
			await page.goto( BOOKS_URL );
			const reset = page.getByRole( 'button', { name: 'Reset order', exact: true } );
			await expect( reset ).toBeDisabled();
			const look = await reset.evaluate( ( button ) => {
				const style = window.getComputedStyle( button );
				return { color: style.color, cursor: style.cursor };
			} );
			expect( look ).toEqual( { color: 'rgb(167, 170, 173)', cursor: 'default' } );

			// With it, enabled and a link again.
			await page.unroute( '**/assets/js/reorder.js*' );
			await page.goto( BOOKS_URL );
			await expect( reset ).toBeEnabled();
			expect( await reset.evaluate( ( button ) => window.getComputedStyle( button ).color ) ).not.toBe( 'rgb(167, 170, 173)' );
		} );

		test( 'goes above the list below 850px, as a bar that stays in view', async ( { page } ) => {
			await page.setViewportSize( { width: 800, height: 800 } );
			await page.goto( BOOKS_URL );
			const sidebar = page.locator( '.simple-content-order-sidebar' );
			const list = page.locator( '#simple-content-order-list' );
			const save = page.getByRole( 'button', { name: 'Save order', exact: true } );
			const reset = page.getByRole( 'button', { name: 'Reset order', exact: true } );

			const bar = await box( sidebar );
			const listBox = await box( list );
			expect( bar.bottom ).toBeLessThanOrEqual( listBox.top );
			expect( Math.abs( bar.width - listBox.width ) ).toBeLessThan( 2 );
			// One line, as a bar: the buttons side by side.
			const saveBox = await box( save );
			const resetBox = await box( reset );
			expect( resetBox.left ).toBeGreaterThan( saveBox.right );
			expect( Math.abs( ( resetBox.top + resetBox.bottom ) / 2 - ( saveBox.top + saveBox.bottom ) / 2 ) ).toBeLessThan( 2 );

			await scrollDown( page );
			await expect( save ).toBeInViewport();
			await expect( reset ).toBeInViewport();
			const stuck = await box( sidebar );
			expect( stuck.top ).toBeGreaterThanOrEqual( 32 );
			expect( stuck.top ).toBeLessThan( 60 );
		} );

		test( 'leaves the instructions right under the page title', async ( { page } ) => {
			await page.goto( BOOKS_URL );
			const next = await page.locator( '#simple-content-order-title' ).evaluate( ( title ) => {
				const sibling = /** @type {HTMLElement} */ ( title.nextElementSibling );
				return { tag: sibling.tagName, className: sibling.className };
			} );
			expect( next ).toEqual( { tag: 'P', className: 'description' } );
			const title = await box( page.locator( '#simple-content-order-title' ) );
			const description = await box( page.locator( '.wrap > p.description' ) );
			const sidebar = await box( page.locator( '.simple-content-order-sidebar' ) );
			expect( description.top ).toBeGreaterThanOrEqual( title.bottom );
			expect( sidebar.top ).toBeGreaterThan( description.bottom );
		} );
	} );

	test.describe( 'the notice', () => {
		for ( const width of [ 1280, 800 ] ) {
			test( `sits above the list, outside the sidebar, and stays in view while there is a message, ${ width }px wide`, async ( { page } ) => {
				await page.setViewportSize( { width, height: 800 } );
				await page.goto( BOOKS_URL );
				const notice = page.locator( '#simple-content-order-notice' );
				const list = page.locator( '#simple-content-order-list' );

				// No message, no band.
				await expect( notice ).toBeHidden();
				await expect( page.locator( '.simple-content-order-sidebar #simple-content-order-notice' ) ).toHaveCount( 0 );

				await showNotice( page );
				await expect( notice ).toBeVisible();
				const noticeBox = await box( notice );
				const listBox = await box( list );
				expect( noticeBox.bottom ).toBeLessThanOrEqual( listBox.top );
				// Over the list, not over the sidebar.
				expect( Math.abs( noticeBox.left - listBox.left ) ).toBeLessThan( 2 );
				expect( Math.abs( noticeBox.width - listBox.width ) ).toBeLessThan( 2 );

				await scrollDown( page );
				await expect( notice ).toBeInViewport();
				const stuck = await box( notice );
				expect( stuck.top ).toBeGreaterThanOrEqual( 32 );
				// Not covered by the bar or the sidebar.
				const covering = await page.evaluate( ( { x, y } ) => document.elementFromPoint( x, y )?.closest( '#simple-content-order-notice' ) !== null, {
					x: stuck.left + stuck.width / 2,
					y: stuck.top + stuck.height / 2,
				} );
				expect( covering ).toBe( true );
			} );
		}
	} );
} );
