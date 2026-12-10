<?php
/**
 * Tests for the Pagina Ordina: its menu entry, who may open it and the list it shows.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder\Tests;

use WP_UnitTestCase;
use WPDieException;

use function SimpleContentOrder\add_reorder_pages;
use function SimpleContentOrder\current_user_can_reorder;
use function SimpleContentOrder\enqueue_reorder_assets;
use function SimpleContentOrder\get_manual_order_posts;
use function SimpleContentOrder\get_reorder_page_slug;
use function SimpleContentOrder\is_initialized_post_type;
use function SimpleContentOrder\load_reorder_page;
use function SimpleContentOrder\render_reorder_page;

use const SimpleContentOrder\INITIALIZED_OPTION;
use const SimpleContentOrder\MOVE_ICONS;
use const SimpleContentOrder\PLUGIN_FILE;
use const SimpleContentOrder\SETTINGS_OPTION;

/**
 * Menu entry, access and list of the Pagina Ordina.
 */
class ReorderPageTest extends WP_UnitTestCase {

	/**
	 * Admin menu globals saved before each test.
	 *
	 * @var array<string, mixed>
	 */
	private array $menu_globals = array();

	/**
	 * Registers the post types and makes them ordinabili, already initialized.
	 */
	public function set_up(): void {
		parent::set_up();

		// The fixtures set each menu_order by hand; placing new posts first is covered
		// by NewPostOrderTest. The hook comes back after each test.
		remove_action( 'transition_post_status', 'SimpleContentOrder\\on_post_status_transition' );

		require_once ABSPATH . 'wp-admin/includes/plugin.php';

		foreach ( array( 'menu', 'submenu', '_registered_pages', '_parent_pages', '_wp_submenu_nopriv' ) as $name ) {
			$this->menu_globals[ $name ] = $GLOBALS[ $name ] ?? null;
		}

		register_post_type(
			'sco_test_flat',
			array(
				'label'   => 'Flat items',
				'show_ui' => true,
			)
		);
		register_post_type(
			'sco_test_custom_caps',
			array(
				'label'           => 'Recipes',
				'show_ui'         => true,
				'capability_type' => array( 'recipe', 'recipes' ),
				'map_meta_cap'    => true,
			)
		);

		update_option( INITIALIZED_OPTION, array( 'post', 'sco_test_flat', 'sco_test_custom_caps' ), false );
		update_option( SETTINGS_OPTION, array( 'post', 'sco_test_flat', 'sco_test_custom_caps' ) );
	}

	/**
	 * Puts the admin menu globals back.
	 */
	public function tear_down(): void {
		foreach ( $this->menu_globals as $name => $value ) {
			$GLOBALS[ $name ] = $value; // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedVariableFound -- Restores the core admin menu globals saved in set_up().
		}

		parent::tear_down();
	}

	/**
	 * Creates a post of the flat post type.
	 *
	 * @param int    $menu_order menu_order.
	 * @param string $status     Post status.
	 * @param string $date       Publication date.
	 * @return int Post ID.
	 */
	private function create_post( int $menu_order, string $status = 'publish', string $date = '2024-01-01 10:00:00' ): int {
		return self::factory()->post->create(
			array(
				'post_type'   => 'sco_test_flat',
				'post_status' => $status,
				'post_date'   => $date,
				'menu_order'  => $menu_order,
			)
		);
	}

	/**
	 * Logs in a new user with the given role.
	 *
	 * @param string $role Role.
	 * @return int User ID.
	 */
	private function log_in( string $role ): int {
		$user = self::factory()->user->create( array( 'role' => $role ) );
		wp_set_current_user( $user );

		return $user;
	}

