<?php
/**
 * Tests for the initialization of the ordine manuale on the first enabling.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder\Tests;

use WP_UnitTestCase;

use function SimpleContentOrder\get_initialized_post_types;
use function SimpleContentOrder\initialize_manual_order;
use function SimpleContentOrder\initialize_new_sortable_post_types;
use function SimpleContentOrder\is_initialized_post_type;

use const SimpleContentOrder\INITIALIZED_OPTION;
use const SimpleContentOrder\SETTINGS_OPTION;

/**
 * The first enabling seeds menu_order by date; later enablings leave it alone.
 */
class InitialOrderTest extends WP_UnitTestCase {

	/**
	 * Registers the post types the tests enable.
	 */
	public function set_up(): void {
		parent::set_up();

		$this->register_flat_post_type();
		register_post_type(
			'sco_test_other',
			array(
				'label'   => 'Other items',
				'show_ui' => true,
			)
		);
	}

	/**
	 * Registers the post type most tests sort.
	 */
	private function register_flat_post_type(): void {
		register_post_type(
			'sco_test_flat',
			array(
				'label'   => 'Flat items',
				'show_ui' => true,
			)
		);
	}

	/**
	 * Creates a post of the given post type.
	 *
	 * @param string $date       Publication date, `Y-m-d H:i:s`.
	 * @param string $status     Post status.
	 * @param int    $menu_order Starting menu_order.
	 * @param string $post_type  Post type slug.
	 * @return int Post ID.
	 */
	private function create_post( string $date, string $status = 'publish', int $menu_order = 50, string $post_type = 'sco_test_flat' ): int {
		return self::factory()->post->create(
			array(
				'post_type'   => $post_type,
				'post_status' => $status,
				'post_date'   => $date,
				'menu_order'  => $menu_order,
			)
		);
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
	 * On the first enabling every post but trash and auto-draft gets a menu_order
	 * by publication date, newest first.
	 */
	public function test_first_enabling_orders_posts_by_date_newest_first(): void {
		$ids = array(
			'oldest'  => $this->create_post( '2020-01-01 10:00:00', 'publish', 0 ),
			'private' => $this->create_post( '2021-01-01 10:00:00', 'private', 7 ),
			'draft'   => $this->create_post( '2022-01-01 10:00:00', 'draft', 3 ),
			'pending' => $this->create_post( '2023-01-01 10:00:00', 'pending', 0 ),
			'newest'  => $this->create_post( '2024-01-01 10:00:00', 'publish', 9 ),
			'future'  => $this->create_post( '2030-01-01 10:00:00', 'future', 1 ),
		);
		$this->assertSame( 'future', get_post_status( $ids['future'] ) );

		$trash      = $this->create_post( '2025-01-01 10:00:00', 'trash', 42 );
		$auto_draft = $this->create_post( '2026-01-01 10:00:00', 'auto-draft', 43 );

		$this->assertFalse( is_initialized_post_type( 'sco_test_flat' ) );

		update_option( SETTINGS_OPTION, array( 'sco_test_flat' ) );

		$this->assertSame(
			array(
				'oldest'  => 5,
				'private' => 4,
				'draft'   => 3,
				'pending' => 2,
				'newest'  => 1,
				'future'  => 0,
			),
			$this->menu_orders( $ids )
		);
		$this->assertSame( 42, $this->menu_order( $trash ) );
		$this->assertSame( 43, $this->menu_order( $auto_draft ) );
		$this->assertTrue( is_initialized_post_type( 'sco_test_flat' ) );

		// The post cache reflects the new order.
		$this->assertSame( 0, get_post( $ids['future'] )->menu_order );
		$this->assertSame( 5, get_post( $ids['oldest'] )->menu_order );
	}

	/**
	 * Posts published at the same moment keep a stable order: highest ID first.
	 */
	public function test_posts_with_the_same_date_are_ordered_by_id(): void {
		$first  = $this->create_post( '2024-05-05 05:05:05' );
		$second = $this->create_post( '2024-05-05 05:05:05' );

		update_option( SETTINGS_OPTION, array( 'sco_test_flat' ) );

		$this->assertSame( 0, $this->menu_order( $second ) );
		$this->assertSame( 1, $this->menu_order( $first ) );
	}

	/**
	 * The first ever save of the option, which adds it, also initializes.
	 */
	public function test_first_save_of_the_option_initializes(): void {
		delete_option( SETTINGS_OPTION );
		$older = $this->create_post( '2020-01-01 10:00:00', 'publish', 0 );
		$newer = $this->create_post( '2024-01-01 10:00:00', 'publish', 0 );

		add_option( SETTINGS_OPTION, array( 'sco_test_flat' ) );

		$this->assertSame( 0, $this->menu_order( $newer ) );
		$this->assertSame( 1, $this->menu_order( $older ) );
		$this->assertSame( array( 'sco_test_flat' ), get_initialized_post_types() );
	}

	/**
	 * Only the post types enabled for the first time are initialized.
	 */
	public function test_only_newly_enabled_post_types_are_initialized(): void {
		$flat  = $this->create_post( '2020-01-01 10:00:00', 'publish', 50 );
		$post  = $this->create_post( '2020-01-01 10:00:00', 'publish', 60, 'post' );
		$other = $this->create_post( '2020-01-01 10:00:00', 'publish', 70, 'sco_test_other' );

		update_option( SETTINGS_OPTION, array( 'sco_test_flat' ) );

		$this->assertSame( 0, $this->menu_order( $flat ) );
		$this->assertSame( 60, $this->menu_order( $post ) );
		$this->assertSame( 70, $this->menu_order( $other ) );

		// The manual order of the first one is changed, then a second one is enabled.
		$this->set_menu_order( $flat, 12 );
		update_option( SETTINGS_OPTION, array( 'sco_test_flat', 'sco_test_other' ) );

		$this->assertSame( 12, $this->menu_order( $flat ) );
		$this->assertSame( 0, $this->menu_order( $other ) );
		$this->assertSame( 60, $this->menu_order( $post ) );
		$this->assertSame( array( 'sco_test_flat', 'sco_test_other' ), get_initialized_post_types() );
	}

	/**
	 * Disabling and re-enabling a post type leaves its ordine manuale as it is.
	 */
	public function test_disabling_and_re_enabling_keeps_the_order(): void {
		$older = $this->create_post( '2020-01-01 10:00:00' );
		$newer = $this->create_post( '2024-01-01 10:00:00' );

		update_option( SETTINGS_OPTION, array( 'sco_test_flat' ) );
		$this->assertSame( 0, $this->menu_order( $newer ) );

		// The user puts the older post first.
		$this->set_menu_order( $older, 0 );
		$this->set_menu_order( $newer, 1 );

		update_option( SETTINGS_OPTION, array() );
		$this->assertSame( 0, $this->menu_order( $older ), 'Disabling must not touch menu_order.' );
		$this->assertSame( 1, $this->menu_order( $newer ), 'Disabling must not touch menu_order.' );

		// Posts created while disabled don't trigger a new initialization either: the end
		// of the pausa dell'ordinamento puts them first and leaves the others as they are.
		$latest = $this->create_post( '2025-01-01 10:00:00', 'publish', 9 );

		update_option( SETTINGS_OPTION, array( 'sco_test_flat' ) );

		$this->assertSame( 0, $this->menu_order( $older ) );
		$this->assertSame( 1, $this->menu_order( $newer ) );
		$this->assertSame( -1, $this->menu_order( $latest ) );
	}

	/**
	 * Re-enabling counts as such even after the post type was unregistered while
	 * the option was saved, which drops its slug from the post types ordinabili.
	 */
	public function test_re_enabling_after_unregistered_save_keeps_the_order(): void {
		$older = $this->create_post( '2020-01-01 10:00:00' );
		$newer = $this->create_post( '2024-01-01 10:00:00' );

		update_option( SETTINGS_OPTION, array( 'sco_test_flat' ) );
		$this->set_menu_order( $older, 0 );
		$this->set_menu_order( $newer, 1 );

		// The plugin registering the post type is off while the settings are saved.
		unregister_post_type( 'sco_test_flat' );
		update_option( SETTINGS_OPTION, array( 'sco_test_flat', 'post' ) );
		$this->assertSame( array( 'post' ), get_option( SETTINGS_OPTION ) );

		$this->register_flat_post_type();
		update_option( SETTINGS_OPTION, array( 'sco_test_flat', 'post' ) );

		$this->assertSame( array( 'post', 'sco_test_flat' ), get_option( SETTINGS_OPTION ) );
		$this->assertSame( 0, $this->menu_order( $older ) );
		$this->assertSame( 1, $this->menu_order( $newer ) );
	}

	/**
	 * Post types that are not eligible, or not registered yet (as before `init`),
	 * are neither initialized nor recorded.
	 */
	public function test_ineligible_post_types_are_not_initialized_or_recorded(): void {
		$page = self::factory()->post->create(
			array(
				'post_type'  => 'page',
				'menu_order' => 30,
			)
		);
		$flat = $this->create_post( '2020-01-01 10:00:00', 'publish', 50 );

		// The raw value an early save, before the sanitizer runs, would store.
		initialize_new_sortable_post_types( array( 'page', 'not_registered', 'attachment' ) );
		$this->assertSame( 30, $this->menu_order( $page ) );
		$this->assertSame( array(), get_initialized_post_types() );

		unregister_post_type( 'sco_test_flat' );
		initialize_new_sortable_post_types( array( 'sco_test_flat' ) );
		$this->assertSame( array(), get_initialized_post_types() );
		$this->assertSame( 50, $this->menu_order( $flat ) );

		// Once the post type is registered, the next save initializes it.
		$this->register_flat_post_type();
		update_option( SETTINGS_OPTION, array( 'sco_test_flat' ) );
		$this->assertSame( 0, $this->menu_order( $flat ) );
		$this->assertSame( array( 'sco_test_flat' ), get_initialized_post_types() );
	}

	/**
	 * A slug recorded by a concurrent save while this one initializes is kept.
	 */
	public function test_concurrent_save_does_not_drop_recorded_slugs(): void {
		$this->create_post( '2020-01-01 10:00:00', 'publish', 50 );

		$concurrent = static function () {
			update_option( INITIALIZED_OPTION, array( 'sco_test_other' ), false );
		};
		add_action( 'clean_post_cache', $concurrent );
		update_option( SETTINGS_OPTION, array( 'sco_test_flat' ) );
		remove_action( 'clean_post_cache', $concurrent );

		$this->assertSame( array( 'sco_test_other', 'sco_test_flat' ), get_initialized_post_types() );
	}

	/**
	 * When a write fails the post type stays out of the record, so the next save retries.
	 */
	public function test_failed_write_is_not_recorded_and_is_retried(): void {
		global $wpdb;

		$older = $this->create_post( '2020-01-01 10:00:00', 'publish', 50 );
		$newer = $this->create_post( '2024-01-01 10:00:00', 'publish', 50 );

		$break = static function ( $query ) use ( $wpdb ) {
			return str_starts_with( $query, "UPDATE `{$wpdb->posts}` SET `menu_order`" ) ? 'UPDATE simple_content_order_missing_table SET x = 1' : $query;
		};
		add_filter( 'query', $break );
		$suppressed = $wpdb->suppress_errors( true );
		update_option( SETTINGS_OPTION, array( 'sco_test_flat' ) );
		$wpdb->suppress_errors( $suppressed );
		remove_filter( 'query', $break );

		$this->assertFalse( is_initialized_post_type( 'sco_test_flat' ) );
		$this->assertSame( 50, $this->menu_order( $newer ) );

		update_option( SETTINGS_OPTION, array() );
		update_option( SETTINGS_OPTION, array( 'sco_test_flat' ) );

		$this->assertTrue( is_initialized_post_type( 'sco_test_flat' ) );
		$this->assertSame( 0, $this->menu_order( $newer ) );
		$this->assertSame( 1, $this->menu_order( $older ) );
	}

	/**
	 * A corrupted record counts as no post type initialized.
	 */
	public function test_corrupted_record_means_nothing_initialized(): void {
		update_option( INITIALIZED_OPTION, 'sco_test_flat' );

		$this->assertSame( array(), get_initialized_post_types() );
		$this->assertFalse( is_initialized_post_type( 'sco_test_flat' ) );
	}

	/**
	 * Initializing ~1000 posts writes each post once, in a bounded number of
	 * queries and well within a request's time.
	 */
	public function test_initialization_of_1000_posts_is_fast(): void {
		global $wpdb;

		$count = 1000;
		$ids   = array();
		$base  = strtotime( '2020-01-01 00:00:00' );
		for ( $i = 0; $i < $count; $i++ ) {
			$ids[] = $this->create_post( gmdate( 'Y-m-d H:i:s', $base + $i * HOUR_IN_SECONDS ), 'publish', 0 );
		}

		$queries = $wpdb->num_queries;
		$start   = microtime( true );

		update_option( SETTINGS_OPTION, array( 'sco_test_flat' ) );

		$elapsed  = microtime( true ) - $start;
		$queries  = $wpdb->num_queries - $queries;
		$expected = array_reverse( $ids );

		// Each post was written with its position, newest first.
		$this->assertSame( $count - 1, $this->menu_order( $ids[0] ) );
		$this->assertSame( 0, $this->menu_order( $ids[ $count - 1 ] ) );
		$this->assertSame(
			$expected,
			array_map(
				'intval',
				get_posts(
					array(
						'post_type'      => 'sco_test_flat',
						'posts_per_page' => -1,
						'orderby'        => 'menu_order',
						'order'          => 'ASC',
						'fields'         => 'ids',
					)
				)
			)
		);

		// One write per post plus a handful of reads and the record update.
		$this->assertLessThanOrEqual( $count + 10, $queries, "Initialization ran {$queries} queries." );
		$this->assertLessThan( 5.0, $elapsed, sprintf( 'Initialization took %.2f s.', $elapsed ) );

		// Running it again finds nothing to change.
		$this->assertSame( 0, initialize_manual_order( 'sco_test_flat' ) );
	}

	/**
	 * Sets menu_order the way a later reorder would, through the WordPress API.
	 *
	 * @param int $id         Post ID.
	 * @param int $menu_order New menu_order.
	 */
	private function set_menu_order( int $id, int $menu_order ): void {
		wp_update_post(
			array(
				'ID'         => $id,
				'menu_order' => $menu_order,
			)
		);
	}
}
