// @ts-check
const { test, expect } = require( '@playwright/test' );
const { wpCli } = require( './utils/wp-cli' );
const { readOption, restoreOption } = require( './utils/options' );

const SETTINGS_URL = '/wp-admin/tools.php?page=simple-content-order';
const OPTION = 'simple_content_order_post_types';
const INITIALIZED_OPTION = 'simple_content_order_initialized_post_types';
const CHECKBOXES = `#simple-content-order-post-types input[type="checkbox"][name="${ OPTION }[]"]`;

/**
 * Reads the saved post types ordinabili straight from the database.
 *
 * @return {string[]|null} Saved slugs, or null when the option does not exist.
 */
function savedPostTypes() {
	return readOption( OPTION );
}

test.describe( 'Impostazioni di ordinamento', () => {
	/** @type {string[]|null} */
	let initial;
	/** @type {string[]|null} */
	let initialized;

	test.beforeAll( () => {
		initial = savedPostTypes();
		initialized = readOption( INITIALIZED_OPTION );
	} );

	test.beforeEach( () => {
		// Mark every listed post type as initialized, so saving here never rewrites
		// menu_order of the site's posts (the afterEach puts the record back).
		restoreOption( INITIALIZED_OPTION, [ 'post', 'sco_book', 'sco_issue', 'sco_note' ] );
	} );

	test.afterEach( () => {
		// Leave the options as they were before the suite.
		restoreOption( OPTION, initial );
		restoreOption( INITIALIZED_OPTION, initialized );
	} );

	test( 'is listed under Tools', async ( { page } ) => {
		await page.goto( '/wp-admin/' );
		await page.locator( '#menu-tools > a' ).hover();
		const item = page.locator( '#menu-tools .wp-submenu a', { hasText: 'Content Order' } );
		await expect( item ).toHaveAttribute( 'href', 'tools.php?page=simple-content-order' );

		await item.click();
		await expect( page ).toHaveURL( /tools\.php\?page=simple-content-order$/ );
		await expect( page.locator( '.wrap h1' ) ).toHaveText( 'Content Order Settings' );
		await expect( page ).toHaveTitle( /^Content Order Settings/ );
	} );

	test( 'lists Posts and flat post types with UI, with name and slug', async ( { page } ) => {
		await page.goto( SETTINGS_URL );

		const values = await page.locator( CHECKBOXES ).evaluateAll( ( inputs ) =>
			inputs.map( ( input ) => /** @type {HTMLInputElement} */ ( input ).value )
		);
		expect( values ).toEqual( [ 'post', 'sco_book', 'sco_issue', 'sco_note' ] );

		const posts = page.locator( '#simple-content-order-post-types label', { has: page.locator( 'input[value="post"]' ) } );
		await expect( posts ).toHaveText( /^\s*Posts\s+post\s*$/ );
		await expect( posts.locator( 'code' ) ).toHaveText( 'post' );

		const books = page.locator( '#simple-content-order-post-types label', { has: page.locator( 'input[value="sco_book"]' ) } );
		await expect( books ).toHaveText( /^\s*Books\s+sco_book\s*$/ );
		await expect( books.locator( 'code' ) ).toHaveText( 'sco_book' );
	} );

	test( 'does not list Pages, hierarchical or internal post types', async ( { page } ) => {
		await page.goto( SETTINGS_URL );

		const fieldset = page.locator( '#simple-content-order-post-types' );
		for ( const slug of [ 'page', 'sco_chapter', 'sco_hidden', 'attachment', 'wp_block', 'wp_navigation', 'wp_template', 'wp_template_part', 'wp_global_styles', 'wp_font_family', 'wp_font_face' ] ) {
			await expect( fieldset.locator( `input[value="${ slug }"]` ), slug ).toHaveCount( 0 );
		}
		for ( const label of [ 'Pages', 'Chapters', 'Hidden items', 'Media' ] ) {
			await expect( fieldset.getByText( label, { exact: true } ), label ).toHaveCount( 0 );
		}
	} );

	test( 'saves the chosen post types', async ( { page } ) => {
		await page.goto( SETTINGS_URL );
		await page.locator( `${ CHECKBOXES }[value="sco_book"]` ).check();
		await page.locator( '#submit' ).click();

		await expect( page.locator( '#setting-error-settings_updated' ) ).toContainText( 'Settings saved.' );
		await expect( page.locator( `${ CHECKBOXES }[value="sco_book"]` ) ).toBeChecked();
		await expect( page.locator( `${ CHECKBOXES }[value="post"]` ) ).not.toBeChecked();
		expect( savedPostTypes() ).toEqual( [ 'sco_book' ] );

		await page.locator( `${ CHECKBOXES }[value="sco_book"]` ).uncheck();
		await page.locator( `${ CHECKBOXES }[value="post"]` ).check();
		await page.locator( '#submit' ).click();

		await expect( page.locator( '#setting-error-settings_updated' ) ).toContainText( 'Settings saved.' );
		await expect( page.locator( `${ CHECKBOXES }[value="sco_book"]` ) ).not.toBeChecked();
		expect( savedPostTypes() ).toEqual( [ 'post' ] );

		await page.locator( `${ CHECKBOXES }[value="post"]` ).uncheck();
		await page.locator( '#submit' ).click();

		await expect( page.locator( '#setting-error-settings_updated' ) ).toContainText( 'Settings saved.' );
		await expect( page.locator( `${ CHECKBOXES }:checked` ) ).toHaveCount( 0 );
		expect( savedPostTypes() ).toEqual( [] );
	} );

	test( 'saves only slugs from the allowed list', async ( { page } ) => {
		await page.goto( SETTINGS_URL );

		// Tamper with the form: submit slugs that are not on the list.
		await page.locator( '#simple-content-order-post-types' ).evaluate( ( fieldset, name ) => {
			for ( const slug of [ 'page', 'sco_chapter', 'sco_hidden', 'attachment', 'wp_block', 'not_registered' ] ) {
				const input = document.createElement( 'input' );
				input.type = 'hidden';
				input.name = name;
				input.value = slug;
				fieldset.appendChild( input );
			}
		}, `${ OPTION }[]` );
		await page.locator( `${ CHECKBOXES }[value="sco_book"]` ).check();
		await page.locator( '#submit' ).click();

		await expect( page.locator( '#setting-error-settings_updated' ) ).toContainText( 'Settings saved.' );
		expect( savedPostTypes() ).toEqual( [ 'sco_book' ] );
	} );

	test( 'rejects a save without a valid nonce', async ( { page } ) => {
		await page.goto( SETTINGS_URL );
		const form = page.locator( 'form[action="options.php"]' );
		await expect( form.locator( 'input[name="option_page"]' ) ).toHaveValue( 'simple-content-order' );

		await form.locator( 'input[name="_wpnonce"]' ).evaluate( ( input ) => {
			/** @type {HTMLInputElement} */ ( input ).value = 'invalid';
		} );
		await page.locator( `${ CHECKBOXES }[value="post"]` ).check();
		const response = page.waitForResponse( ( res ) => res.url().endsWith( '/wp-admin/options.php' ) );
		await page.locator( '#submit' ).click();

		expect( ( await response ).status() ).toBe( 403 );
		await expect( page.locator( 'body' ) ).toContainText( 'The link you followed has expired.' );
		expect( savedPostTypes() ).toEqual( initial );
	} );
} );