	/**
	 * Sets up the admin submenus as WordPress builds them, then adds the Pagina Ordina entries.
	 *
	 * @param array<string, array<int, array<int, string>>> $submenu Submenus keyed by parent slug.
	 */
	private function build_menu( array $submenu ): void {
		// phpcs:disable WordPress.WP.GlobalVariablesOverride.Prohibited -- The test stands in for wp-admin/menu.php; tear_down() restores them.
		$GLOBALS['menu']               = array();
		$GLOBALS['submenu']            = $submenu;
		$GLOBALS['_registered_pages']  = array();
		$GLOBALS['_parent_pages']      = array();
		$GLOBALS['_wp_submenu_nopriv'] = array();
		// phpcs:enable WordPress.WP.GlobalVariablesOverride.Prohibited

		add_reorder_pages();
	}

	/**
	 * Returns the slugs of a submenu, in order.
	 *
	 * @param string $parent_slug Parent menu slug.
	 * @return string[]
	 */
	private function submenu_slugs( string $parent_slug ): array {
		return array_column( array_values( $GLOBALS['submenu'][ $parent_slug ] ?? array() ), 2 );
	}

	/**
	 * Renders a Pagina Ordina and returns its HTML.
	 *
	 * @param string $post_type Post type slug.
	 * @return string
	 */
	private function render( string $post_type ): string {
		ob_start();
		try {
			render_reorder_page( $post_type );
		} finally {
			$html = (string) ob_get_clean();
		}

		return $html;
	}

	/**
	 * Runs the page's load step, leaving the admin hooks as they were.
	 *
	 * @param string $post_type Post type slug.
	 */
	private function load( string $post_type ): void {
		load_reorder_page( $post_type );
		remove_action( 'admin_enqueue_scripts', 'SimpleContentOrder\\enqueue_reorder_assets' );
	}

	/**
	 * The entry goes right after "All items", in the post type's menu or another plugin's.
	 */
	public function test_entry_follows_all_items_wherever_it_is(): void {
		$this->log_in( 'administrator' );
		// Roles get no capabilities of a custom capability_type by default.
		wp_get_current_user()->add_cap( 'edit_others_recipes' );

		$this->build_menu(
			array(
				'edit.php'                         => array(
					5  => array( 'All Posts', 'edit_posts', 'edit.php' ),
					10 => array( 'Add New Post', 'edit_posts', 'post-new.php' ),
					15 => array( 'Categories', 'manage_categories', 'edit-tags.php?taxonomy=category' ),
				),
				// A post type shown inside another plugin's menu, after that plugin's own pages.
				'other-plugin'                     => array(
					0 => array( 'Other plugin', 'manage_options', 'other-plugin' ),
					1 => array( 'Recipes', 'edit_recipes', 'edit.php?post_type=sco_test_custom_caps' ),
					2 => array( 'Other settings', 'manage_options', 'other-settings' ),
				),
				'edit.php?post_type=sco_test_flat' => array(
					5  => array( 'Flat items', 'edit_posts', 'edit.php?post_type=sco_test_flat' ),
					10 => array( 'Add New', 'edit_posts', 'post-new.php?post_type=sco_test_flat' ),
				),
			)
		);

		$this->assertSame(
			array( 'edit.php', get_reorder_page_slug( 'post' ), 'post-new.php', 'edit-tags.php?taxonomy=category' ),
			$this->submenu_slugs( 'edit.php' )
		);
		$this->assertSame(
			array( 'other-plugin', 'edit.php?post_type=sco_test_custom_caps', get_reorder_page_slug( 'sco_test_custom_caps' ), 'other-settings' ),
			$this->submenu_slugs( 'other-plugin' )
		);
		$this->assertSame(
			array( 'edit.php?post_type=sco_test_flat', get_reorder_page_slug( 'sco_test_flat' ), 'post-new.php?post_type=sco_test_flat' ),
			$this->submenu_slugs( 'edit.php?post_type=sco_test_flat' )
		);

		$entry = array_values( $GLOBALS['submenu']['edit.php'] )[1];
		$this->assertSame( 'Reorder', $entry[0] );
		$this->assertSame( 'edit_others_posts', $entry[1] );
		$this->assertSame( 'Reorder Posts', $entry[3] );
		$this->assertSame( 'edit_others_recipes', array_values( $GLOBALS['submenu']['other-plugin'] )[2][1] );
	}

