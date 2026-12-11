<?php
/**
 * Tests for the pausa dell'ordinamento: the posts created while a post type was
 * not ordinabile go to the top of its ordine manuale when it is ordinabile again.
 *
 * @package Sortline
 */

namespace Sortline\Tests;

use WP_UnitTestCase;

use function Sortline\end_pause;
use function Sortline\end_pauses_of_sortable_post_types;
use function Sortline\get_manual_order_posts;
use function Sortline\get_paused_post_types;
use function Sortline\save_manual_order;
use function Sortline\start_pauses;

use const Sortline\INITIALIZED_OPTION;
use const Sortline\PAUSES_OPTION;
use const Sortline\SETTINGS_OPTION;

/**
 * The pause starts when a post type ordinabile leaves the Impostazioni di
 * ordinamento or the plugin is deactivated, and ends when the post type is
 * ordinabile again.
 *
 * While the plugin is "inactive" its code is still loaded in PHPUnit: the tests
 * unhook what places new posts first, as an inactive plugin would not run it.
 */
class PauseTest extends WP_UnitTestCase {

	/**
	 * Plugin basename as WordPress sees it.
	 */
	private const BASENAME = 'sortline/sortline.php';

	/**
	 * Callback that places a post first when it is created.
	 */
	private const PLACE_NEW_POSTS = 'Sortline\on_post_status_transition';

	/**
	 * Registers the test post types; Posts and sco_test_flat start as ordinabili, already initialized.
	 */
	public function set_up(): void {
		parent::set_up();

		$this->register_post_types();
		update_option( INITIALIZED_OPTION, array( 'post', 'sco_test_flat' ), false );
		update_option( SETTINGS_OPTION, array( 'post', 'sco_test_flat' ) );
	}

	/**
	 * Unregisters the test post types and hooks the plugin back if a test left it "inactive".
	 */
	public function tear_down(): void {
		unregister_post_type( 'sco_test_flat' );
		unregister_post_type( 'sco_test_other' );
		if ( false === has_action( 'transition_post_status', self::PLACE_NEW_POSTS ) ) {
			add_action( 'transition_post_status', self::PLACE_NEW_POSTS, 10, 3 );
		}

		parent::tear_down();
	}

	/**
	 * Registers the test post types.
	 *
	 * @return void
	 */
	private function register_post_types(): void {
		foreach ( array( 'sco_test_flat', 'sco_test_other' ) as $slug ) {
			register_post_type(
				$slug,
				array(
					'label'   => $slug,
					'show_ui' => true,
				)
			);
		}
	}

	/**
	 * Creates a published post.
	 *
	 * @param string $post_type Post type slug.
	 * @param string $date      Publication date.
	 * @param array  $args      Other post fields.
	 * @return int Post ID.
	 */
	private function create_post( string $post_type, string $date, array $args = array() ): int {
		return self::factory()->post->create(
			array_merge(
				array(
					'post_type'   => $post_type,
					'post_status' => 'publish',
					'post_date'   => $date,
				),
				$args
			)
		);
	}

	/**
	 * Creates three posts and saves them in the ordine manuale A, C, B.
	 *
	 * @param string $post_type Post type slug.
	 * @return array<string, int> Post IDs keyed by title.
	 */
	private function create_ordered_posts( string $post_type = 'sco_test_flat' ): array {
		$ids = array(
			'A' => $this->create_post( $post_type, '2021-01-01 10:00:00' ),
			'B' => $this->create_post( $post_type, '2021-02-01 10:00:00' ),
			'C' => $this->create_post( $post_type, '2021-03-01 10:00:00' ),
		);
		$this->assertIsInt( save_manual_order( $post_type, array( $ids['A'], $ids['C'], $ids['B'] ) ) );

		return $ids;
	}

	/**
	 * Creates the posts D, E and F: E and F share their date, D is older than every other post.
	 *
	 * @param string $post_type Post type slug.
	 * @return array<string, int> Post IDs keyed by title.
	 */
	private function create_paused_posts( string $post_type = 'sco_test_flat' ): array {
		return array(
			'D' => $this->create_post( $post_type, '2019-01-01 10:00:00' ),
			'E' => $this->create_post( $post_type, '2026-01-01 10:00:00' ),
			'F' => $this->create_post( $post_type, '2026-01-01 10:00:00' ),
		);
	}

	/**
	 * Returns the IDs of the ordine manuale, first to last.
	 *
	 * @param string $post_type Post type slug.
	 * @return int[]
	 */
	private function order( string $post_type = 'sco_test_flat' ): array {
		return array_map( static fn( \WP_Post $post ): int => (int) $post->ID, get_manual_order_posts( $post_type ) );
	}

