<?php
/**
 * Tests for `orderby=manual`, the explicit request for the ordine manuale.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder\Tests;

use WP_Query;
use WP_REST_Request;
use WP_UnitTestCase;

use const SimpleContentOrder\SETTINGS_OPTION;

/**
 * WP_Query, get_posts(), the REST API and the Query Loop block can ask for the ordine manuale with `orderby=manual`.
 */
class ManualOrderbyTest extends WP_UnitTestCase {

	/**
	 * Registers the post types the tests query, and makes Posts and Flat items ordinabili.
	 */
	public function set_up(): void {
		parent::set_up();

		// The fixtures set each menu_order by hand; placing new posts first is covered
		// by NewPostOrderTest. The hook comes back after each test.
		remove_action( 'transition_post_status', 'SimpleContentOrder\\on_post_status_transition' );

		foreach ( array(
			'sco_test_flat'  => 'Flat items',
			'sco_test_other' => 'Other items',
		) as $slug => $label ) {
			register_post_type(
				$slug,
				array(
					'label'        => $label,
					'public'       => true,
					'show_ui'      => true,
					'show_in_rest' => true,
				)
			);
		}

		// Enabled before any post exists, so the initial order seeds nothing and each test sets its own menu_order.
		update_option( SETTINGS_OPTION, array( 'post', 'sco_test_flat' ) );
	}