	/**
	 * No entry for a post type without a menu, or one that is not ordinabile.
	 */
	public function test_no_entry_without_menu_or_when_not_ordinabile(): void {
		$this->log_in( 'administrator' );
		update_option( SETTINGS_OPTION, array( 'sco_test_flat' ) );

		// Neither Flat items (no "All items" entry: no menu) nor Posts (not ordinabile).
		$this->build_menu(
			array(
				'edit.php' => array(
					5 => array( 'All Posts', 'edit_posts', 'edit.php' ),
				),
			)
		);

		$this->assertSame( array( 'edit.php' ), $this->submenu_slugs( 'edit.php' ) );
		$this->assertArrayNotHasKey( 'edit.php?post_type=sco_test_flat', $GLOBALS['submenu'] );
		$this->assertSame( array(), $GLOBALS['_registered_pages'] );
	}

	/**
	 * Without the post type's edit_others_posts the entry is not added.
	 */
	public function test_no_entry_without_edit_others_posts(): void {
		$this->log_in( 'author' );

		$this->build_menu(
			array(
				'edit.php' => array(
					5 => array( 'All Posts', 'edit_posts', 'edit.php' ),
				),
			)
		);

		$this->assertSame( array( 'edit.php' ), $this->submenu_slugs( 'edit.php' ) );
	}

	/**
	 * Access needs the post type's own edit_others_posts and a post type ordinabile.
	 */
	public function test_access_needs_edit_others_posts_of_the_post_type(): void {
		$this->log_in( 'administrator' );
		$this->assertTrue( current_user_can_reorder( 'post' ) );
		$this->assertTrue( current_user_can_reorder( 'sco_test_flat' ) );
		$this->assertFalse( current_user_can_reorder( 'sco_test_custom_caps' ), 'No role has edit_others_recipes by default.' );
		$this->assertFalse( current_user_can_reorder( 'page' ), 'Not ordinabile.' );
		$this->assertFalse( current_user_can_reorder( 'not_registered' ) );

		$this->log_in( 'editor' );
		$this->assertTrue( current_user_can_reorder( 'post' ) );
		$this->assertTrue( current_user_can_reorder( 'sco_test_flat' ) );
		$this->assertFalse( current_user_can_reorder( 'sco_test_custom_caps' ), 'Editors lack edit_others_recipes.' );

		$this->log_in( 'author' );
		$this->assertFalse( current_user_can_reorder( 'post' ) );
		$this->assertFalse( current_user_can_reorder( 'sco_test_flat' ) );

		wp_get_current_user()->add_cap( 'edit_others_recipes' );
		$this->assertTrue( current_user_can_reorder( 'sco_test_custom_caps' ) );
		$this->assertFalse( current_user_can_reorder( 'post' ) );

		update_option( SETTINGS_OPTION, array( 'post' ) );
		$this->assertFalse( current_user_can_reorder( 'sco_test_custom_caps' ), 'No longer ordinabile.' );
	}

	/**
	 * Before any output, the page refuses a user without access and leaves the stylesheet out.
	 */
	public function test_page_dies_without_access_before_any_output(): void {
		$this->log_in( 'author' );

		ob_start();
		try {
			load_reorder_page( 'sco_test_flat' );
			$this->fail( 'The page must not load for an author.' );
		} catch ( WPDieException $e ) {
			$this->assertSame( 'Sorry, you are not allowed to access this page.', $e->getMessage() );
		} finally {
			$this->assertSame( '', ob_get_clean() );
		}
		$this->assertFalse( has_action( 'admin_enqueue_scripts', 'SimpleContentOrder\\enqueue_reorder_assets' ) );
	}