	/**
	 * Reads menu_order and post_modified of posts straight from the database.
	 *
	 * @param int[] $ids Post IDs.
	 * @return array<int, array{int, string, string}> menu_order, post_modified and post_modified_gmt keyed by ID.
	 */
	private function stored( array $ids ): array {
		global $wpdb;

		$stored = array();
		foreach ( $ids as $id ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- The test checks the stored values.
			$row           = $wpdb->get_row( $wpdb->prepare( "SELECT menu_order, post_modified, post_modified_gmt FROM {$wpdb->posts} WHERE ID = %d", $id ) );
			$stored[ $id ] = array( (int) $row->menu_order, $row->post_modified, $row->post_modified_gmt );
		}

		return $stored;
	}

	/**
	 * Saves the post types ordinabili, as the Impostazioni di ordinamento do.
	 *
	 * @param string[] $post_types Post type slugs.
	 * @return void
	 */
	private function set_sortable( array $post_types ): void {
		update_option( SETTINGS_OPTION, $post_types );
	}

	/**
	 * Deactivates the plugin through core, then unhooks what an inactive plugin would not run.
	 *
	 * @param bool $network_wide Whether to deactivate it for the whole network.
	 * @return void
	 */
	private function deactivate( bool $network_wide = false ): void {
		if ( $network_wide ) {
			update_site_option( 'active_sitewide_plugins', array( self::BASENAME => time() ) );
		} else {
			update_option( 'active_plugins', array( self::BASENAME ) );
		}

		deactivate_plugins( self::BASENAME, false, $network_wide );
		$this->assertFalse( is_plugin_active( self::BASENAME ) );

		remove_action( 'transition_post_status', self::PLACE_NEW_POSTS, 10 );
	}

	/**
	 * Hooks the plugin back, then activates it through core.
	 *
	 * @param bool $network_wide Whether to activate it for the whole network.
	 * @return void
	 */
	private function activate( bool $network_wide = false ): void {
		add_action( 'transition_post_status', self::PLACE_NEW_POSTS, 10, 3 );

		ob_start();
		$result = activate_plugin( self::BASENAME, '', $network_wide );
		$output = ob_get_clean();

		$this->assertNull( $result );
		$this->assertSame( '', $output );
	}

	/**
	 * Taking a post type out of the settings, creating posts and enabling it again puts
	 * those posts first, newest first and then highest ID first; the others keep their order.
	 */
	public function test_posts_created_while_out_of_the_settings_go_first(): void {
		$old = $this->create_ordered_posts();

		$this->set_sortable( array( 'post' ) );
		$new = $this->create_paused_posts();
		$this->set_sortable( array( 'post', 'sco_test_flat' ) );

		$this->assertSame( array( $new['F'], $new['E'], $new['D'], $old['A'], $old['C'], $old['B'] ), $this->order() );
	}

	/**
	 * Deactivating the plugin, creating posts and activating it again puts those posts
	 * first in every post type ordinabile.
	 */
	public function test_posts_created_while_the_plugin_is_inactive_go_first(): void {
		$old       = $this->create_ordered_posts();
		$old_posts = $this->create_ordered_posts( 'post' );

		$this->deactivate();
		$new       = $this->create_paused_posts();
		$new_posts = $this->create_paused_posts( 'post' );
		$this->activate();

		$this->assertSame( array( $new['F'], $new['E'], $new['D'], $old['A'], $old['C'], $old['B'] ), $this->order() );
		$this->assertSame( array( $new_posts['F'], $new_posts['E'], $new_posts['D'], $old_posts['A'], $old_posts['C'], $old_posts['B'] ), $this->order( 'post' ) );
	}

	/**
	 * A pause opened from the settings goes on through a deactivation and a reactivation
	 * with the post type still out; enabling it then puts first every post created since
	 * the first event. The reactivation alone moves nothing.
	 */
	public function test_overlapping_pauses_count_from_the_first_event(): void {
		$old = $this->create_ordered_posts();

		$this->set_sortable( array( 'post' ) );
		$while_out = $this->create_post( 'sco_test_flat', '2025-01-01 10:00:00' );
		$recorded  = get_paused_post_types()['sco_test_flat'];

		$this->deactivate();
		$this->assertSame( $recorded, get_paused_post_types()['sco_test_flat'], 'The first event counts.' );
		$while_inactive = $this->create_post( 'sco_test_flat', '2025-02-01 10:00:00' );

		$before = $this->stored( array_merge( array_values( $old ), array( $while_out, $while_inactive ) ) );
		$this->activate();
		$this->assertSame( $before, $this->stored( array_keys( $before ) ), 'Reactivating with the post type out moves nothing.' );
		$this->assertSame( $recorded, get_paused_post_types()['sco_test_flat'] );

		$while_out_again = $this->create_post( 'sco_test_flat', '2025-03-01 10:00:00' );
		$this->set_sortable( array( 'post', 'sco_test_flat' ) );

		$this->assertSame( array( $while_out_again, $while_inactive, $while_out, $old['A'], $old['C'], $old['B'] ), $this->order() );
	}