	/**
	 * Unregisters the test post types and drops the REST server, so the next one reads the routes again.
	 */
	public function tear_down(): void {
		unregister_post_type( 'sco_test_flat' );
		unregister_post_type( 'sco_test_other' );
		$GLOBALS['wp_rest_server'] = null; // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedVariableFound -- Core's REST server, reset so the next test builds the routes again.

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
	 * Returns the titles of posts, in order.
	 *
	 * @param array<int, \WP_Post|int> $posts Posts or post IDs.
	 * @return string[] Titles.
	 */
	private function titles( array $posts ): array {
		return array_map( static fn( $post ): string => get_the_title( $post ), $posts );
	}

	/**
	 * Fetches the posts collection of a post type through the REST API.
	 *
	 * @param string               $rest_base REST base of the post type.
	 * @param array<string, mixed> $params    Query parameters.
	 * @return \WP_REST_Response Response.
	 */
	private function rest_get( string $rest_base, array $params ): \WP_REST_Response {
		$request = new WP_REST_Request( 'GET', '/wp/v2/' . $rest_base );
		$request->set_query_params( $params );

		return rest_get_server()->dispatch( $request );
	}

	/**
	 * Renders a Query Loop block that lists the titles of a post type.
	 *
	 * @param array<string, mixed> $query The block's `query` attribute.
	 * @return string[] Titles, in the order shown.
	 */
	private function render_query_loop( array $query ): array {
		$attributes = array(
			'queryId' => 1,
			'query'   => array_merge(
				array(
					'perPage' => 10,
					'inherit' => false,
				),
				$query
			),
		);
		$html       = do_blocks( '<!-- wp:query ' . wp_json_encode( $attributes ) . ' --><!-- wp:post-template --><!-- wp:post-title /--><!-- /wp:post-template --><!-- /wp:query -->' );

		preg_match_all( '#<h2[^>]*>(.*?)</h2>#', $html, $matches );

		return $matches[1];
	}

	/**
	 * WP_Query and get_posts() with orderby=manual follow the ordine manuale and ignore order.
	 */
	public function test_wp_query_and_get_posts_with_manual_orderby_follow_manual_order(): void {
		$this->create_posts();

		foreach ( array( 'ASC', 'DESC' ) as $order ) {
			$args = array(
				'post_type' => 'sco_test_flat',
				'orderby'   => 'manual',
				'order'     => $order,
			);

			$this->assertSame( array( 'B', 'C', 'A' ), $this->titles( ( new WP_Query( $args ) )->posts ), "WP_Query, order $order" );
			$this->assertSame( array( 'B', 'C', 'A' ), $this->titles( get_posts( $args ) ), "get_posts(), order $order" );
		}
	}

	/**
	 * Posts sharing a menu_order follow the tie-break of the Pagina Ordina: newest first, then highest ID first.
	 */
	public function test_manual_orderby_uses_the_tie_break_of_the_reorder_page(): void {
		$older    = $this->create_post( 'Older', '2020-01-01 10:00:00', 1 );
		$first    = $this->create_post( 'Same date, lower ID', '2022-01-01 10:00:00', 1 );
		$second   = $this->create_post( 'Same date, higher ID', '2022-01-01 10:00:00', 1 );
		$newest   = $this->create_post( 'Newest', '2024-01-01 10:00:00', 1 );
		$leading  = $this->create_post( 'Leading', '2019-01-01 10:00:00', 0 );
		$trailing = $this->create_post( 'Trailing', '2023-01-01 10:00:00', 2 );

		$ids = get_posts(
			array(
				'post_type'   => 'sco_test_flat',
				'orderby'     => 'manual',
				'order'       => 'ASC',
				'fields'      => 'ids',
				'numberposts' => -1,
			)
		);

		$this->assertSame( array( $leading, $newest, $second, $first, $older, $trailing ), array_map( 'intval', $ids ) );
	}

	/**
	 * With orderby=manual a sticky post stays where the ordine manuale puts it, also on the blog home.
	 */
	public function test_sticky_post_stays_in_place_with_manual_orderby(): void {
		$ids = $this->create_posts( 'post' );
		stick_post( $ids['C'] );

		$this->go_to( add_query_arg( 'orderby', 'manual', home_url( '/' ) ) );

		$this->assertTrue( is_home() );
		$this->assertSame( array( 'B', 'C', 'A' ), $this->titles( $GLOBALS['wp_query']->posts ) );
		$this->assertTrue( (bool) $GLOBALS['wp_query']->get( 'ignore_sticky_posts' ) );
	}

	/**
	 * Orderby=manual on a post type that is not ordinabile, alone or with one that is, keeps the date order.
	 */
	public function test_manual_orderby_on_post_type_not_sortable_is_ignored(): void {
		$this->create_posts( 'sco_test_other' );

		$alone = get_posts(
			array(
				'post_type' => 'sco_test_other',
				'orderby'   => 'manual',
			)
		);
		$mixed = new WP_Query(
			array(
				'post_type' => array( 'sco_test_flat', 'sco_test_other' ),
				'orderby'   => 'manual',
			)
		);

		$this->assertSame( array( 'A', 'C', 'B' ), $this->titles( $alone ) );
		$this->assertSame( array( 'A', 'C', 'B' ), $this->titles( $mixed->posts ) );
		$this->assertSame( 'manual', $mixed->get( 'orderby' ) );
	}

	/**
	 * Orderby=manual on a post type that was ordinabile and no longer is keeps the date order.
	 */
	public function test_manual_orderby_after_disabling_post_type_is_ignored(): void {
		$this->create_posts();
		update_option( SETTINGS_OPTION, array( 'post' ) );

		$posts = get_posts(
			array(
				'post_type' => 'sco_test_flat',
				'orderby'   => 'manual',
			)
		);

		$this->assertSame( array( 'A', 'C', 'B' ), $this->titles( $posts ) );
	}

	/**
	 * The REST API of a post type ordinabile accepts orderby=manual and returns the ordine manuale.
	 */
	public function test_rest_api_accepts_manual_orderby_for_sortable_post_type(): void {
		$this->create_posts();
		$this->create_posts( 'post' );

		foreach ( array( 'sco_test_flat', 'posts' ) as $rest_base ) {
			$response = $this->rest_get(
				$rest_base,
				array(
					'orderby' => 'manual',
					'order'   => 'asc',
				)
			);

			$this->assertSame( 200, $response->get_status(), $rest_base );
			$this->assertSame( array( 'B', 'C', 'A' ), $this->titles( wp_list_pluck( $response->get_data(), 'id' ) ), $rest_base );
		}
	}

	/**
	 * The REST API of a post type that is not ordinabile rejects orderby=manual as an invalid value.
	 */
	public function test_rest_api_rejects_manual_orderby_for_post_type_not_sortable(): void {
		$this->create_posts( 'sco_test_other' );

		$response = $this->rest_get( 'sco_test_other', array( 'orderby' => 'manual' ) );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'rest_invalid_param', $response->as_error()->get_error_code() );
		$this->assertArrayHasKey( 'orderby', $response->get_data()['data']['params'] );
	}

	/**
	 * A Query Loop block with orderBy=manual, as the toggle sets it, lists the posts in the ordine manuale.
	 */
	public function test_query_loop_block_with_manual_orderby_follows_manual_order(): void {
		$this->create_posts();

		$titles = $this->render_query_loop(
			array(
				'postType' => 'sco_test_flat',
				'orderBy'  => 'manual',
				'order'    => 'desc',
			)
		);

		$this->assertSame( array( 'B', 'C', 'A' ), $titles );
	}

	/**
	 * A Query Loop block without the toggle keeps the order it asks for.
	 */
	public function test_query_loop_block_without_manual_orderby_is_unchanged(): void {
		$this->create_posts();

		$this->assertSame( array( 'A', 'C', 'B' ), $this->render_query_loop( array( 'postType' => 'sco_test_flat' ) ) );
		$this->assertSame(
			array( 'A', 'B', 'C' ),
			$this->render_query_loop(
				array(
					'postType' => 'sco_test_flat',
					'orderBy'  => 'title',
					'order'    => 'asc',
				)
			)
		);
	}
}
