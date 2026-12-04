<?php
/**
 * Tests for saving the ordine manuale from the Pagina Ordina.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder\Tests;

use WP_Ajax_UnitTestCase;
use WPAjaxDieContinueException;

use function SimpleContentOrder\get_reorder_list;
use function SimpleContentOrder\get_save_order_nonce_action;
use function SimpleContentOrder\is_initialized_post_type;
use function SimpleContentOrder\load_reorder_page;
use function SimpleContentOrder\parse_submitted_order;
use function SimpleContentOrder\save_manual_order;
use function SimpleContentOrder\validate_manual_order;
use function SimpleContentOrder\get_current_menu_orders;

use const SimpleContentOrder\INITIALIZED_OPTION;
use const SimpleContentOrder\SAVE_ORDER_ACTION;
use const SimpleContentOrder\SETTINGS_OPTION;

/**
 * "Save order": the public API and the request behind the button.
 */
class SaveOrderTest extends WP_Ajax_UnitTestCase {

	/**
	 * Registers the post types and makes them ordinabili, already initialized.
	 */
	public function set_up(): void {
		parent::set_up();

		// The fixtures set each menu_order by hand; placing new posts first is covered
		// by NewPostOrderTest. The hook comes back after each test.
		remove_action( 'transition_post_status', 'SimpleContentOrder\\on_post_status_transition' );

		// The requests run admin_init, where WordPress checks WordPress.org for updates: a
		// network failure there would fail the test. The hooks come back after each test.
		remove_action( 'admin_init', '_maybe_update_core' );
		remove_action( 'admin_init', '_maybe_update_plugins' );
		remove_action( 'admin_init', '_maybe_update_themes' );

		register_post_type(
			'sco_test_flat',
			array(
				'label'   => 'Flat items',
				'show_ui' => true,
			)
		);
		register_post_type(
			'sco_test_other',
			array(
				'label'   => 'Other items',
				'show_ui' => true,
			)
		);

		update_option( INITIALIZED_OPTION, array( 'post', 'sco_test_flat', 'sco_test_other' ), false );
		update_option( SETTINGS_OPTION, array( 'post', 'sco_test_flat', 'sco_test_other' ) );
	}

	/**
	 * Creates a post of the flat post type.
	 *
	 * @param int    $menu_order menu_order.
	 * @param string $status     Post status.
	 * @param string $post_type  Post type slug.
	 * @return int Post ID.
	 */
	private function create_post( int $menu_order, string $status = 'publish', string $post_type = 'sco_test_flat' ): int {
		return self::factory()->post->create(
			array(
				'post_type'     => $post_type,
				'post_status'   => $status,
				'post_date'     => '2024-01-01 10:00:00',
				'post_modified' => '2024-01-01 10:00:00',
				'menu_order'    => $menu_order,
			)
		);
	}

	/**
	 * Reads columns of a post straight from the database, bypassing the post cache.
	 *
	 * @param int    $id     Post ID.
	 * @param string $column Column name.
	 * @return string Stored value.
	 */
	private function stored( int $id, string $column = 'menu_order' ): string {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- The test checks what is stored; $column is a literal from the test.
		return (string) $wpdb->get_var( $wpdb->prepare( "SELECT {$column} FROM {$wpdb->posts} WHERE ID = %d", $id ) );
	}

	/**
	 * Returns the stored menu_order of each post.
	 *
	 * @param int[] $ids Post IDs.
	 * @return int[] menu_order, in the same order.
	 */
	private function stored_orders( array $ids ): array {
		return array_map( fn( int $id ): int => (int) $this->stored( $id ), $ids );
	}

