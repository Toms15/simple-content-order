<?php
/**
 * Tests for refusing a save of the Pagina Ordina when the order changed since the page was opened.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder\Tests;

use WP_Ajax_UnitTestCase;
use WPAjaxDieContinueException;

use function SimpleContentOrder\get_current_menu_orders;
use function SimpleContentOrder\get_order_lock_name;
use function SimpleContentOrder\get_order_state;
use function SimpleContentOrder\get_reorder_list;
use function SimpleContentOrder\get_save_order_nonce_action;
use function SimpleContentOrder\lock_manual_order;
use function SimpleContentOrder\render_reorder_page;
use function SimpleContentOrder\save_manual_order;
use function SimpleContentOrder\save_manual_order_with_state;
use function SimpleContentOrder\supports_several_named_locks;
use function SimpleContentOrder\unlock_manual_order;

use const SimpleContentOrder\INITIALIZED_OPTION;
use const SimpleContentOrder\SAVE_ORDER_ACTION;
use const SimpleContentOrder\SETTINGS_OPTION;

/**
 * The state of the ordine manuale carried by the Pagina Ordina, and the saves it refuses.
 */
class SaveConflictTest extends WP_Ajax_UnitTestCase {

	/**
	 * A second connection to the database, as another request would hold.
	 *
	 * @var \mysqli|null
	 */
	private ?\mysqli $other = null;

	/**
	 * Registers the post types and makes them ordinabili, already initialized.
	 */
	public function set_up(): void {
		parent::set_up();

		// The requests run admin_init, where WordPress checks WordPress.org for updates: a
		// network failure there would fail the test. The hooks come back after each test.
		remove_action( 'admin_init', '_maybe_update_core' );
		remove_action( 'admin_init', '_maybe_update_plugins' );
		remove_action( 'admin_init', '_maybe_update_themes' );

		foreach ( array(
			'sco_test_flat'  => 'Flat items',
			'sco_test_other' => 'Other items',
		) as $slug => $label ) {
			register_post_type(
				$slug,
				array(
					'label'   => $label,
					'show_ui' => true,
				)
			);
		}

		update_option( INITIALIZED_OPTION, array( 'post', 'sco_test_flat', 'sco_test_other' ), false );
		update_option( SETTINGS_OPTION, array( 'post', 'sco_test_flat', 'sco_test_other' ) );
	}

	/**
	 * Closes the second connection and unregisters the test post types.
	 */
	public function tear_down(): void {
		if ( $this->other ) {
			$this->other->close();
			$this->other = null;
		}
		unregister_post_type( 'sco_test_flat' );
		unregister_post_type( 'sco_test_other' );

		parent::tear_down();
	}

	/**
	 * Creates a post with a given menu_order, written after the post is placed first.
	 *
	 * @param int    $menu_order menu_order.
	 * @param string $status     Post status.
	 * @param string $post_type  Post type slug.
	 * @return int Post ID.
	 */
	private function create_post( int $menu_order, string $status = 'publish', string $post_type = 'sco_test_flat' ): int {
		global $wpdb;

		$id = self::factory()->post->create(
			array(
				'post_type'   => $post_type,
				'post_status' => $status,
			)
		);
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Test fixture.
		$wpdb->update( $wpdb->posts, array( 'menu_order' => $menu_order ), array( 'ID' => $id ) );
		clean_post_cache( $id );

		return $id;
	}

	/**
	 * Creates four posts with menu_order 0 to 3.
	 *
	 * @return int[] Post IDs, first to last.
	 */
	private function create_posts(): array {
		return array_map( fn( int $order ): int => $this->create_post( $order ), range( 0, 3 ) );
	}

	/**
	 * Returns the stored menu_order of every post of the flat post type, read from the database.
	 *
	 * @return array<int, int> menu_order keyed by post ID, every status included.
	 */
	private function stored(): array {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- The test checks what is stored.
		$rows = $wpdb->get_results( $wpdb->prepare( "SELECT ID, menu_order FROM {$wpdb->posts} WHERE post_type = %s ORDER BY ID", 'sco_test_flat' ) );

		return array_combine( array_map( 'intval', wp_list_pluck( $rows, 'ID' ) ), array_map( 'intval', wp_list_pluck( $rows, 'menu_order' ) ) );
	}