	/**
	 * A post created as a draft before the pause and published during it stays where it was.
	 */
	public function test_draft_created_before_the_pause_stays_where_it_was(): void {
		$old   = $this->create_ordered_posts();
		$draft = $this->create_post( 'sco_test_flat', '2020-01-01 10:00:00', array( 'post_status' => 'draft' ) );
		$this->assertSame( $draft, $this->order()[0] );
		$this->assertIsInt( save_manual_order( 'sco_test_flat', array( $old['A'], $draft, $old['C'], $old['B'] ) ) );

		$this->set_sortable( array( 'post' ) );
		wp_publish_post( $draft );
		$new = $this->create_post( 'sco_test_flat', '2020-01-01 10:00:00' );
		$this->set_sortable( array( 'post', 'sco_test_flat' ) );

		$this->assertSame( array( $new, $old['A'], $draft, $old['C'], $old['B'] ), $this->order() );
	}

	/**
	 * Ending the pause clears the value recorded for the post type: a second pause
	 * opened and closed with no new post moves nothing.
	 */
	public function test_end_of_pause_clears_the_recorded_value(): void {
		$this->create_ordered_posts();
		$this->assertSame( array(), get_paused_post_types() );

		$this->set_sortable( array( 'post' ) );
		$this->assertSame( array( 'sco_test_flat' ), array_keys( get_paused_post_types() ) );
		$this->create_paused_posts();
		$this->set_sortable( array( 'post', 'sco_test_flat' ) );
		$this->assertSame( array(), get_paused_post_types() );

		// Reorder after the first pause, so a second pause that moved its posts again would show.
		$order = $this->order();
		$this->assertIsInt( save_manual_order( 'sco_test_flat', array_reverse( $order ) ) );
		$before = $this->stored( $order );

		$this->set_sortable( array( 'post' ) );
		$this->set_sortable( array( 'post', 'sco_test_flat' ) );
		$this->deactivate();
		$this->activate();

		$this->assertSame( $before, $this->stored( $order ) );
		$this->assertSame( array(), get_paused_post_types() );
	}

	/**
	 * The posts moved at the end of a pause change only menu_order: post_modified stays.
	 */
	public function test_end_of_pause_writes_only_menu_order(): void {
		$old = $this->create_ordered_posts();
		$this->deactivate();
		$new = $this->create_paused_posts();
		$ids = array_merge( array_values( $old ), array_values( $new ) );

		// Dates in the past, so a write that bumped post_modified to now would show.
		global $wpdb;
		foreach ( $ids as $id ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Test fixture.
			$wpdb->update(
				$wpdb->posts,
				array(
					'post_modified'     => '2022-05-05 05:05:05',
					'post_modified_gmt' => '2022-05-05 03:05:05',
				),
				array( 'ID' => $id )
			);
			clean_post_cache( $id );
		}
		$saved = 0;
		add_action(
			'save_post',
			static function () use ( &$saved ) {
				++$saved;
			}
		);
		$before = $this->stored( $ids );

		$this->activate();

		$after = $this->stored( $ids );
		$this->assertSame( array( $new['F'], $new['E'], $new['D'], $old['A'], $old['C'], $old['B'] ), $this->order() );
		foreach ( $ids as $id ) {
			$this->assertSame( array_slice( $before[ $id ], 1 ), array_slice( $after[ $id ], 1 ), "post {$id}" );
		}
		foreach ( $old as $id ) {
			$this->assertSame( $before[ $id ][0], $after[ $id ][0], "post {$id} keeps its menu_order" );
		}
		$this->assertSame( 0, $saved );
		$this->assertSame( -3, get_post( $new['F'] )->menu_order, 'The post cache is cleaned.' );
	}