	/**
	 * Logs in a new user with the given role.
	 *
	 * @param string $role Role.
	 */
	private function log_in( string $role ): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => $role ) ) );
	}

	/**
	 * Sends the "Save order" request and returns its JSON answer.
	 *
	 * @param array<string, string> $fields POST fields.
	 * @return array<string, mixed> Decoded answer.
	 */
	private function request( array $fields ): array {
		$_POST = $fields;
		try {
			$this->_handleAjax( SAVE_ORDER_ACTION );
			$this->fail( 'The request must answer with JSON.' );
		} catch ( WPAjaxDieContinueException $e ) {
			unset( $e );
		}

		return json_decode( $this->_last_response, true );
	}

	/**
	 * The posts get menu_order 0, 1, 2… in the sequence given.
	 */
	public function test_saves_the_sequence_into_menu_order(): void {
		$a = $this->create_post( 0 );
		$b = $this->create_post( 1 );
		$c = $this->create_post( 2 );
		$d = $this->create_post( 3, 'draft' );

		$this->assertSame( 4, save_manual_order( 'sco_test_flat', array( $d, $c, $a, $b ) ) );

		$this->assertSame( array( 0, 1, 2, 3 ), $this->stored_orders( array( $d, $c, $a, $b ) ) );
		// The post cache follows.
		$this->assertSame( 0, get_post( $d )->menu_order );
		$this->assertSame( 3, get_post( $b )->menu_order );
	}

	/**
	 * Only the posts whose menu_order changes are written, and only their menu_order.
	 */
	public function test_writes_only_changed_menu_order_and_nothing_else(): void {
		global $wpdb;

		$ids = array();
		for ( $i = 0; $i < 6; $i++ ) {
			$ids[] = $this->create_post( $i );
		}
		$before = array_map( fn( int $id ): array => array( $this->stored( $id, 'post_modified' ), $this->stored( $id, 'post_modified_gmt' ) ), $ids );

		$updates = array();
		$record  = static function ( string $query ) use ( &$updates ): string {
			if ( str_starts_with( ltrim( $query ), 'UPDATE' ) ) {
				$updates[] = $query;
			}
			return $query;
		};
		$saves   = 0;
		$count   = static function () use ( &$saves ): void {
			++$saves;
		};
		add_filter( 'query', $record );
		add_action( 'save_post', $count );
		add_action( 'pre_post_update', $count );

		// Swap the third and the fourth: the others keep their place.
		$result = save_manual_order( 'sco_test_flat', array( $ids[0], $ids[1], $ids[3], $ids[2], $ids[4], $ids[5] ) );

		remove_filter( 'query', $record );
		remove_action( 'save_post', $count );
		remove_action( 'pre_post_update', $count );

		$this->assertSame( 2, $result );
		$this->assertSame( array( 0, 1, 3, 2, 4, 5 ), $this->stored_orders( $ids ) );
		$posts_updates = array_values( array_filter( $updates, static fn( string $q ): bool => str_contains( $q, $wpdb->posts ) ) );
		$this->assertCount( 1, $posts_updates );
		$this->assertMatchesRegularExpression( '/SET menu_order = CASE ID WHEN \d+ THEN \d+ WHEN \d+ THEN \d+ END WHERE ID IN \((\d+), (\d+)\)$/', $posts_updates[0] );
		preg_match( '/WHERE ID IN \((\d+), (\d+)\)$/', $posts_updates[0], $in );
		$this->assertEqualsCanonicalizing( array( $ids[2], $ids[3] ), array( (int) $in[1], (int) $in[2] ) );
		$this->assertSame( 0, $saves, 'No save hook runs.' );
		$this->assertSame(
			$before,
			array_map( fn( int $id ): array => array( $this->stored( $id, 'post_modified' ), $this->stored( $id, 'post_modified_gmt' ) ), $ids ),
			'post_modified is untouched.'
		);

		// Saving the same order again writes nothing.
		$updates = array();
		add_filter( 'query', $record );
		$result = save_manual_order( 'sco_test_flat', array( $ids[0], $ids[1], $ids[3], $ids[2], $ids[4], $ids[5] ) );
		remove_filter( 'query', $record );
		$this->assertSame( 0, $result );
		$this->assertSame( array(), array_filter( $updates, static fn( string $q ): bool => str_contains( $q, $wpdb->posts ) ) );
	}

	/**
	 * Compares with what is stored, not with a stale post cache.
	 */
	public function test_compares_with_the_database_not_the_cache(): void {
		global $wpdb;

		$a = $this->create_post( 0 );
		$b = $this->create_post( 1 );
		get_post( $a );
		get_post( $b );
		// Changed behind the cache's back, e.g. by another request.
		$wpdb->update( $wpdb->posts, array( 'menu_order' => 7 ), array( 'ID' => $a ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Simulates a write the cache doesn't know of.

		$this->assertSame( 1, save_manual_order( 'sco_test_flat', array( $a, $b ) ) );
		$this->assertSame( array( 0, 1 ), $this->stored_orders( array( $a, $b ) ) );
	}

	/**
	 * Callbacks of clean_post_cache get each saved post as stored, with its new menu_order.
	 */
	public function test_clean_post_cache_callbacks_get_the_real_posts(): void {
		$draft     = self::factory()->post->create(
			array(
				'post_type'   => 'sco_test_flat',
				'post_status' => 'draft',
				'post_title'  => 'A draft',
				'post_name'   => 'a-draft-slug',
				'post_date'   => '2023-05-06 07:08:09',
				'menu_order'  => 0,
			)
		);
		$published = $this->create_post( 1 );
		// Cached with the old menu_order, as after the list was read in the same request.
		get_post( $draft );

		$seen   = array();
		$record = static function ( int $id, \WP_Post $post ) use ( &$seen ): void {
			$seen[ $id ] = $post;
		};
		add_action( 'clean_post_cache', $record, 10, 2 );
		save_manual_order( 'sco_test_flat', array( $published, $draft ) );
		remove_action( 'clean_post_cache', $record, 10 );

		$this->assertEqualsCanonicalizing( array( $draft, $published ), array_keys( $seen ) );
		$post = $seen[ $draft ];
		$this->assertSame( 'draft', $post->post_status );
		$this->assertSame( 'A draft', $post->post_title );
		$this->assertSame( $this->stored( $draft, 'post_name' ), $post->post_name );
		$this->assertSame( '2023-05-06 07:08:09', $post->post_date );
		$this->assertSame( 1, $post->menu_order );
		$this->assertSame( 0, $seen[ $published ]->menu_order );
		$this->assertSame( 1, get_post( $draft )->menu_order );
	}

	/**
	 * When the write fails nothing is saved and the post type is not recorded.
	 */
	public function test_failed_write_saves_nothing(): void {
		global $wpdb;

		$this->log_in( 'editor' );
		update_option( INITIALIZED_OPTION, array( 'post' ), false );
		$ids = array();
		for ( $i = 0; $i < 5; $i++ ) {
			$ids[] = $this->create_post( $i );
		}
		$break = static fn( string $query ): string => str_contains( $query, 'SET menu_order = CASE' ) ? str_replace( 'CASE ID', 'CASE no_such_column', $query ) : $query;
		add_filter( 'query', $break );
		// Not printed, so the request still answers with JSON alone.
		$shown = $wpdb->show_errors( true );

		try {
			$result = save_manual_order( 'sco_test_flat', array_reverse( $ids ) );
			$this->assertWPError( $result );
			$this->assertSame( 'simple_content_order_write_failed', $result->get_error_code() );

			$response = $this->request(
				array(
					'post_type' => 'sco_test_flat',
					'nonce'     => wp_create_nonce( get_save_order_nonce_action( 'sco_test_flat' ) ),
					'state'     => get_reorder_list( 'sco_test_flat' )['state'],
					'order'     => implode( ',', array_reverse( $ids ) ),
				)
			);
		} finally {
			// Even when an assertion fails, so the next tests write and print errors as usual.
			$wpdb->show_errors( $shown );
			remove_filter( 'query', $break );
		}

		$this->assertFalse( $response['success'] );
		$this->assertSame( 'The order could not be saved. Please try again.', $response['data']['message'] );
		$this->assertSame( range( 0, 4 ), $this->stored_orders( $ids ), 'No post changed.' );
		$this->assertFalse( is_initialized_post_type( 'sco_test_flat' ) );
	}

	/**
	 * Posts left out of the sent order keep their menu_order.
	 */
	public function test_posts_left_out_keep_their_menu_order(): void {
		$a = $this->create_post( 0 );
		$b = $this->create_post( 1 );
		$c = $this->create_post( 5 );

		$this->assertNull( validate_manual_order( 'sco_test_flat', array( $b, $a ), get_current_menu_orders( 'sco_test_flat' ) ) );
		$this->assertSame( 2, save_manual_order( 'sco_test_flat', array( $b, $a ) ) );

		$this->assertSame( array( 0, 1, 5 ), $this->stored_orders( array( $b, $a, $c ) ) );
	}

	/**
	 * Only posts of the post type, in a status the list shows, are accepted; a refused order writes nothing.
	 */
	public function test_accepts_only_listed_posts_of_the_post_type(): void {
		$a       = $this->create_post( 5 );
		$b       = $this->create_post( 6 );
		$other   = $this->create_post( 7, 'publish', 'sco_test_other' );
		$post    = $this->create_post( 8, 'publish', 'post' );
		$trashed = $this->create_post( 9, 'trash' );
		$auto    = $this->create_post( 10, 'auto-draft' );

		$cases = array(
			'other post type' => array( array( $b, $a, $other ), 'simple_content_order_foreign_post' ),
			'posts'           => array( array( $post, $b, $a ), 'simple_content_order_foreign_post' ),
			'trashed'         => array( array( $b, $a, $trashed ), 'simple_content_order_foreign_post' ),
			'auto-draft'      => array( array( $b, $a, $auto ), 'simple_content_order_foreign_post' ),
			'missing post'    => array( array( $b, $a, PHP_INT_MAX ), 'simple_content_order_foreign_post' ),
			'duplicate'       => array( array( $b, $a, $b ), 'simple_content_order_duplicate_posts' ),
			'empty'           => array( array(), 'simple_content_order_empty_order' ),
		);
		foreach ( $cases as $label => list( $ids, $code ) ) {
			$result = save_manual_order( 'sco_test_flat', $ids );
			$this->assertWPError( $result, $label );
			$this->assertSame( $code, $result->get_error_code(), $label );
			$this->assertSame( array( 5, 6, 7, 8, 9, 10 ), $this->stored_orders( array( $a, $b, $other, $post, $trashed, $auto ) ), $label );
		}
	}

	/**
	 * A post type that is not ordinabile can't be saved.
	 */
	public function test_refuses_a_post_type_not_ordinabile(): void {
		$a = $this->create_post( 5, 'publish', 'sco_test_other' );
		$b = $this->create_post( 6, 'publish', 'sco_test_other' );
		update_option( SETTINGS_OPTION, array( 'sco_test_flat' ) );

		$result = save_manual_order( 'sco_test_other', array( $b, $a ) );

		$this->assertWPError( $result );
		$this->assertSame( 'simple_content_order_not_sortable', $result->get_error_code() );
		$this->assertSame( array( 5, 6 ), $this->stored_orders( array( $a, $b ) ) );
	}

	/**
	 * A successful save records the post type as initialized, so opening the page won't seed it again.
	 */
	public function test_successful_save_records_the_post_type_as_initialized(): void {
		$this->log_in( 'administrator' );
		$older = self::factory()->post->create(
			array(
				'post_type' => 'sco_test_flat',
				'post_date' => '2020-01-01 10:00:00',
			)
		);
		$newer = self::factory()->post->create(
			array(
				'post_type' => 'sco_test_flat',
				'post_date' => '2024-01-01 10:00:00',
			)
		);
		// Ordinabile but out of the record, as after a failed initialization.
		update_option( INITIALIZED_OPTION, array( 'post', 'sco_test_other' ), false );

		// Oldest first: the opposite of the initial order by date.
		$this->assertIsInt( save_manual_order( 'sco_test_flat', array( $older, $newer ) ) );

		$this->assertTrue( is_initialized_post_type( 'sco_test_flat' ) );
		$this->assertSame( array( 'post', 'sco_test_other', 'sco_test_flat' ), get_option( INITIALIZED_OPTION ) );

		// Opening the Pagina Ordina keeps the saved order instead of seeding it by date.
		load_reorder_page( 'sco_test_flat' );
		remove_action( 'admin_enqueue_scripts', 'SimpleContentOrder\\enqueue_reorder_assets' );
		$this->assertSame( array( 0, 1 ), $this->stored_orders( array( $older, $newer ) ) );
	}

	/**
	 * A refused save leaves the record alone.
	 */
	public function test_refused_save_does_not_record_the_post_type(): void {
		$a = $this->create_post( 0 );
		update_option( INITIALIZED_OPTION, array( 'post' ), false );

		$this->assertWPError( save_manual_order( 'sco_test_flat', array( $a, $a ) ) );

		$this->assertFalse( is_initialized_post_type( 'sco_test_flat' ) );
	}

	/**
	 * Only a comma-separated list of positive IDs is accepted from the request.
	 */
	public function test_parses_the_submitted_order(): void {
		$this->assertSame( array( 3, 10, 2 ), parse_submitted_order( '3,10,2' ) );
		$this->assertSame( array( 7 ), parse_submitted_order( '7' ) );

		foreach ( array( '', ',', '1,,2', '1,2,', '0,1', '-1,2', '1, 2', '1;2', 'a,b', '01,2', null, array( '1', '2' ), 12 ) as $value ) {
			$this->assertNull( parse_submitted_order( $value ), var_export( $value, true ) ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_var_export -- Assertion message.
		}
	}

	/**
	 * An editor's request with the nonce of the post type saves the order.
	 */
	public function test_request_saves_the_order(): void {
		$this->log_in( 'editor' );
		$a = $this->create_post( 0 );
		$b = $this->create_post( 1 );

		$response = $this->request(
			array(
				'post_type' => 'sco_test_flat',
				'nonce'     => wp_create_nonce( get_save_order_nonce_action( 'sco_test_flat' ) ),
				'state'     => get_reorder_list( 'sco_test_flat' )['state'],
				'order'     => $b . ',' . $a,
			)
		);

		$this->assertTrue( $response['success'] );
		$this->assertSame( 2, $response['data']['changed'] );
		$this->assertSame( 'Order saved.', $response['data']['message'] );
		$this->assertSame( array( 0, 1 ), $this->stored_orders( array( $b, $a ) ) );
	}

	/**
	 * Without a valid nonce for that post type nothing is saved.
	 */
	public function test_request_needs_the_nonce_of_the_post_type(): void {
		$this->log_in( 'editor' );
		$a = $this->create_post( 0 );
		$b = $this->create_post( 1 );

		foreach (
			array(
				'no nonce'                 => null,
				'wrong nonce'              => 'not-a-nonce',
				'other post type\'s nonce' => wp_create_nonce( get_save_order_nonce_action( 'sco_test_other' ) ),
			) as $label => $nonce
		) {
			$fields = array(
				'post_type' => 'sco_test_flat',
				'order'     => $b . ',' . $a,
			);
			if ( null !== $nonce ) {
				$fields['nonce'] = $nonce;
			}

			$response             = $this->request( $fields );
			$this->_last_response = '';

			$this->assertFalse( $response['success'], $label );
			$this->assertSame( 'Your session has expired. Please reload the page.', $response['data']['message'], $label );
			$this->assertSame( array( 0, 1 ), $this->stored_orders( array( $a, $b ) ), $label );
		}
	}

	/**
	 * Without the post type's edit_others_posts nothing is saved, even with a valid nonce.
	 */
	public function test_request_needs_edit_others_posts_of_the_post_type(): void {
		$a = $this->create_post( 0 );
		$b = $this->create_post( 1 );
		$this->log_in( 'author' );

		$response = $this->request(
			array(
				'post_type' => 'sco_test_flat',
				'nonce'     => wp_create_nonce( get_save_order_nonce_action( 'sco_test_flat' ) ),
				'order'     => $b . ',' . $a,
			)
		);

		$this->assertFalse( $response['success'] );
		$this->assertSame( 'Sorry, you are not allowed to reorder this content.', $response['data']['message'] );
		$this->assertSame( array( 0, 1 ), $this->stored_orders( array( $a, $b ) ) );
	}

	/**
	 * A post type that is not ordinabile is refused, like one the user can't reorder.
	 */
	public function test_request_refuses_a_post_type_not_ordinabile(): void {
		$this->log_in( 'administrator' );
		$a = $this->create_post( 0, 'publish', 'sco_test_other' );
		$b = $this->create_post( 1, 'publish', 'sco_test_other' );
		update_option( SETTINGS_OPTION, array( 'sco_test_flat' ) );

		$response = $this->request(
			array(
				'post_type' => 'sco_test_other',
				'nonce'     => wp_create_nonce( get_save_order_nonce_action( 'sco_test_other' ) ),
				'order'     => $b . ',' . $a,
			)
		);

		$this->assertFalse( $response['success'] );
		$this->assertSame( array( 0, 1 ), $this->stored_orders( array( $a, $b ) ) );
	}

	/**
	 * Posts of another post type, or an order that is not a list of IDs, are refused.
	 */
	public function test_request_refuses_foreign_posts_and_malformed_orders(): void {
		$this->log_in( 'editor' );
		$a     = $this->create_post( 0 );
		$b     = $this->create_post( 1 );
		$other = $this->create_post( 2, 'publish', 'sco_test_other' );
		$nonce = wp_create_nonce( get_save_order_nonce_action( 'sco_test_flat' ) );

		foreach ( array( $b . ',' . $a . ',' . $other, $b . ',' . $a . ',x', '' ) as $order ) {
			$response             = $this->request(
				array(
					'post_type' => 'sco_test_flat',
					'nonce'     => $nonce,
					'order'     => $order,
				)
			);
			$this->_last_response = '';

			$this->assertFalse( $response['success'], $order );
			$this->assertNotEmpty( $response['data']['message'], $order );
			$this->assertSame( array( 0, 1, 2 ), $this->stored_orders( array( $a, $b, $other ) ), $order );
		}
	}

	/**
	 * Saving ~1000 posts that all change place takes a bounded number of queries, well within a request's time.
	 */
	public function test_saving_1000_posts_is_fast(): void {
		global $wpdb;

		$count = 1000;
		$ids   = array();
		for ( $i = 0; $i < $count; $i++ ) {
			$ids[] = $this->create_post( $i );
		}
		$reversed = array_reverse( $ids );
		wp_cache_flush();

		$queries = $wpdb->num_queries;
		$start   = microtime( true );
		$result  = save_manual_order( 'sco_test_flat', $reversed );
		$elapsed = microtime( true ) - $start;
		$queries = $wpdb->num_queries - $queries;

		// The middle post of an even count moves too: 1000 changes.
		$this->assertSame( $count, $result );
		$this->assertSame( range( 0, $count - 1 ), $this->stored_orders( $reversed ) );
		// Read, write, then one query per 100 posts to load them for the cache cleaning.
		$this->assertLessThanOrEqual( 20, $queries, "Saving ran {$queries} queries." );
		$this->assertLessThan( 2.0, $elapsed, sprintf( 'Saving took %.2f s.', $elapsed ) );
	}
}
