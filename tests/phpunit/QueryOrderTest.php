<?php
/**
 * Tests for the ordine manuale applied to queries.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder\Tests;

use WP_Query;
use WP_UnitTestCase;

use const SimpleContentOrder\SETTINGS_OPTION;

/**
 * Queries with no orderby on a post type ordinabile follow the ordine manuale; the others are left alone.
 */
class QueryOrderTest extends WP_UnitTestCase {

	/**
	 * Registers the post types and taxonomy the tests query, and makes Posts and Flat items ordinabili.
	 */
	public function set_up(): void {
		parent::set_up();

		// The fixtures set each menu_order by hand; placing new posts first is covered
		// by NewPostOrderTest. The hook comes back after each test.
		remove_action( 'transition_post_status', 'SimpleContentOrder\\on_post_status_transition' );

		register_post_type(
			'sco_test_flat',
			array(
				'label'       => 'Flat items',
				'public'      => true,
				'show_ui'     => true,
				'has_archive' => true,
			)
		);
		register_post_type(
			'sco_test_other',
			array(
				'label'       => 'Other items',
				'public'      => true,
				'show_ui'     => true,
				'has_archive' => true,
			)
		);
		register_taxonomy(
			'sco_test_genre',
			array( 'sco_test_flat' ),
			array(
				'public' => true,
			)
		);

		$this->set_permalink_structure( '/%postname%/' );

		// Enabled before any post exists, so the initial order seeds nothing and each test sets its own menu_order.
		update_option( SETTINGS_OPTION, array( 'post', 'sco_test_flat' ) );
	}

	/**
	 * Unregisters the test post types and taxonomy and clears the request.
	 */
	public function tear_down(): void {
		unset( $_GET['post_type'], $_GET['orderby'], $_GET['order'] );
		set_current_screen( 'front' );
		unregister_taxonomy( 'sco_test_genre' );
		unregister_taxonomy( 'sco_test_shared' );
		unregister_post_type( 'sco_test_flat' );
		unregister_post_type( 'sco_test_other' );

		parent::tear_down();
	}

	/**
	 * Creates a published post.
	 *
	 * @param string $title      Title.
	 * @param string $date       Publication date, `Y-m-d H:i:s`.
	 * @param int    $menu_order menu_order.
	 * @param string $post_type  Post type slug.
	 * @return int Post ID.
	 */
	private function create_post( string $title, string $date, int $menu_order, string $post_type = 'sco_test_flat' ): int {
		return self::factory()->post->create(
			array(
				'post_type'   => $post_type,
				'post_title'  => $title,
				'post_date'   => $date,
				'menu_order'  => $menu_order,
				'post_status' => 'publish',
			)
		);
	}

	/**
	 * Creates three posts whose ordine manuale (B, C, A) differs from their date
	 * order (A, C, B) and from their title order (A, B, C).
	 *
	 * @param string $post_type Post type slug.
	 * @return array<string, int> Post IDs keyed by title.
	 */
	private function create_posts( string $post_type = 'sco_test_flat' ): array {
		return array(
			'A' => $this->create_post( 'A', '2024-01-01 10:00:00', 2, $post_type ),
			'B' => $this->create_post( 'B', '2020-01-01 10:00:00', 0, $post_type ),
			'C' => $this->create_post( 'C', '2022-01-01 10:00:00', 1, $post_type ),
		);
	}

	/**
	 * Returns the titles of the posts a query found, in order.
	 *
	 * @param WP_Query $query Query that ran.
	 * @return string[] Titles.
	 */
	private function titles( WP_Query $query ): array {
		return array_map( static fn( $post ): string => get_the_title( $post ), $query->posts );
	}

	/**
	 * Runs the admin list query of a post type, as edit.php does.
	 *
	 * @param string                $post_type Post type slug.
	 * @param array<string, string> $request   Extra request arguments, e.g. orderby.
	 * @return WP_Query The main query.
	 */
	private function admin_list_query( string $post_type, array $request = array() ): WP_Query {
		require_once ABSPATH . 'wp-admin/includes/post.php';

		set_current_screen( 'edit-' . $post_type );
		$_GET = array_merge( array( 'post_type' => $post_type ), $request );
		wp_edit_posts_query();

		return $GLOBALS['wp_query'];
	}

	/**
	 * A custom WP_Query with no orderby follows the ordine manuale.
	 */
	public function test_custom_query_without_orderby_follows_manual_order(): void {
		$this->create_posts();

		$query = new WP_Query( array( 'post_type' => 'sco_test_flat' ) );

		$this->assertSame( array( 'B', 'C', 'A' ), $this->titles( $query ) );
	}

	/**
	 * The front-end main query of a post type archive follows the ordine manuale.
	 */
	public function test_archive_main_query_follows_manual_order(): void {
		$this->create_posts();

		$this->go_to( get_post_type_archive_link( 'sco_test_flat' ) );

		$this->assertTrue( is_post_type_archive( 'sco_test_flat' ) );
		$this->assertSame( array( 'B', 'C', 'A' ), $this->titles( $GLOBALS['wp_query'] ) );
	}