	/**
	 * Loading the page for a user with access enqueues its stylesheet and script, versioned.
	 */
	public function test_page_load_enqueues_the_assets(): void {
		$this->log_in( 'editor' );

		load_reorder_page( 'sco_test_flat' );
		$this->assertSame( 10, has_action( 'admin_enqueue_scripts', 'SimpleContentOrder\\enqueue_reorder_assets' ) );
		remove_action( 'admin_enqueue_scripts', 'SimpleContentOrder\\enqueue_reorder_assets' );
		enqueue_reorder_assets();

		$this->assertTrue( wp_style_is( 'simple-content-order-reorder', 'enqueued' ) );
		$style = wp_styles()->registered['simple-content-order-reorder'];
		$this->assertStringEndsWith( '/simple-content-order/assets/css/reorder.css', $style->src );
		$this->assertSame( \SimpleContentOrder\VERSION, $style->ver );
		wp_dequeue_style( 'simple-content-order-reorder' );

		// The script relies only on libraries bundled with WordPress, and is translatable.
		$this->assertTrue( wp_script_is( 'simple-content-order-reorder', 'enqueued' ) );
		$script = wp_scripts()->registered['simple-content-order-reorder'];
		$this->assertStringEndsWith( '/simple-content-order/assets/js/reorder.js', $script->src );
		$this->assertSame( \SimpleContentOrder\VERSION, $script->ver );
		$this->assertSame( array( 'jquery', 'jquery-ui-sortable', 'wp-a11y', 'wp-i18n' ), $script->deps );
		$this->assertSame( 'simple-content-order', $script->textdomain );
		$this->assertSame( 1, $script->extra['group'] ?? null, 'Printed in the footer.' );
		wp_dequeue_script( 'simple-content-order-reorder' );
	}

	/**
	 * The list holds every status but trash and auto-draft, in the ordine manuale.
	 */
	public function test_list_is_in_manual_order_with_every_status_but_trash_and_auto_draft(): void {
		$ids = array(
			'third'   => $this->create_post( 2, 'draft' ),
			'first'   => $this->create_post( 0, 'private' ),
			'fifth'   => $this->create_post( 4, 'future', '2035-01-01 10:00:00' ),
			'second'  => $this->create_post( 1, 'publish' ),
			'fourth'  => $this->create_post( 3, 'pending' ),
			'trash'   => $this->create_post( -2, 'trash' ),
			'auto'    => $this->create_post( -1, 'auto-draft' ),
			'other'   => self::factory()->post->create( array( 'menu_order' => -5 ) ),
			'sticky'  => $this->create_post( 5, 'publish' ),
			'similar' => $this->create_post( 6, 'publish' ),
		);
		stick_post( $ids['sticky'] );

		$this->assertSame(
			array( $ids['first'], $ids['second'], $ids['third'], $ids['fourth'], $ids['fifth'], $ids['sticky'], $ids['similar'] ),
			wp_list_pluck( get_manual_order_posts( 'sco_test_flat' ), 'ID' )
		);
	}

	/**
	 * Posts sharing a menu_order follow the initial order: newest first, then highest ID.
	 */
	public function test_ties_are_broken_by_date_then_id(): void {
		$old    = $this->create_post( 0, 'publish', '2020-01-01 10:00:00' );
		$new    = $this->create_post( 0, 'publish', '2024-01-01 10:00:00' );
		$same_a = $this->create_post( 0, 'publish', '2022-01-01 10:00:00' );
		$same_b = $this->create_post( 0, 'publish', '2022-01-01 10:00:00' );
		$before = $this->create_post( -1, 'publish', '2000-01-01 10:00:00' );

		$this->assertSame(
			array( $before, $new, $same_b, $same_a, $old ),
			wp_list_pluck( get_manual_order_posts( 'sco_test_flat' ), 'ID' )
		);
	}

	/**
	 * The list is not paginated: every post is there.
	 */
	public function test_list_is_not_paginated(): void {
		update_option( 'posts_per_page', 3 );
		self::factory()->post->create_many(
			30,
			array(
				'post_type' => 'sco_test_flat',
			)
		);

		$this->assertCount( 30, get_manual_order_posts( 'sco_test_flat' ) );
	}