test.describe( 'Impostazioni di ordinamento for other roles', () => {
	const USER = 'sco_e2e_editor';
	const PASSWORD = 'sco-e2e-editor-password';

	/**
	 * Deletes the test user, if a previous interrupted run left it behind.
	 */
	function deleteUser() {
		try {
			wpCli( [ 'user', 'delete', USER, '--yes' ] );
		} catch {
			// The user does not exist.
		}
	}

	test.beforeAll( () => {
		deleteUser();
		wpCli( [ 'user', 'create', USER, `${ USER }@example.org`, '--role=editor', `--user_pass=${ PASSWORD }` ] );
	} );

	test.afterAll( () => {
		deleteUser();
	} );

	test.use( { storageState: { cookies: [], origins: [] } } );

	test.beforeEach( async ( { page } ) => {
		await page.goto( '/wp-login.php' );
		await expect( page.locator( '#user_login' ) ).toBeFocused();
		await page.locator( '#user_login' ).fill( USER );
		await page.locator( '#user_pass' ).fill( PASSWORD );
		await page.locator( '#wp-submit' ).click();
		await expect( page.locator( '#wpadminbar' ) ).toBeVisible();
	} );

	test( 'denies access to an editor', async ( { page } ) => {
		await expect( page.locator( '#adminmenu a[href="tools.php?page=simple-content-order"]' ) ).toHaveCount( 0 );

		const response = await page.goto( SETTINGS_URL );
		expect( response?.status() ).toBe( 403 );
		await expect( page.locator( 'body' ) ).toContainText( 'Sorry, you are not allowed to access this page.' );
		await expect( page.locator( '#simple-content-order-post-types' ) ).toHaveCount( 0 );
	} );

	test( 'does not let an editor save the option', async ( { page } ) => {
		const initial = savedPostTypes();

		const response = await page.request.post( '/wp-admin/options.php', {
			form: {
				option_page: 'simple-content-order',
				action: 'update',
				_wpnonce: 'x',
				[ `${ OPTION }[]` ]: 'post',
			},
		} );

		// options.php checks the capability before the nonce.
		expect( response.status() ).toBe( 403 );
		expect( await response.text() ).toContain( 'Sorry, you are not allowed to manage options for this site.' );
		expect( savedPostTypes() ).toEqual( initial );
	} );
} );