	/**
	 * Returns the state of the flat post type's order, as the Pagina Ordina reads it.
	 *
	 * @return string
	 */
	private function opened_state(): string {
		return get_reorder_list( 'sco_test_flat' )['state'];
	}

	/**
	 * Asserts that a save from a stale state is refused as a conflict and writes nothing.
	 *
	 * @param int[]  $ids   Order sent.
	 * @param string $state State the page was opened with.
	 * @param string $label Assertion label.
	 */
	private function assert_conflict( array $ids, string $state, string $label = '' ): void {
		$before = $this->stored();

		$result = save_manual_order( 'sco_test_flat', $ids, $state );

		$this->assertWPError( $result, $label );
		$this->assertSame( 'simple_content_order_conflict', $result->get_error_code(), $label );
		$this->assertSame( $before, $this->stored(), $label . ': nothing written.' );
	}

	/**
	 * Opens a second database connection, as another request would.
	 *
	 * @return \mysqli
	 */
	private function other_connection(): \mysqli {
		if ( ! $this->other ) {
			$host = explode( ':', DB_HOST );
			// phpcs:ignore WordPress.DB.RestrictedClasses.mysql__mysqli -- A second connection, which $wpdb can't give.
			$this->other = new \mysqli( $host[0], DB_USER, DB_PASSWORD, DB_NAME, isset( $host[1] ) ? (int) $host[1] : 3306 );
		}

		return $this->other;
	}

	/**
	 * Tells whether another connection could take the lock of a post type right now.
	 *
	 * @param string $post_type Post type slug.
	 * @return bool True if the lock is free.
	 */
	private function lock_is_free( string $post_type ): bool {
		$other = $this->other_connection();
		$name  = $other->real_escape_string( get_order_lock_name( $post_type ) );
		$taken = (string) $other->query( "SELECT GET_LOCK( '{$name}', 0 )" )->fetch_row()[0];
		if ( '1' === $taken ) {
			$other->query( "SELECT RELEASE_LOCK( '{$name}' )" );
		}

		return '1' === $taken;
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
		$response             = json_decode( $this->_last_response, true );
		$this->_last_response = '';

		return $response;
	}

	/**
	 * The state sums up the set of IDs and their menu_order, whatever the key order.
	 */
	public function test_state_changes_with_the_ids_and_their_menu_order(): void {
		$state = get_order_state(
			array(
				3 => 0,
				7 => 1,
				5 => 2,
			)
		);

		$this->assertSame(
			$state,
			get_order_state(
				array(
					5 => 2,
					3 => 0,
					7 => 1,
				)
			)
		);
		$this->assertMatchesRegularExpression( '/^[0-9a-f]{64}$/', $state );

		foreach (
			array(
				'other menu_order' => array(
					3 => 0,
					7 => 2,
					5 => 1,
				),
				'new post first'   => array(
					9 => -1,
					3 => 0,
					7 => 1,
					5 => 2,
				),
				'post gone'        => array(
					3 => 0,
					7 => 1,
				),
				'other post'       => array(
					3 => 0,
					8 => 1,
					5 => 2,
				),
			) as $label => $orders
		) {
			$this->assertNotSame( $state, get_order_state( $orders ), $label );
		}
	}