	/**
	 * Each row shows title, status badge, ID and an Edit link, in list order.
	 */
	public function test_rows_show_title_status_id_and_edit_link(): void {
		$this->log_in( 'editor' );
		$draft    = self::factory()->post->create(
			array(
				'post_type'   => 'sco_test_flat',
				'post_title'  => 'A <b>draft</b> & more',
				'post_status' => 'draft',
				'menu_order'  => 1,
			)
		);
		$untitled = self::factory()->post->create(
			array(
				'post_type'   => 'sco_test_flat',
				'post_title'  => '',
				'post_status' => 'publish',
				'menu_order'  => 0,
			)
		);

		$html = $this->render( 'sco_test_flat' );

		$this->assertMatchesRegularExpression(
			'#<ol\s+id="simple-content-order-list".*data-id="' . $untitled . '".*data-id="' . $draft . '"#s',
			$html
		);
		$this->assertStringContainsString( '(no title)', $html );
		$this->assertStringContainsString( 'A &lt;b&gt;draft&lt;/b&gt; &#038; more', $html );
		$this->assertStringNotContainsString( '<b>draft</b>', $html );
		$this->assertStringContainsString( 'simple-content-order-status-draft">Draft</span>', $html );
		$this->assertStringContainsString( 'simple-content-order-status-publish">Published</span>', $html );
		$this->assertStringContainsString( 'ID: ' . $draft, $html );
		$this->assertStringContainsString( 'href="' . esc_url( get_edit_post_link( $draft ) ) . '"', $html );
		$this->assertSame( 2, substr_count( $html, 'class="simple-content-order-item-edit"' ) );
	}

	/**
	 * A post type with no posts shows its "not found" message instead of a list.
	 */
	public function test_empty_post_type_shows_not_found(): void {
		$this->log_in( 'administrator' );

		$html = $this->render( 'sco_test_flat' );

		$this->assertStringContainsString( 'No posts found.', $html );
		$this->assertStringNotContainsString( 'simple-content-order-list', $html );
		$this->assertStringNotContainsString( 'simple-content-order-save', $html, 'Nothing to save.' );
	}

	/**
	 * Opening the page retries an initialization that failed earlier.
	 */
	public function test_opening_the_page_retries_a_failed_initialization(): void {
		$this->log_in( 'administrator' );
		$older = $this->create_post( 50, 'publish', '2020-01-01 10:00:00' );
		$newer = $this->create_post( 50, 'publish', '2024-01-01 10:00:00' );

		// Ordinabile but out of the initialized record, as after a failed initialization.
		update_option( INITIALIZED_OPTION, array( 'post', 'sco_test_custom_caps' ), false );
		$this->assertFalse( is_initialized_post_type( 'sco_test_flat' ) );

		$this->load( 'sco_test_flat' );

		$this->assertTrue( is_initialized_post_type( 'sco_test_flat' ) );
		$this->assertSame( 0, get_post( $newer )->menu_order );
		$this->assertSame( 1, get_post( $older )->menu_order );

		// Once initialized, opening it again leaves the order alone.
		wp_update_post(
			array(
				'ID'         => $older,
				'menu_order' => -1,
			)
		);
		$this->load( 'sco_test_flat' );
		$this->assertSame( -1, get_post( $older )->menu_order );
	}

	/**
	 * The list reads only the columns it needs: heavy content never reaches memory or the cache.
	 */
	public function test_list_leaves_heavy_content_out_of_memory_and_cache(): void {
		$content = str_repeat( 'Heavy content. ', 7000 );
		$ids     = self::factory()->post->create_many(
			100,
			array(
				'post_type'    => 'sco_test_flat',
				'post_content' => $content,
				'post_excerpt' => 'Excerpt',
			)
		);
		wp_cache_flush();

		$before = memory_get_usage();
		$posts  = get_manual_order_posts( 'sco_test_flat' );
		$growth = memory_get_usage() - $before;

		$this->assertCount( 100, $posts );
		// The content alone is ~10 MB.
		$this->assertLessThan( 1024 * 1024, $growth, sprintf( 'The list took %d KB.', $growth / 1024 ) );

		$post = $posts[0];
		$this->assertInstanceOf( \WP_Post::class, $post );
		$this->assertSame( '', $post->post_content );
		$this->assertSame( '', $post->post_excerpt );
		$this->assertContains( $post->ID, $ids );
		$this->assertIsInt( $post->ID );
		$this->assertIsInt( $post->menu_order );
		$this->assertSame( 'sco_test_flat', $post->post_type );
		$this->assertSame( 'publish', $post->post_status );
		$this->assertNotSame( '', $post->post_title );
		$this->assertFalse( wp_cache_get( $post->ID, 'posts' ), 'Light posts must not be cached as full ones.' );

		// get_post() keeps the light object as it is, without reloading it.
		$this->assertSame( $post, get_post( $post ) );
	}