	/**
	 * A post type that has never been initialized has no pause: its first enabling
	 * still seeds the order from the publication date.
	 */
	public function test_post_type_never_initialized_has_no_pause(): void {
		$this->deactivate();
		$this->assertSame( array( 'post', 'sco_test_flat' ), array_keys( get_paused_post_types() ) );
		$older = $this->create_post( 'sco_test_other', '2021-01-01 10:00:00' );
		$newer = $this->create_post( 'sco_test_other', '2022-01-01 10:00:00' );
		$this->activate();

		$this->set_sortable( array( 'post', 'sco_test_flat', 'sco_test_other' ) );

		$this->assertSame( array( $newer, $older ), $this->order( 'sco_test_other' ) );
		$this->assertSame( array( 0, 1 ), array_column( $this->stored( array( $newer, $older ) ), 0 ) );
		$this->assertSame( array(), get_paused_post_types() );
	}

	/**
	 * A post type ordinabile that is not registered when the plugin is deactivated or
	 * reactivated (its plugin loaded later, or activated in the same bulk action) still
	 * gets its pause, which ends on the first request that sees it ordinabile.
	 */
	public function test_pause_of_a_post_type_registered_late_ends_on_the_next_request(): void {
		$old = $this->create_ordered_posts();

		unregister_post_type( 'sco_test_flat' );
		$this->deactivate();
		$this->assertArrayHasKey( 'sco_test_flat', get_paused_post_types() );
		$this->register_post_types();
		$new = $this->create_paused_posts();
		unregister_post_type( 'sco_test_flat' );
		$this->activate();
		$this->assertArrayHasKey( 'sco_test_flat', get_paused_post_types() );

		$this->register_post_types();
		$this->assertSame( PHP_INT_MAX, has_action( 'wp_loaded', 'Sortline\end_pauses_of_sortable_post_types' ) );
		end_pauses_of_sortable_post_types();

		$this->assertSame( array( $new['F'], $new['E'], $new['D'], $old['A'], $old['C'], $old['B'] ), $this->order() );
		$this->assertSame( array(), get_paused_post_types() );
	}

	/**
	 * On a network, deactivating and reactivating the plugin for the whole network puts
	 * first, on every site, the posts created meanwhile.
	 *
	 * @group multisite
	 */
	public function test_network_deactivation_pauses_every_site(): void {
		if ( ! is_multisite() ) {
			$this->markTestSkipped( 'Runs in the multisite suite: npm run test:php:multisite.' );
		}

		$sites = array_merge( array( get_current_blog_id() ), self::factory()->blog->create_many( 2 ) );
		$old   = array();
		foreach ( $sites as $site ) {
			switch_to_blog( $site );
			update_option( INITIALIZED_OPTION, array( 'sco_test_flat' ), false );
			$this->set_sortable( array( 'sco_test_flat' ) );
			$old[ $site ] = $this->create_ordered_posts();
			restore_current_blog();
		}

		$this->deactivate( true );
		$new = array();
		foreach ( $sites as $site ) {
			switch_to_blog( $site );
			$this->assertArrayHasKey( 'sco_test_flat', get_paused_post_types(), "site {$site}" );
			$new[ $site ] = $this->create_paused_posts();
			restore_current_blog();
		}
		$this->activate( true );

		$this->assertSame( $sites[0], get_current_blog_id() );
		foreach ( $sites as $site ) {
			switch_to_blog( $site );
			$this->assertSame(
				array( $new[ $site ]['F'], $new[ $site ]['E'], $new[ $site ]['D'], $old[ $site ]['A'], $old[ $site ]['C'], $old[ $site ]['B'] ),
				$this->order(),
				"site {$site}"
			);
			$this->assertSame( array(), get_paused_post_types(), "site {$site}" );
			restore_current_blog();
		}
	}

	/**
	 * Puts back a copy of the autoloaded options taken earlier in the request, as a
	 * request that started before another one wrote the option still holds it.
	 *
	 * @param array<string, mixed> $stale Autoloaded options, as cached then.
	 * @return void
	 */
	private function restore_stale_cache( array $stale ): void {
		wp_cache_set( 'alloptions', $stale, 'options' );
		wp_cache_delete( PAUSES_OPTION, 'options' );
		// An option missing then was remembered as missing.
		wp_cache_set( 'notoptions', isset( $stale[ PAUSES_OPTION ] ) ? array() : array( PAUSES_OPTION => true ), 'options' );
	}

	/**
	 * Returns the stored pauses, past the options cache.
	 *
	 * @return array<string, int>
	 */
	private function stored_pauses(): array {
		wp_cache_delete( 'alloptions', 'options' );
		wp_cache_delete( 'notoptions', 'options' );
		wp_cache_delete( PAUSES_OPTION, 'options' );

		return get_paused_post_types();
	}