	/**
	 * The front-end main query of a taxonomy archive, which names no post type, follows the ordine manuale.
	 */
	public function test_taxonomy_archive_main_query_follows_manual_order(): void {
		$ids  = $this->create_posts();
		$term = self::factory()->term->create(
			array(
				'taxonomy' => 'sco_test_genre',
				'name'     => 'Poetry',
			)
		);
		foreach ( $ids as $id ) {
			wp_set_object_terms( $id, $term, 'sco_test_genre' );
		}

		$this->go_to( get_term_link( $term, 'sco_test_genre' ) );

		$this->assertTrue( is_tax( 'sco_test_genre' ) );
		$this->assertSame( array( 'B', 'C', 'A' ), $this->titles( $GLOBALS['wp_query'] ) );
	}

	/**
	 * A query that sets only order, with no orderby, follows the ordine manuale and ignores order.
	 */
	public function test_order_without_orderby_follows_manual_order(): void {
		$this->create_posts();

		$query = new WP_Query(
			array(
				'post_type' => 'sco_test_flat',
				'order'     => 'ASC',
			)
		);
		$this->go_to( add_query_arg( 'order', 'asc', get_post_type_archive_link( 'sco_test_flat' ) ) );

		$this->assertSame( array( 'B', 'C', 'A' ), $this->titles( $query ) );
		$this->assertSame( array( 'B', 'C', 'A' ), $this->titles( $GLOBALS['wp_query'] ) );
	}

	/**
	 * The archive of a taxonomy shared with attachments fetches attachments too, as in WordPress, so it keeps the native date order.
	 */
	public function test_taxonomy_archive_shared_with_attachments_is_unchanged(): void {
		// Registered on image attachments only: get_object_taxonomies( 'attachment' ) misses it, get_taxonomies_for_attachments() finds it.
		register_taxonomy(
			'sco_test_shared',
			array( 'sco_test_flat', 'attachment:image' ),
			array(
				'public' => true,
			)
		);
		$ids  = $this->create_posts();
		$term = self::factory()->term->create(
			array(
				'taxonomy' => 'sco_test_shared',
				'name'     => 'Shared',
			)
		);
		flush_rewrite_rules();
		foreach ( $ids as $id ) {
			wp_set_object_terms( $id, $term, 'sco_test_shared' );
		}

		$this->go_to( get_term_link( $term, 'sco_test_shared' ) );

		$this->assertTrue( is_tax( 'sco_test_shared' ) );
		$this->assertSame( array( 'A', 'C', 'B' ), $this->titles( $GLOBALS['wp_query'] ) );
	}

	/**
	 * The admin list of a post type ordinabile follows the ordine manuale.
	 */
	public function test_admin_list_query_follows_manual_order(): void {
		$this->create_posts();

		$query = $this->admin_list_query( 'sco_test_flat' );

		$this->assertSame( array( 'B', 'C', 'A' ), $this->titles( $query ) );
	}

	/**
	 * Sorting the admin list by a column keeps the sort asked for.
	 */
	public function test_admin_list_sorted_by_column_keeps_that_sort(): void {
		$this->create_posts();

		$query = $this->admin_list_query(
			'sco_test_flat',
			array(
				'orderby' => 'title',
				'order'   => 'asc',
			)
		);

		$this->assertSame( array( 'A', 'B', 'C' ), $this->titles( $query ) );
	}

	/**
	 * A custom WP_Query with an explicit orderby keeps it.
	 */
	public function test_custom_query_with_orderby_keeps_it(): void {
		$this->create_posts();

		$by_date  = new WP_Query(
			array(
				'post_type' => 'sco_test_flat',
				'orderby'   => 'date',
			)
		);
		$by_title = new WP_Query(
			array(
				'post_type' => 'sco_test_flat',
				'orderby'   => 'title',
				'order'     => 'ASC',
			)
		);

		$this->assertSame( array( 'A', 'C', 'B' ), $this->titles( $by_date ) );
		$this->assertSame( array( 'A', 'B', 'C' ), $this->titles( $by_title ) );
	}

	/**
	 * An orderby in the request of a front-end archive is kept.
	 */
	public function test_archive_main_query_with_orderby_keeps_it(): void {
		$this->create_posts();

		$this->go_to( add_query_arg( 'orderby', 'date', get_post_type_archive_link( 'sco_test_flat' ) ) );

		$this->assertSame( array( 'A', 'C', 'B' ), $this->titles( $GLOBALS['wp_query'] ) );
	}

	/**
	 * An orderby set by another pre_get_posts callback at the default priority is kept.
	 */
	public function test_orderby_set_by_another_callback_is_kept(): void {
		$this->create_posts();

		$set_title = static function ( WP_Query $query ): void {
			$query->set( 'orderby', 'title' );
			$query->set( 'order', 'ASC' );
		};
		add_action( 'pre_get_posts', $set_title );

		$query = new WP_Query( array( 'post_type' => 'sco_test_flat' ) );

		remove_action( 'pre_get_posts', $set_title );
		$this->assertSame( array( 'A', 'B', 'C' ), $this->titles( $query ) );
	}