	/**
	 * The Edit link shows only for posts the user may edit, and honours the core filter.
	 */
	public function test_edit_link_follows_edit_post_and_its_filter(): void {
		// Created before logging in, so they belong to someone else.
		$private = $this->create_post( 0, 'private' );
		$public  = $this->create_post( 1, 'publish' );
		$this->log_in( 'editor' );
		// A user-level false overrides the role's grant.
		wp_get_current_user()->add_cap( 'edit_private_posts', false );

		$filter = static fn( $link, $id ) => $id === $public ? $link . '&filtered=1' : $link;
		add_filter( 'get_edit_post_link', $filter, 10, 2 );
		$html   = $this->render( 'sco_test_flat' );
		remove_filter( 'get_edit_post_link', $filter, 10 );

		$this->assertSame( 1, substr_count( $html, 'class="simple-content-order-item-edit"' ) );
		$this->assertStringContainsString( 'href="' . esc_url( admin_url( 'post.php?post=' . $public . '&action=edit&filtered=1' ) ) . '"', $html );
		$this->assertMatchesRegularExpression( '#data-id="' . $private . '"[^>]*>(?:(?!</li>).)*Private(?:(?!</li>).)*</li>#s', $html );
		$this->assertDoesNotMatchRegularExpression( '#data-id="' . $private . '"[^>]*>(?:(?!</li>).)*simple-content-order-item-edit#s', $html );
	}

	/**
	 * Each row carries its publication date as `post_date`, in the site's time,
	 * the field initialize_manual_order() sorts by: "Reset order" sorts by it.
	 */
	public function test_each_row_carries_its_local_publication_date(): void {
		update_option( 'timezone_string', 'Europe/Rome' );
		$this->log_in( 'editor' );
		$post = $this->create_post( 0, 'publish', '2024-07-01 10:00:00' );
		$this->assertSame( '2024-07-01 08:00:00', get_post( $post )->post_date_gmt, 'The site time must differ from GMT.' );

		$html = $this->render( 'sco_test_flat' );

		$this->assertSame( 1, preg_match( '#<li\b[^>]*\bdata-id="' . $post . '"[^>]*>#', $html, $row ) );
		$this->assertStringContainsString( ' data-date="2024-07-01 10:00:00"', $row[0] );
	}