	/**
	 * The Pagina Ordina carries the state of the order it lists, read from the database.
	 */
	public function test_page_carries_the_state_of_the_order_it_lists(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'editor' ) ) );
		$ids = $this->create_posts();

		$list = get_reorder_list( 'sco_test_flat' );
		$this->assertSame( $ids, wp_list_pluck( $list['posts'], 'ID' ) );
		$this->assertSame( get_order_state( get_current_menu_orders( 'sco_test_flat' ) ), $list['state'] );

		ob_start();
		try {
			render_reorder_page( 'sco_test_flat' );
		} finally {
			$html = (string) ob_get_clean();
		}
		$this->assertStringContainsString( 'data-state="' . $list['state'] . '"', $html );
	}

	/**
	 * Opens the Pagina Ordina with a write by someone else landing right after the list is read.
	 *
	 * The write runs at the first query after the list's SELECT, as another request would
	 * between two reads of the page, or once the page is read if no query follows.
	 *
	 * @param callable $write The other request's write.
	 * @return array{posts: \WP_Post[], state: string} What get_reorder_list() returned.
	 */
	private function open_with_write_after_list( callable $write ): array {
		$listed  = false;
		$written = false;
		$spy     = function ( string $query ) use ( &$listed, &$written, $write ): string {
			if ( $written ) {
				return $query;
			}
			if ( $listed ) {
				$written = true;
				$write();
				return $query;
			}
			if ( str_contains( $query, 'ORDER BY menu_order ASC, post_date DESC, ID DESC' ) ) {
				$listed = true;
			}
			return $query;
		};
		add_filter( 'query', $spy );
		try {
			$list = get_reorder_list( 'sco_test_flat' );
		} finally {
			remove_filter( 'query', $spy );
		}
		$this->assertTrue( $listed, 'The list was read.' );
		if ( ! $written ) {
			$write();
		}

		return $list;
	}

	/**
	 * A write that doesn't take the lock, landing while the page is read, still makes its save a conflict.
	 *
	 * Trashing, restoring and the Order field of Quick Edit or the classic editor don't
	 * take the lock of the ordine manuale: the state must describe the very rows listed.
	 */
	public function test_write_while_the_page_is_read_makes_its_save_a_conflict(): void {
		$cases = array(
			'trashed'                    => function ( array $ids ): void {
				wp_trash_post( $ids[1] );
			},
			'restored from the trash'    => function ( array $ids, int $trashed ): void {
				wp_untrash_post( $trashed );
			},
			'Order changed (Quick Edit)' => function ( array $ids ): void {
				wp_update_post(
					array(
						'ID'         => $ids[2],
						'menu_order' => 42,
					)
				);
			},
		);

		foreach ( $cases as $label => $change ) {
			$ids     = $this->create_posts();
			$trashed = $this->create_post( -5, 'trash' );

			$list = $this->open_with_write_after_list(
				static function () use ( $change, $ids, $trashed ): void {
					$change( $ids, $trashed );
				}
			);

			$this->assertSame( $ids, array_map( 'intval', wp_list_pluck( $list['posts'], 'ID' ) ), $label . ': listed before the write.' );
			$this->assert_conflict( array_reverse( $ids ), $list['state'], $label );

			$this->delete_all_posts();
		}
	}

	/**
	 * The list and its state come from one read of the posts table: no write can fall between them.
	 */
	public function test_list_and_state_come_from_one_read(): void {
		global $wpdb;

		$this->create_posts();
		$this->create_post( 7, 'draft' );
		$reads = 0;
		$spy   = function ( string $query ) use ( &$reads, $wpdb ): string {
			if ( str_starts_with( ltrim( $query ), 'SELECT' ) && str_contains( $query, $wpdb->posts ) ) {
				++$reads;
			}
			return $query;
		};
		add_filter( 'query', $spy );
		try {
			$list = get_reorder_list( 'sco_test_flat' );
		} finally {
			remove_filter( 'query', $spy );
		}

		$this->assertSame( 1, $reads );
		$orders = array();
		foreach ( $list['posts'] as $post ) {
			$orders[ (int) $post->ID ] = (int) $post->menu_order;
		}
		$this->assertSame( get_order_state( $orders ), $list['state'] );
		$this->assertSame( get_order_state( get_current_menu_orders( 'sco_test_flat' ) ), $list['state'] );
	}

	/**
	 * A database without named locks (GET_LOCK answers NULL, e.g. SQLite): no lock, no error logged, saving and placing new posts still work.
	 */
	public function test_without_named_locks_saving_and_placing_still_work(): void {
		global $wpdb;

		list( $a, $b, $c, $d ) = $this->create_posts();
		$state                 = $this->opened_state();
		$locks                 = 0;
		$no_locks              = static function ( string $query ) use ( &$locks ): string {
			if ( preg_match( '/^SELECT (GET|RELEASE)_LOCK\(/', $query ) ) {
				++$locks;
				return 'SELECT NULL';
			}
			return $query;
		};
		add_filter( 'query', $no_locks );
		try {
			$this->assertNull( lock_manual_order( 'sco_test_flat', 0 ) );
			$this->assertSame( 4, save_manual_order( 'sco_test_flat', array( $d, $c, $b, $a ), $state ) );
			$new = self::factory()->post->create( array( 'post_type' => 'sco_test_flat' ) );
		} finally {
			remove_filter( 'query', $no_locks );
		}
		$this->assertGreaterThan( 0, $locks );
		$this->assertSame( -1, $this->stored()[ $new ] );

		// As the SQLite drop-in answers: an error, which must not even reach the log.
		$suppressed = array();
		$failing    = static function ( string $query ) use ( &$suppressed, $wpdb ): string {
			if ( preg_match( '/^SELECT (GET|RELEASE)_LOCK\(/', $query ) ) {
				$suppressed[] = $wpdb->suppress_errors;
				return 'SELECT simple_content_order_no_such_function()';
			}
			return $query;
		};
		add_filter( 'query', $failing );
		try {
			$this->assertNull( lock_manual_order( 'sco_test_flat', 0 ) );
			unlock_manual_order( 'sco_test_flat' );
		} finally {
			remove_filter( 'query', $failing );
		}
		$this->assertSame( array( true, true ), $suppressed, 'Errors suppressed, so not logged.' );
		$this->assertFalse( $wpdb->suppress_errors, 'Suppression put back.' );
	}

	/**
	 * Only servers that let a session hold several named locks get one: before MySQL 5.7, taking it would release another plugin's.
	 *
	 * Each server string comes with the version wpdb::db_version() makes of it, to show
	 * the check doesn't rely on it: for MariaDB behind the `5.5.5-` prefix it is 5.5.5.
	 */
	public function test_named_locks_only_where_a_session_may_hold_several(): void {
		foreach (
			array(
				array( '8.0.36', '8.0.36', true ),
				array( '5.7.44-log', '5.7.44', true ),
				array( '5.6.51', '5.6.51', false ),
				array( '5.5.62-0ubuntu0.14.04.1', '5.5.62', false ),
				array( '5.5.5-10.11.6-MariaDB-1:10.11.6+maria~ubu2204', '5.5.5', true ),
				array( '5.5.5-10.0.1-MariaDB', '5.5.5', false ),
				array( '10.11.6-MariaDB-1:10.11.6+maria~ubu2204', '10.11.6', true ),
				array( '10.0.1-MariaDB', '10.0.1', false ),
				array( '10.0.2-MariaDB', '10.0.2', true ),
				array( '5.7.mysql_aurora.2.11.2', '5.7.', true ),
				array( '8.0.mysql_aurora.3.04.0', '8.0.', true ),
				array( '8.0.32-24', '8.0.32', true ),
			) as list( $server_info, $db_version, $expected )
		) {
			// What wpdb::db_version() returns for that server string.
			$this->assertSame( $db_version, preg_replace( '/[^0-9.].*/', '', $server_info ), $server_info );
			$this->assertSame( $expected, supports_several_named_locks( $server_info ), $server_info );
		}
	}

	/**
	 * With a replicated database, the page's read and the lock with the check under it go to the primary.
	 */
	public function test_reads_go_to_the_primary_of_a_replicated_database(): void {
		global $wpdb;

		$original = $wpdb;
		// Stands in for HyperDB / LudicrousDB, which offer send_reads_to_masters().
		$replicated = new class( DB_USER, DB_PASSWORD, DB_NAME, DB_HOST ) extends \wpdb {
			/**
			 * Times send_reads_to_masters() was called.
			 *
			 * @var int
			 */
			public int $to_primary = 0;

			/**
			 * Sends the rest of the request's reads to the primary.
			 */
			public function send_reads_to_masters(): void {
				++$this->to_primary;
			}
		};
		$replicated->set_prefix( $original->prefix );

		$wpdb = $replicated; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- Swapped back right below.
		try {
			get_reorder_list( 'sco_test_flat' );
			$this->assertSame( 1, $replicated->to_primary, 'Opening the page.' );

			$locked = lock_manual_order( 'sco_test_flat', 0 );
			$this->assertSame( 2, $replicated->to_primary, 'Taking the lock.' );
			if ( $locked ) {
				unlock_manual_order( 'sco_test_flat' );
			}
		} finally {
			$wpdb = $original; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- Restoring.
			$replicated->close();
		}
	}

	/**
	 * Opening the page doesn't wait for the lock of a save under way.
	 */
	public function test_opening_the_page_does_not_wait_for_the_lock(): void {
		$this->create_posts();
		$other = $this->other_connection();
		$name  = $other->real_escape_string( get_order_lock_name( 'sco_test_flat' ) );
		$this->assertSame( '1', (string) $other->query( "SELECT GET_LOCK( '{$name}', 0 )" )->fetch_row()[0] );

		try {
			$start = microtime( true );
			$list  = get_reorder_list( 'sco_test_flat' );
			$took  = microtime( true ) - $start;
		} finally {
			$other->query( "SELECT RELEASE_LOCK( '{$name}' )" );
		}

		$this->assertCount( 4, $list['posts'] );
		$this->assertLessThan( 1.0, $took );
	}

	/**
	 * Another save since the page was opened: the save is refused and writes nothing.
	 */
	public function test_refuses_a_save_after_another_save(): void {
		list( $a, $b, $c, $d ) = $this->create_posts();
		$state                 = $this->opened_state();

		// Someone else saves from a page opened at the same time.
		$this->assertSame( 2, save_manual_order( 'sco_test_flat', array( $b, $a, $c, $d ), $state ) );

		$this->assert_conflict( array( $d, $c, $b, $a ), $state );
		// The other save stays.
		$stored = $this->stored();
		$this->assertSame( array( 0, 1, 2, 3 ), array( $stored[ $b ], $stored[ $a ], $stored[ $c ], $stored[ $d ] ) );
	}

	/**
	 * A post created, trashed, deleted, restored or moved to another post type since: refused, nothing written.
	 */
	public function test_refuses_a_save_after_the_set_of_posts_changed(): void {
		$cases = array(
			'created'                      => function (): void {
				// Placed first by the plugin: the lowest menu_order minus one, no other post touched.
				self::factory()->post->create( array( 'post_type' => 'sco_test_flat' ) );
			},
			'created with a given order'   => function (): void {
				$this->create_post( 10 );
			},
			'trashed'                      => function ( array $ids ): void {
				wp_trash_post( $ids[1] );
			},
			'deleted'                      => function ( array $ids ): void {
				wp_delete_post( $ids[1], true );
			},
			'restored from the trash'      => function ( array $ids, int $trashed ): void {
				wp_untrash_post( $trashed );
			},
			'moved to another post type'   => function ( array $ids ): void {
				set_post_type( $ids[2], 'sco_test_other' );
			},
			'moved from another post type' => function ( array $ids, int $trashed, int $other ): void {
				set_post_type( $other, 'sco_test_flat' );
			},
		);

		foreach ( $cases as $label => $change ) {
			$ids     = $this->create_posts();
			$trashed = $this->create_post( -5, 'trash' );
			$other   = $this->create_post( 9, 'publish', 'sco_test_other' );
			$state   = $this->opened_state();

			$change( $ids, $trashed, $other );
			$this->assert_conflict( array_reverse( $ids ), $state, $label );

			$this->delete_all_posts();
		}
	}

	/**
	 * Deletes every post of the test post types, for a test that runs several cases.
	 */
	private function delete_all_posts(): void {
		$all = get_posts(
			array(
				'post_type'   => array( 'sco_test_flat', 'sco_test_other' ),
				'post_status' => 'any, trash',
				'numberposts' => -1,
				'fields'      => 'ids',
			)
		);
		foreach ( $all as $id ) {
			wp_delete_post( $id, true );
		}
	}

	/**
	 * Changes that leave the order alone don't refuse the save.
	 */
	public function test_saves_when_nothing_changed_the_order(): void {
		list( $a, $b, $c, $d ) = $this->create_posts();
		$state                 = $this->opened_state();

		// Another post type's post, a status change, an edit of a title.
		$this->create_post( 0, 'publish', 'sco_test_other' );
		wp_update_post(
			array(
				'ID'          => $b,
				'post_status' => 'draft',
			)
		);
		wp_update_post(
			array(
				'ID'         => $c,
				'post_title' => 'Renamed',
			)
		);

		$this->assertSame( 4, save_manual_order( 'sco_test_flat', array( $d, $c, $b, $a ), $state ) );
		$stored = $this->stored();
		$this->assertSame( array( 0, 1, 2, 3 ), array( $stored[ $d ], $stored[ $c ], $stored[ $b ], $stored[ $a ] ) );
	}

	/**
	 * A save returns the state of the order it leaves, from which the next save of the same page starts.
	 */
	public function test_save_returns_the_state_the_next_save_starts_from(): void {
		list( $a, $b, $c, $d ) = $this->create_posts();

		$first = save_manual_order_with_state( 'sco_test_flat', array( $b, $a, $c, $d ), $this->opened_state() );
		$this->assertSame( 2, $first['changed'] );
		$this->assertSame( $this->opened_state(), $first['state'] );

		$second = save_manual_order_with_state( 'sco_test_flat', array( $d, $b, $a, $c ), $first['state'] );
		$this->assertSame( 4, $second['changed'] );
		$this->assertSame( $this->opened_state(), $second['state'] );

		// Nothing to change still answers with the state.
		$third = save_manual_order_with_state( 'sco_test_flat', array( $d, $b, $a, $c ), $second['state'] );
		$this->assertSame( 0, $third['changed'] );
		$this->assertSame( $second['state'], $third['state'] );

		// The state after the first save is stale by now.
		$this->assert_conflict( array( $a, $b, $c, $d ), $first['state'] );
	}

	/**
	 * With a state, the order must list every post of the order, as the Pagina Ordina does.
	 */
	public function test_with_a_state_the_order_must_list_every_post(): void {
		list( $a, $b, $c ) = $this->create_posts();
		$before            = $this->stored();

		$result = save_manual_order( 'sco_test_flat', array( $c, $b, $a ), $this->opened_state() );

		$this->assertWPError( $result );
		$this->assertSame( 'simple_content_order_incomplete_order', $result->get_error_code() );
		$this->assertSame( $before, $this->stored() );
	}

	/**
	 * Without a state, as before: no conflict check.
	 */
	public function test_without_a_state_there_is_no_conflict_check(): void {
		list( $a, $b, $c, $d ) = $this->create_posts();
		$this->create_post( -1 );

		$this->assertSame( 4, save_manual_order( 'sco_test_flat', array( $d, $c, $b, $a ) ) );
	}

	/**
	 * The check and the write run under the lock: no other request can take it meanwhile.
	 */
	public function test_check_and_write_run_under_the_lock(): void {
		list( $a, $b, $c, $d ) = $this->create_posts();
		$seen                  = array();

		$this->assertTrue( $this->lock_is_free( 'sco_test_flat' ) );
		$spy = function ( string $query ) use ( &$seen ): string {
			if ( str_contains( $query, 'SELECT ID, menu_order FROM' ) || str_contains( $query, 'SET menu_order = CASE ID' ) ) {
				$seen[] = $this->lock_is_free( 'sco_test_flat' );
			}
			return $query;
		};
		add_filter( 'query', $spy );
		try {
			$this->assertIsInt( save_manual_order( 'sco_test_flat', array( $b, $a, $c, $d ), $this->opened_state() ) );
		} finally {
			remove_filter( 'query', $spy );
		}

		// Read for the check, write: both held.
		$this->assertSame( array( false, false ), $seen );
		$this->assertTrue( $this->lock_is_free( 'sco_test_flat' ), 'Released after the save.' );
	}

	/**
	 * A refused save releases the lock too.
	 */
	public function test_refused_save_releases_the_lock(): void {
		list( $a, $b ) = $this->create_posts();

		$this->assertWPError( save_manual_order( 'sco_test_flat', array( $b, $a ), 'stale' ) );

		$this->assertTrue( $this->lock_is_free( 'sco_test_flat' ) );
	}

	/**
	 * A new post is placed first under the lock, so a save can't renumber the others in between.
	 */
	public function test_new_post_is_placed_first_under_the_lock(): void {
		$this->create_posts();
		$seen = array();
		$spy  = function ( string $query ) use ( &$seen ): string {
			if ( str_contains( $query, 'SELECT MIN(menu_order)' ) ) {
				$seen[] = $this->lock_is_free( 'sco_test_flat' );
			}
			return $query;
		};
		add_filter( 'query', $spy );
		try {
			$id = self::factory()->post->create( array( 'post_type' => 'sco_test_flat' ) );
		} finally {
			remove_filter( 'query', $spy );
		}

		$this->assertSame( array( false ), $seen );
		$this->assertSame( -1, $this->stored()[ $id ] );
		$this->assertTrue( $this->lock_is_free( 'sco_test_flat' ) );
	}

	/**
	 * A save waiting on a lock held elsewhere gives up, writing nothing; each post type has its own lock.
	 */
	public function test_save_gives_up_on_a_lock_held_elsewhere(): void {
		list( $a, $b ) = $this->create_posts();
		$before        = $this->stored();
		$other         = $this->other_connection();
		$name          = $other->real_escape_string( get_order_lock_name( 'sco_test_flat' ) );
		$this->assertSame( '1', (string) $other->query( "SELECT GET_LOCK( '{$name}', 0 )" )->fetch_row()[0] );

		try {
			$this->assertFalse( lock_manual_order( 'sco_test_flat', 0 ) );
			$this->assertTrue( lock_manual_order( 'sco_test_other', 0 ), 'Another post type has its own lock.' );
			unlock_manual_order( 'sco_test_other' );

			$result = save_manual_order( 'sco_test_flat', array( $b, $a ) );
		} finally {
			$other->query( "SELECT RELEASE_LOCK( '{$name}' )" );
		}

		$this->assertWPError( $result );
		$this->assertSame( 'simple_content_order_busy', $result->get_error_code() );
		$this->assertSame( $before, $this->stored() );
	}

	/**
	 * The request refuses a stale or missing state with a message asking to reload; nothing is written.
	 *
	 * The 409 status itself is checked in the browser (save-conflict.spec.js).
	 */
	public function test_request_refuses_a_stale_state(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'editor' ) ) );
		list( $a, $b, $c, $d ) = $this->create_posts();
		$state                 = $this->opened_state();
		$nonce                 = wp_create_nonce( get_save_order_nonce_action( 'sco_test_flat' ) );
		$this->create_post( -1 );
		$before = $this->stored();

		foreach ( array(
			'stale state' => $state,
			'no state'    => null,
		) as $label => $sent ) {
			$fields = array(
				'post_type' => 'sco_test_flat',
				'nonce'     => $nonce,
				'order'     => implode( ',', array( $d, $c, $b, $a ) ),
			);
			if ( null !== $sent ) {
				$fields['state'] = $sent;
			}
			$response = $this->request( $fields );

			$this->assertFalse( $response['success'], $label );
			$this->assertSame( 'simple_content_order_conflict', $response['data']['code'], $label );
			$this->assertSame( 'The order has changed since this page was opened. Reload the page to see the current order; your changes here will be lost.', $response['data']['message'], $label );
			$this->assertSame( $before, $this->stored(), $label );
		}
	}

	/**
	 * With no concurrent change the request saves as before and answers with the new state.
	 */
	public function test_request_saves_and_answers_with_the_new_state(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'editor' ) ) );
		list( $a, $b ) = $this->create_posts();
		$nonce         = wp_create_nonce( get_save_order_nonce_action( 'sco_test_flat' ) );
		$ids           = array_keys( $this->stored() );

		$response = $this->request(
			array(
				'post_type' => 'sco_test_flat',
				'nonce'     => $nonce,
				'state'     => $this->opened_state(),
				'order'     => implode( ',', array_merge( array( $b, $a ), array_slice( $ids, 2 ) ) ),
			)
		);

		$this->assertTrue( $response['success'] );
		$this->assertSame( 2, $response['data']['changed'] );
		$this->assertSame( 'Order saved.', $response['data']['message'] );
		$this->assertSame( $this->opened_state(), $response['data']['state'] );
		$stored = $this->stored();
		$this->assertSame( array( 0, 1 ), array( $stored[ $b ], $stored[ $a ] ) );
	}
}