	/**
	 * Queries on a post type that is not ordinabile keep the native date order.
	 */
	public function test_query_on_post_type_not_sortable_is_unchanged(): void {
		$this->create_posts( 'sco_test_other' );

		$query = new WP_Query( array( 'post_type' => 'sco_test_other' ) );
		$admin = $this->admin_list_query( 'sco_test_other' );

		$this->assertSame( array( 'A', 'C', 'B' ), $this->titles( $query ) );
		$this->assertSame( array( 'A', 'C', 'B' ), $this->titles( $admin ) );
	}

	/**
	 * The archive of a post type that is not ordinabile keeps the native date order.
	 */
	public function test_archive_of_post_type_not_sortable_is_unchanged(): void {
		$this->create_posts( 'sco_test_other' );

		$this->go_to( get_post_type_archive_link( 'sco_test_other' ) );

		$this->assertSame( array( 'A', 'C', 'B' ), $this->titles( $GLOBALS['wp_query'] ) );
	}

	/**
	 * A query mixing an ordinabile post type with one that is not keeps the native date order.
	 */
	public function test_query_mixing_sortable_and_not_sortable_post_types_is_unchanged(): void {
		$this->create_post( 'A', '2024-01-01 10:00:00', 2 );
		$this->create_post( 'B', '2020-01-01 10:00:00', 0, 'sco_test_other' );
		$this->create_post( 'C', '2022-01-01 10:00:00', 1 );

		$query = new WP_Query( array( 'post_type' => array( 'sco_test_flat', 'sco_test_other' ) ) );

		$this->assertSame( array( 'A', 'C', 'B' ), $this->titles( $query ) );
	}

	/**
	 * Disabling a post type ordinabile brings its queries back to the native date order.
	 */
	public function test_query_after_disabling_post_type_is_unchanged(): void {
		$this->create_posts();
		update_option( SETTINGS_OPTION, array( 'post' ) );

		$query = new WP_Query( array( 'post_type' => 'sco_test_flat' ) );

		$this->assertSame( array( 'A', 'C', 'B' ), $this->titles( $query ) );
	}

	/**
	 * Searches and feeds, which have an order of their own, keep it.
	 */
	public function test_search_and_feed_keep_native_order(): void {
		$this->create_posts();

		$search = new WP_Query(
			array(
				'post_type' => 'sco_test_flat',
				's'         => 'content', // Every factory post has "Post content N" as its content.
			)
		);
		$this->go_to( get_post_type_archive_feed_link( 'sco_test_flat' ) );

		$this->assertSame( array( 'A', 'C', 'B' ), $this->titles( $search ) );
		$this->assertTrue( is_feed() );
		$this->assertSame( array( 'A', 'C', 'B' ), $this->titles( $GLOBALS['wp_query'] ) );
	}

	/**
	 * On the blog home following the ordine manuale a sticky post stays in its place.
	 */
	public function test_sticky_post_stays_in_place_with_manual_order(): void {
		$ids = $this->create_posts( 'post' );
		stick_post( $ids['C'] );

		$this->go_to( home_url( '/' ) );

		$this->assertTrue( is_home() );
		$this->assertSame( array( 'B', 'C', 'A' ), $this->titles( $GLOBALS['wp_query'] ) );
	}

	/**
	 * On the blog home with an explicit orderby a sticky post goes to the top, as in WordPress.
	 */
	public function test_sticky_post_goes_to_top_with_explicit_orderby(): void {
		$ids = $this->create_posts( 'post' );
		stick_post( $ids['B'] );

		$this->go_to( add_query_arg( 'orderby', 'date', home_url( '/' ) ) );

		$this->assertTrue( is_home() );
		$this->assertSame( array( 'B', 'A', 'C' ), $this->titles( $GLOBALS['wp_query'] ) );
	}

	/**
	 * Posts sharing a menu_order follow the initial order: newest first, then highest ID first.
	 */
	public function test_ties_on_menu_order_are_deterministic(): void {
		$older    = $this->create_post( 'Older', '2020-01-01 10:00:00', 1 );
		$first    = $this->create_post( 'Same date, lower ID', '2022-01-01 10:00:00', 1 );
		$second   = $this->create_post( 'Same date, higher ID', '2022-01-01 10:00:00', 1 );
		$newest   = $this->create_post( 'Newest', '2024-01-01 10:00:00', 1 );
		$leading  = $this->create_post( 'Leading', '2019-01-01 10:00:00', 0 );
		$trailing = $this->create_post( 'Trailing', '2023-01-01 10:00:00', 2 );
		$this->assertLessThan( $second, $first );

		$query = new WP_Query(
			array(
				'post_type' => 'sco_test_flat',
				'fields'    => 'ids',
			)
		);

		$this->assertSame( array( $leading, $newest, $second, $first, $older, $trailing ), array_map( 'intval', $query->posts ) );
	}
}