	/**
	 * Each move button shows its Phosphor bold icon as inline SVG in the text
	 * colour, hidden from screen readers, with its name and tooltip as before.
	 */
	public function test_move_buttons_show_phosphor_icons_as_inline_svg(): void {
		$this->log_in( 'editor' );
		$post = $this->create_post( 0 );

		$xpath   = $this->dom( $this->render( 'sco_test_flat' ) );
		$buttons = $xpath->query( '//li[@data-id="' . $post . '"]//div[@class="simple-content-order-item-move"]/button' );

		$this->assertSame( 4, $buttons->length );
		$this->assertSame( 0, $xpath->query( '//*[contains(@class, "dashicons")]' )->length );

		$title = get_the_title( $post );
		$names = array(
			'top'    => 'Move “' . $title . '” to the top',
			'up'     => 'Move “' . $title . '” up',
			'down'   => 'Move “' . $title . '” down',
			'bottom' => 'Move “' . $title . '” to the bottom',
		);
		foreach ( array_keys( $names ) as $index => $direction ) {
			$button = $buttons->item( $index );
			$this->assertStringContainsString( 'simple-content-order-move-' . $direction, $button->getAttribute( 'class' ) );
			$this->assertSame( $names[ $direction ], $button->getAttribute( 'title' ) );
			$this->assertSame( $names[ $direction ], trim( $xpath->query( './span[@class="screen-reader-text"]', $button )->item( 0 )->textContent ) );
			$this->assertSame( 'disabled', $button->getAttribute( 'disabled' ) );

			$svgs = $xpath->query( './*[local-name()="svg"]', $button );
			$this->assertSame( 1, $svgs->length, $direction );
			$svg = $svgs->item( 0 );
			$this->assertSame( 'currentColor', $svg->getAttribute( 'fill' ) );
			$this->assertSame( 'true', $svg->getAttribute( 'aria-hidden' ) );
			// The HTML parser lowercases attribute names.
			$this->assertSame( '0 0 256 256', $svg->getAttribute( 'viewbox' ) );
			$this->assertSame( MOVE_ICONS[ $direction ], $xpath->query( './*[local-name()="path"]', $svg )->item( 0 )->getAttribute( 'd' ) );
		}

		// The four Phosphor bold v2 icons: arrow-line-up, caret-up, caret-down, arrow-line-down.
		$this->assertSame(
			array(
				'top'    => 'M208.49,143.51a12,12,0,0,1-17,17L140,109V224a12,12,0,0,1-24,0V109L64.49,160.49a12,12,0,0,1-17-17l72-72a12,12,0,0,1,17,0ZM216,28H40a12,12,0,0,0,0,24H216a12,12,0,0,0,0-24Z',
				'up'     => 'M216.49,168.49a12,12,0,0,1-17,0L128,97,56.49,168.49a12,12,0,0,1-17-17l80-80a12,12,0,0,1,17,0l80,80A12,12,0,0,1,216.49,168.49Z',
				'down'   => 'M216.49,104.49l-80,80a12,12,0,0,1-17,0l-80-80a12,12,0,0,1,17-17L128,159l71.51-71.52a12,12,0,0,1,17,17Z',
				'bottom' => 'M47.51,112.49a12,12,0,0,1,17-17L116,147V32a12,12,0,0,1,24,0V147l51.51-51.52a12,12,0,0,1,17,17l-72,72a12,12,0,0,1-17,0ZM216,204H40a12,12,0,0,0,0,24H216a12,12,0,0,0,0-24Z',
			),
			MOVE_ICONS
		);
	}

