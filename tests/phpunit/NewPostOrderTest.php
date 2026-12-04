<?php
/**
 * Tests for placing new posts at the top of the ordine manuale.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder\Tests;

use WP_UnitTestCase;

use function SimpleContentOrder\get_manual_order_posts;
use function SimpleContentOrder\save_manual_order;

use const SimpleContentOrder\INITIALIZED_OPTION;
use const SimpleContentOrder\MANUAL_ORDERBY;
use const SimpleContentOrder\SETTINGS_OPTION;

/**
 * A post created in a post type ordinabile comes first; nothing else moves.
 */
class NewPostOrderTest extends WP_UnitTestCase {

	/**
	 * Registers the post types and makes sco_test_flat and Posts ordinabili.
	 */
	public function set_up(): void {
		parent::set_up();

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
					'supports'     => array( 'title', 'editor', 'page-attributes' ),
				)
			);
		}

		update_option( INITIALIZED_OPTION, array( 'post', 'sco_test_flat' ), false );
		update_option( SETTINGS_OPTION, array( 'post', 'sco_test_flat' ) );
	}

	/**
	 * Unregisters the test post types.
	 */
	public function tear_down(): void {
		unregister_post_type( 'sco_test_flat' );
		unregister_post_type( 'sco_test_other' );

		parent::tear_down();
	}

	/**
	 * Creates a post.
	 *
	 * @param array<string, mixed> $args Post fields.
	 * @return int Post ID.
	 */
	private function create_post( array $args = array() ): int {
		return self::factory()->post->create(
			array_merge(
				array(
					'post_type'   => 'sco_test_flat',
					'post_status' => 'publish',
				),
				$args
			)
		);
	}

	/**
	 * Creates three posts in the ordine manuale A, B, C (menu_order 0, 1, 2).
	 *
	 * Written straight to the database, as the Pagina Ordina saves them.
	 *
	 * @param string $post_type Post type slug.
	 * @return array<string, int> Post IDs keyed by title.
	 */
	private function create_ordered_posts( string $post_type = 'sco_test_flat' ): array {
		$ids = array();
		foreach ( array( 'A', 'B', 'C' ) as $position => $title ) {
			$ids[ $title ] = $this->create_post(
				array(
					'post_type'  => $post_type,
					'post_title' => $title,
				)
			);
			$this->set_menu_order( $ids[ $title ], $position );
		}

		return $ids;
	}

	/**
	 * Writes a menu_order straight to the database.
	 *
	 * @param int $id         Post ID.
	 * @param int $menu_order menu_order.
	 */
	private function set_menu_order( int $id, int $menu_order ): void {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Test fixture.
		$wpdb->update( $wpdb->posts, array( 'menu_order' => $menu_order ), array( 'ID' => $id ) );
		clean_post_cache( $id );
	}

	/**
	 * Reads menu_order straight from the database, bypassing the post cache.
	 *
	 * @param int $id Post ID.
	 * @return int menu_order.
	 */
	private function menu_order( int $id ): int {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- The test checks the stored value.
		return (int) $wpdb->get_var( $wpdb->prepare( "SELECT menu_order FROM {$wpdb->posts} WHERE ID = %d", $id ) );
	}

	/**
	 * Returns the menu_order of each post, keyed by the given labels.
	 *
	 * @param array<string, int> $ids Post IDs keyed by label.
	 * @return array<string, int> menu_order keyed by label.
	 */
	private function menu_orders( array $ids ): array {
		return array_map( array( $this, 'menu_order' ), $ids );
	}

	/**
	 * Returns the IDs of the Pagina Ordina list, first to last.
	 *
	 * @param string $post_type Post type slug.
	 * @return int[] Post IDs.
	 */
	private function reorder_page_ids( string $post_type = 'sco_test_flat' ): array {
		return array_map( static fn( \WP_Post $post ): int => $post->ID, get_manual_order_posts( $post_type ) );
	}

	/**
	 * Returns the IDs a query following the ordine manuale fetches, first to last.
	 *
	 * @param array<string, mixed> $args Extra query arguments.
	 * @return int[] Post IDs.
	 */
	private function query_ids( array $args = array() ): array {
		$query = new \WP_Query(
			array_merge(
				array(
					'post_type'      => 'sco_test_flat',
					'post_status'    => 'any',
					'posts_per_page' => -1,
					'fields'         => 'ids',
				),
				$args
			)
		);

		return array_map( 'intval', $query->posts );
	}

	/**
	 * A post created in any status but auto-draft comes first in the Pagina Ordina
	 * and in the queries that follow the ordine manuale.
	 */
	public function test_new_post_in_any_status_comes_first(): void {
		$ids = $this->create_ordered_posts();

		foreach ( array( 'publish', 'draft', 'pending', 'private', 'future' ) as $status ) {
			$new = $this->create_post(
				array(
					'post_status' => $status,
					'post_date'   => 'future' === $status ? '2035-01-01 10:00:00' : '2010-01-01 10:00:00',
				)
			);
			$this->assertSame( $status, get_post_status( $new ) );

			$this->assertSame( $new, $this->reorder_page_ids()[0], "A new {$status} post comes first in the Pagina Ordina." );
			$this->assertSame( $new, $this->query_ids()[0], "A new {$status} post comes first in a query without orderby." );
			$this->assertSame( $new, $this->query_ids( array( 'orderby' => MANUAL_ORDERBY ) )[0], "A new {$status} post comes first with orderby=manual." );
		}

		// The old posts are still last, in their order.
		$this->assertSame( array( $ids['A'], $ids['B'], $ids['C'] ), array_slice( $this->reorder_page_ids(), -3 ) );
	}

	/**
	 * The newest of several new posts comes first; the others follow in reverse creation order.
	 */
	public function test_each_new_post_goes_above_the_previous_one(): void {
		$ids    = $this->create_ordered_posts();
		$first  = $this->create_post( array( 'post_date' => '2030-01-01 10:00:00' ) );
		$second = $this->create_post( array( 'post_date' => '2001-01-01 10:00:00' ) );

		$this->assertSame( array( $second, $first, $ids['A'], $ids['B'], $ids['C'] ), $this->reorder_page_ids() );
		$this->assertSame( array( $second, $first, $ids['A'], $ids['B'], $ids['C'] ), $this->query_ids() );
	}

	/**
	 * The new post takes one less than the lowest menu_order, negative if need be.
	 */
	public function test_new_post_takes_one_less_than_the_lowest_menu_order(): void {
		$ids = $this->create_ordered_posts();

		$new = $this->create_post();

		$this->assertSame( -1, $this->menu_order( $new ) );
		$this->assertSame( -1, get_post( $new )->menu_order, 'The post cache holds the new menu_order.' );

		// Trashed and auto-draft posts are not in the ordine manuale and don't count.
		$this->set_menu_order( $this->create_post( array( 'post_status' => 'trash' ) ), -50 );
		$this->set_menu_order( $this->create_post( array( 'post_status' => 'auto-draft' ) ), -60 );
		$this->set_menu_order( $ids['C'], -10 );

		$this->assertSame( -11, $this->menu_order( $this->create_post() ) );
	}

	/**
	 * The first post of a post type gets 0, whatever menu_order it was created with.
	 */
	public function test_first_post_of_a_post_type_gets_zero(): void {
		$this->assertSame( 0, $this->menu_order( $this->create_post( array( 'menu_order' => 7 ) ) ) );
	}

	/**
	 * A post created with an explicit menu_order still comes first (duplicates, imports).
	 */
	public function test_new_post_with_a_menu_order_still_comes_first(): void {
		$this->create_ordered_posts();

		$new = $this->create_post( array( 'menu_order' => 2 ) );

		$this->assertSame( $new, $this->reorder_page_ids()[0] );
	}

	/**
	 * Creating posts leaves the menu_order of the existing posts as it was.
	 */
	public function test_existing_posts_keep_their_menu_order(): void {
		$ids = $this->create_ordered_posts();
		$this->set_menu_order( $ids['B'], 5 );
		$before = $this->menu_orders( $ids );

		$this->create_post();
		$this->create_post( array( 'post_status' => 'draft' ) );
		wp_update_post(
			array(
				'ID'          => self::factory()->post->create(
					array(
						'post_type'   => 'sco_test_flat',
						'post_status' => 'auto-draft',
					)
				),
				'post_status' => 'draft',
			)
		);

		$this->assertSame( $before, $this->menu_orders( $ids ) );
	}

	/**
	 * An auto-draft stays out of the order; its first save puts it first, as in the editors.
	 */
	public function test_auto_draft_comes_first_when_first_saved(): void {
		$ids = $this->create_ordered_posts();
		// Below 0, so a saved auto-draft left at 0 would not come first.
		$this->set_menu_order( $ids['A'], -1 );
		$auto = $this->create_post( array( 'post_status' => 'auto-draft' ) );

		$this->assertSame( 0, $this->menu_order( $auto ), 'An auto-draft is not placed.' );
		$this->assertNotContains( $auto, $this->reorder_page_ids() );

		wp_update_post(
			array(
				'ID'          => $auto,
				'post_title'  => 'Saved',
				'post_status' => 'draft',
			)
		);

		$this->assertSame( array( $auto, $ids['A'], $ids['B'], $ids['C'] ), $this->reorder_page_ids() );
	}

	/**
	 * The classic editor: an autosave turns the auto-draft into a draft, then
	 * "Publish" sends the Order field drawn on the auto-draft. That stale
	 * menu_order is ignored, so the post stays first.
	 */
	public function test_classic_editor_publish_after_autosave_keeps_the_post_first(): void {
		$ids = $this->create_ordered_posts();
		$this->set_menu_order( $ids['A'], -1 );
		$auto = $this->create_post( array( 'post_status' => 'auto-draft' ) );

		// The autosave (wp_autosave() through edit_post()), with the form fields.
		wp_update_post(
			array(
				'ID'                   => $auto,
				'post_title'           => 'Autosaved',
				'post_status'          => 'draft',
				'original_post_status' => 'auto-draft',
			)
		);
		$this->assertSame( -2, $this->menu_order( $auto ) );

		// "Publish", from the same form: its Order field still holds 0.
		wp_update_post(
			array(
				'ID'                   => $auto,
				'post_status'          => 'publish',
				'menu_order'           => 0,
				'original_post_status' => 'auto-draft',
			)
		);

		$this->assertSame( 'publish', get_post_status( $auto ) );
		$this->assertSame( -2, $this->menu_order( $auto ) );
		$this->assertSame( array( $auto, $ids['A'], $ids['B'], $ids['C'] ), $this->reorder_page_ids() );
	}

	/**
	 * The stale Order field yields to an order saved meanwhile in the Pagina Ordina;
	 * once the form is drawn again, the Order field is honored as an edit.
	 */
	public function test_classic_editor_form_drawn_after_creation_sets_the_menu_order(): void {
		$ids  = $this->create_ordered_posts();
		$auto = $this->create_post( array( 'post_status' => 'auto-draft' ) );
		wp_update_post(
			array(
				'ID'                   => $auto,
				'post_status'          => 'draft',
				'original_post_status' => 'auto-draft',
			)
		);
		save_manual_order( 'sco_test_flat', array( $ids['A'], $auto, $ids['B'], $ids['C'] ) );

		wp_update_post(
			array(
				'ID'                   => $auto,
				'post_status'          => 'publish',
				'menu_order'           => 0,
				'original_post_status' => 'auto-draft',
			)
		);
		$this->assertSame( 1, $this->menu_order( $auto ), 'The order saved in the Pagina Ordina wins over the stale field.' );

		wp_update_post(
			array(
				'ID'                   => $auto,
				'menu_order'           => 7,
				'original_post_status' => 'publish',
			)
		);
		$this->assertSame( 7, $this->menu_order( $auto ) );
	}

	/**
	 * A post created through the REST API (the block editor saves its auto-draft
	 * this way) comes first, and the response carries its new menu_order.
	 */
	public function test_post_created_through_the_rest_api_comes_first(): void {
		$ids = $this->create_ordered_posts();
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );

		$request = new \WP_REST_Request( 'POST', '/wp/v2/sco_test_flat' );
		$request->set_body_params(
			array(
				'title'  => 'From REST',
				'status' => 'publish',
			)
		);
		$response = rest_do_request( $request );

		$this->assertSame( 201, $response->get_status() );
		$new = $response->get_data()['id'];
		$this->assertSame( -1, $response->get_data()['menu_order'] );
		$this->assertSame( array( $new, $ids['A'], $ids['B'], $ids['C'] ), $this->reorder_page_ids() );

		// The block editor: an auto-draft, then its first save through the REST API.
		$auto    = $this->create_post( array( 'post_status' => 'auto-draft' ) );
		$request = new \WP_REST_Request( 'POST', '/wp/v2/sco_test_flat/' . $auto );
		$request->set_body_params( array( 'status' => 'draft' ) );
		$this->assertSame( 200, rest_do_request( $request )->get_status() );

		$this->assertSame( $auto, $this->reorder_page_ids()[0] );
	}

	/**
	 * Hooks running after the placement see the new menu_order on the post object.
	 */
	public function test_save_hooks_see_the_new_menu_order(): void {
		$this->create_ordered_posts();

		$seen = null;
		add_action(
			'save_post_sco_test_flat',
			static function ( int $id, \WP_Post $post ) use ( &$seen ): void {
				$seen = $post->menu_order;
			},
			10,
			2
		);

		$this->create_post();

		$this->assertSame( -1, $seen );
	}

	/**
	 * Editing an existing post, in any way, leaves it where it is.
	 */
	public function test_editing_a_post_keeps_its_position(): void {
		$ids = $this->create_ordered_posts();
		$this->set_menu_order( $ids['C'], 2 );
		$draft = $this->create_post( array( 'post_status' => 'draft' ) );
		$this->set_menu_order( $draft, 3 );
		$before = $this->reorder_page_ids();

		wp_update_post(
			array(
				'ID'         => $ids['C'],
				'post_title' => 'C, edited',
			)
		);
		wp_update_post(
			array(
				'ID'          => $draft,
				'post_status' => 'publish',
			)
		);
		wp_update_post(
			array(
				'ID'          => $ids['B'],
				'post_status' => 'private',
			)
		);
		wp_trash_post( $ids['A'] );
		wp_untrash_post( $ids['A'] );

		$this->assertSame( $before, $this->reorder_page_ids() );
		$this->assertSame( 2, $this->menu_order( $ids['C'] ) );
		$this->assertSame( 3, $this->menu_order( $draft ) );
	}

	/**
	 * Posts of post types that are not ordinabili keep the menu_order they are created with.
	 */
	public function test_posts_of_post_types_not_ordinabili_are_untouched(): void {
		$this->create_ordered_posts( 'sco_test_other' );
		$other = $this->create_post(
			array(
				'post_type'  => 'sco_test_other',
				'menu_order' => 7,
			)
		);
		$page  = self::factory()->post->create(
			array(
				'post_type'  => 'page',
				'menu_order' => 4,
			)
		);
		$auto  = $this->create_post(
			array(
				'post_type'   => 'sco_test_other',
				'post_status' => 'auto-draft',
				'menu_order'  => 9,
			)
		);
		wp_update_post(
			array(
				'ID'          => $auto,
				'post_status' => 'draft',
			)
		);

		$this->assertSame( 7, $this->menu_order( $other ) );
		$this->assertSame( 4, $this->menu_order( $page ) );
		$this->assertSame( 9, $this->menu_order( $auto ) );
	}

	/**
	 * Once a post type stops being ordinabile, its new posts are left alone.
	 */
	public function test_post_type_no_longer_ordinabile_is_untouched(): void {
		$this->create_ordered_posts();
		update_option( SETTINGS_OPTION, array( 'post' ) );

		$new = $this->create_post( array( 'menu_order' => 5 ) );

		$this->assertSame( 5, $this->menu_order( $new ) );
	}

	/**
	 * Posts created at the same moment with the same menu_order (two concurrent
	 * creations) both come before the older posts, the newest first.
	 */
	public function test_ties_between_new_posts_keep_both_on_top(): void {
		$ids    = $this->create_ordered_posts();
		$first  = $this->create_post( array( 'post_date' => '2024-01-01 10:00:00' ) );
		$second = $this->create_post( array( 'post_date' => '2024-01-01 10:00:00' ) );
		// As if both had read the same lowest menu_order.
		$this->set_menu_order( $second, $this->menu_order( $first ) );

		$this->assertSame( array( $second, $first, $ids['A'], $ids['B'], $ids['C'] ), $this->reorder_page_ids() );
	}

	/**
	 * A post created while the Pagina Ordina is open is not in the order it saves:
	 * it keeps its menu_order and stays first, while the listed posts get 0…n−1.
	 * Saving an order that lists it numbers every post from 0.
	 */
	public function test_saving_the_pagina_ordina_after_a_new_post(): void {
		$ids = $this->create_ordered_posts();
		// The Pagina Ordina is opened, then a post is created.
		$listed = $this->reorder_page_ids();
		$new    = $this->create_post();

		$this->assertSame( 3, save_manual_order( 'sco_test_flat', array( $ids['C'], $ids['A'], $ids['B'] ) ) );

		$this->assertSame( -1, $this->menu_order( $new ) );
		$this->assertSame( array( $new, $ids['C'], $ids['A'], $ids['B'] ), $this->reorder_page_ids() );
		$this->assertSame(
			array(
				'A' => 1,
				'B' => 2,
				'C' => 0,
			),
			$this->menu_orders( $ids )
		);
		$this->assertSame( array( $ids['A'], $ids['B'], $ids['C'] ), $listed );

		save_manual_order( 'sco_test_flat', array( $new, $ids['C'], $ids['A'], $ids['B'] ) );

		$this->assertSame(
			array(
				'new' => 0,
				'C'   => 1,
				'A'   => 2,
				'B'   => 3,
			),
			$this->menu_orders(
				array(
					'new' => $new,
					'C'   => $ids['C'],
					'A'   => $ids['A'],
					'B'   => $ids['B'],
				)
			)
		);
	}
}