	/**
	 * A request still holding the pause in its options cache, after another one ended
	 * it, leaves alone the manual order saved meanwhile.
	 */
	public function test_ending_a_pause_already_ended_elsewhere_keeps_the_order_saved_meanwhile(): void {
		$this->create_ordered_posts();
		$this->set_sortable( array( 'post' ) );
		$this->create_paused_posts();
		$stale = wp_cache_get( 'alloptions', 'options' );
		$this->assertArrayHasKey( 'sco_test_flat', maybe_unserialize( $stale[ PAUSES_OPTION ] ?? 'a:0:{}' ) );

		$this->set_sortable( array( 'post', 'sco_test_flat' ) );
		$saved = array_reverse( $this->order() );
		$this->assertIsInt( save_manual_order( 'sco_test_flat', $saved ) );
		$before = $this->stored( $saved );

		$this->restore_stale_cache( $stale );
		$this->assertTrue( end_pause( 'sco_test_flat' ) );

		$this->assertSame( $before, $this->stored( $saved ) );
		$this->assertSame( $saved, $this->order() );
	}

	/**
	 * Ending a pause with a stale copy of the option in the cache keeps the pause
	 * another request started meanwhile.
	 */
	public function test_ending_a_pause_keeps_a_pause_started_meanwhile(): void {
		$this->create_ordered_posts();
		$this->create_ordered_posts( 'post' );
		$this->set_sortable( array( 'post' ) );
		$stale = wp_cache_get( 'alloptions', 'options' );

		start_pauses( array( 'post' ) );
		$this->restore_stale_cache( $stale );
		$this->assertTrue( end_pause( 'sco_test_flat' ) );

		$this->assertSame( array( 'post' ), array_keys( $this->stored_pauses() ) );
	}

	/**
	 * Starting a pause with a stale copy of the option in the cache keeps the pause
	 * another request started meanwhile.
	 */
	public function test_starting_a_pause_keeps_a_pause_started_meanwhile(): void {
		$this->create_ordered_posts();
		$this->create_ordered_posts( 'post' );
		$stale = wp_cache_get( 'alloptions', 'options' );

		$this->set_sortable( array( 'post' ) );
		$this->restore_stale_cache( $stale );
		start_pauses( array( 'post' ) );

		$this->assertSame( array( 'sco_test_flat', 'post' ), array_keys( $this->stored_pauses() ) );
	}

	/**
	 * An auto-draft is not a post yet: one opened before the pause with the highest ID
	 * and saved for the first time during it goes first.
	 */
	public function test_auto_draft_opened_before_the_pause_and_saved_during_it_goes_first(): void {
		$old        = $this->create_ordered_posts();
		$auto_draft = $this->create_post( 'sco_test_flat', '2020-01-01 10:00:00', array( 'post_status' => 'auto-draft' ) );

		$this->set_sortable( array( 'post' ) );
		$this->assertLessThan( $auto_draft, get_paused_post_types()['sco_test_flat'] );
		wp_update_post(
			array(
				'ID'          => $auto_draft,
				'post_status' => 'publish',
			)
		);
		$this->set_sortable( array( 'post', 'sco_test_flat' ) );

		$this->assertSame( array( $auto_draft, $old['A'], $old['C'], $old['B'] ), $this->order() );
	}

	/**
	 * On a site updated from a version without the option, the first request creates
	 * it, autoloaded, so the next ones find it with no query of their own.
	 */
	public function test_missing_option_is_created_autoloaded(): void {
		global $wpdb;

		delete_option( PAUSES_OPTION );
		$this->assertNull( get_option( PAUSES_OPTION, null ) );

		end_pauses_of_sortable_post_types();

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- The test checks the stored row.
		$row = $wpdb->get_row( $wpdb->prepare( "SELECT option_value, autoload FROM {$wpdb->options} WHERE option_name = %s", PAUSES_OPTION ) );
		$this->assertNotNull( $row );
		$this->assertSame( array(), maybe_unserialize( $row->option_value ) );

		// Autoloaded: WordPress loads it with the other autoloaded options. Read through
		// wp_load_alloptions(), since the stored autoload values differ across versions.
		wp_cache_delete( 'alloptions', 'options' );
		$this->assertArrayHasKey( PAUSES_OPTION, wp_load_alloptions() );
	}

	/**
	 * The recorded values live in the plugin's option, one per site.
	 */
	public function test_pauses_are_stored_in_the_plugin_option(): void {
		$this->create_ordered_posts();
		$this->set_sortable( array( 'post' ) );

		$this->assertSame( get_paused_post_types(), get_option( PAUSES_OPTION ) );
	}
}