	/**
	 * The icons ship as the four SVG in the PHP: no icon font, no image file, and
	 * the readme credits Phosphor and its MIT license.
	 */
	public function test_icons_need_no_asset_and_are_credited_in_the_readme(): void {
		$root = dirname( PLUGIN_FILE );
		$css  = (string) file_get_contents( $root . '/assets/css/reorder.css' ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Local file read in a test.

		$this->assertStringNotContainsString( '@font-face', $css );
		$this->assertStringNotContainsString( 'url(', $css );
		$this->assertStringNotContainsString( 'dashicons', $css );
		// No icon or font file anywhere under assets/.
		$files = new \RecursiveIteratorIterator( new \RecursiveDirectoryIterator( $root . '/assets', \FilesystemIterator::SKIP_DOTS ) );
		$found = array();
		foreach ( $files as $file ) {
			if ( in_array( strtolower( $file->getExtension() ), array( 'svg', 'woff', 'woff2', 'ttf', 'eot', 'otf' ), true ) ) {
				$found[] = $file->getPathname();
			}
		}
		$this->assertSame( array(), $found );

		$readme = (string) file_get_contents( $root . '/readme.txt' ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Local file read in a test.
		$this->assertMatchesRegularExpression( '/Phosphor Icons.*MIT license.*Copyright \\(c\\) 2023 Phosphor Icons/', $readme );
		$this->assertStringContainsString( 'https://github.com/phosphor-icons/core/blob/main/LICENSE', $readme );
	}

	/**
	 * Next to the list, a box titled "Order" holds "Save order" with its spinner,
	 * then "Reset order" apart, text only; the notice sits outside it, before the list.
	 */
	public function test_sidebar_holds_the_actions_and_the_notice_sits_above_the_list(): void {
		$this->log_in( 'editor' );
		$this->create_post( 0 );

		$xpath = $this->dom( $this->render( 'sco_test_flat' ) );

		// The instructions stay right under the title.
		$this->assertSame( 'description', $xpath->query( '//h1[@id="simple-content-order-title"]/following-sibling::*[1]' )->item( 0 )->getAttribute( 'class' ) );

		$sidebar = $xpath->query( '//div[contains(concat(" ", @class, " "), " simple-content-order-sidebar ")]' );
		$this->assertSame( 1, $sidebar->length );
		$sidebar = $sidebar->item( 0 );
		$this->assertStringContainsString( 'postbox', $sidebar->getAttribute( 'class' ) );
		$this->assertSame( 'Order', trim( $xpath->query( './h2', $sidebar )->item( 0 )->textContent ) );

		$save = $xpath->query( './/div[@class="simple-content-order-save-action"]/*', $sidebar );
		$this->assertSame( 2, $save->length );
		$this->assertSame( 'simple-content-order-save', $save->item( 0 )->getAttribute( 'id' ) );
		$this->assertSame( 'button button-primary', $save->item( 0 )->getAttribute( 'class' ) );
		$this->assertSame( 'spinner', $save->item( 1 )->getAttribute( 'class' ) );

		$reset = $xpath->query( './/div[@class="simple-content-order-reset-action"]/button', $sidebar );
		$this->assertSame( 1, $reset->length );
		$this->assertSame( 'simple-content-order-reset', $reset->item( 0 )->getAttribute( 'id' ) );
		$this->assertStringNotContainsString( 'button-primary', $reset->item( 0 )->getAttribute( 'class' ) );

		// Text only.
		$this->assertSame( 0, $xpath->query( './/*[local-name()="svg" or local-name()="img" or contains(@class, "dashicons")]', $sidebar )->length );

		// The notice: not in the sidebar, before the list, hidden until there is a message.
		$notice = $xpath->query( '//*[@id="simple-content-order-notice"]' )->item( 0 );
		$this->assertSame( 0, $xpath->query( './/*[@id="simple-content-order-notice"]', $sidebar )->length );
		$this->assertSame( 1, $xpath->query( 'following::ol[@id="simple-content-order-list"]', $notice )->length );
		$this->assertTrue( $notice->hasAttribute( 'hidden' ) );
	}

	/**
	 * Parses the HTML of a page for XPath queries.
	 *
	 * @param string $html HTML fragment.
	 * @return \DOMXPath
	 */
	private function dom( string $html ): \DOMXPath {
		$document = new \DOMDocument();
		$previous = libxml_use_internal_errors( true );
		$document->loadHTML( '<?xml encoding="UTF-8"><body>' . $html . '</body>' );
		libxml_clear_errors();
		libxml_use_internal_errors( $previous );

		return new \DOMXPath( $document );
	}

	/**
	 * Rendering ~1000 rows runs a bounded number of queries, well within a request's time.
	 *
	 * Neither the list nor the rows (edit capability, edit link) load a post one by one.
	 */
	public function test_rendering_1000_posts_is_fast(): void {
		global $wpdb;

		$this->log_in( 'editor' );
		$count = 1000;
		for ( $i = 0; $i < $count; $i++ ) {
			$this->create_post( $i );
		}
		wp_cache_flush();

		$queries = $wpdb->num_queries;
		$start   = microtime( true );
		$html    = $this->render( 'sco_test_flat' );
		$elapsed = microtime( true ) - $start;
		$queries = $wpdb->num_queries - $queries;

		$this->assertSame( $count, substr_count( $html, 'class="simple-content-order-item"' ) );
		// No query per row.
		$this->assertLessThanOrEqual( 20, $queries, "Rendering ran {$queries} queries." );
		$this->assertLessThan( 2.0, $elapsed, sprintf( 'Rendering took %.2f s.', $elapsed ) );
	}
}
