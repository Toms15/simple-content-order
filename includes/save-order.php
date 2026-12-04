<?php
/**
 * Saving the ordine manuale from the Pagina Ordina: the "Save order" request and
 * the public API that writes the new sequence into `menu_order`.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * AJAX action of the "Save order" request.
 */
const SAVE_ORDER_ACTION = 'simple-content-order-save-order';

/**
 * Most posts whose cache is cleaned after one query that loads them in full.
 *
 * The cleaned posts are loaded whole, content included, so callbacks of the
 * `clean_post_cache` action get the real post: batches keep memory bounded
 * when the posts are heavy.
 */
const CACHE_CLEAN_BATCH = 100;

/**
 * Seconds a save waits for another write of the same ordine manuale to finish.
 */
const ORDER_LOCK_TIMEOUT = 5;

/**
 * Returns the nonce action of the "Save order" request of a post type.
 *
 * The post type is part of the action, so a nonce printed on one Pagina Ordina
 * can't save the order of another post type.
 *
 * @param string $post_type Post type slug.
 * @return string Nonce action.
 */
function get_save_order_nonce_action( string $post_type ): string {
	return SAVE_ORDER_ACTION . '-' . $post_type;
}

/**
 * Reads the `menu_order` of every post in the ordine manuale of a post type.
 *
 * Read straight from the database, never from the light posts of
 * get_manual_order_posts() or the object cache: this is what saving checks
 * and compares against.
 *
 * @param string $post_type Post type slug.
 * @return array<int, int> `menu_order` keyed by post ID, for every post in any
 *                         status but trash and auto-draft.
 */
function get_current_menu_orders( string $post_type ): array {
	global $wpdb;

	$where = get_listed_posts_where( $post_type );

	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Must see the stored values, not a cached copy; $where is prepared by get_listed_posts_where().
	$rows = $wpdb->get_results( "SELECT ID, menu_order FROM {$wpdb->posts} WHERE {$where}" );

	$orders = array();
	foreach ( (array) $rows as $row ) {
		$orders[ (int) $row->ID ] = (int) $row->menu_order;
	}

	return $orders;
}

/**
 * Sums up the state of an ordine manuale: which posts it holds and their `menu_order`.
 *
 * The Pagina Ordina carries the state of the order it shows and sends it back
 * with "Save order": a different state at save time means the order changed
 * meanwhile. Any change of the set of IDs counts, a post created, trashed,
 * restored or moved to another post type, and so does any changed `menu_order`,
 * even when the others keep theirs (a new post goes first with the lowest
 * `menu_order` minus one, touching no other post).
 *
 * @param array<int, int> $menu_orders `menu_order` keyed by post ID, from get_current_menu_orders().
 * @return string Opaque token, the same for the same IDs and `menu_order` in any key order.
 */
function get_order_state( array $menu_orders ): string {
	ksort( $menu_orders, SORT_NUMERIC );

	$pairs = array();
	foreach ( $menu_orders as $id => $menu_order ) {
		$pairs[] = (int) $id . ':' . (int) $menu_order;
	}

	return hash( 'sha256', implode( ',', $pairs ) );
}

/**
 * Returns the name of the database lock that guards the ordine manuale of a post type.
 *
 * Database locks are shared by every database of the server, so the name
 * carries the database and the posts table as well as the post type.
 *
 * @param string $post_type Post type slug.
 * @return string Lock name, within the 64 characters MySQL allows.
 */
function get_order_lock_name( string $post_type ): string {
	global $wpdb;

	return 'simple_content_order_' . md5( DB_NAME . '|' . $wpdb->posts . '|' . $post_type );
}

/**
 * Tells whether a database server lets one session hold several named locks.
 *
 * MySQL before 5.7 holds one named lock per session: GET_LOCK() silently
 * releases any other the session holds, such as another plugin's taken around
 * a bulk import that creates posts. MariaDB allows several since 10.0.2.
 *
 * The version is read from the server string alone: wpdb::db_version() keeps
 * only its leading number, which for a MariaDB that reports itself as
 * `5.5.5-10.11.6-MariaDB…` (through libmysqlclient, or some drop-ins) is the
 * `5.5.5` of the replication prefix, not the real version.
 *
 * @param string $server_info Server version string, as wpdb::db_server_info() gives it.
 * @return bool True if taking the lock of the ordine manuale leaves other named locks alone.
 */
function supports_several_named_locks( string $server_info ): bool {
	$mariadb = str_contains( strtolower( $server_info ), 'mariadb' );
	if ( $mariadb ) {
		$server_info = (string) preg_replace( '/^5\.5\.5-/', '', $server_info );
	}
	// Aurora reports `5.7.mysql_aurora.…`, leaving `5.7.`: the trailing dot is dropped so the result
	// doesn't depend on PHP's version_compare(), which ranks `5.7.` below `5.7` on PHP 8.1 but not on 8.4.
	$version = rtrim( (string) preg_replace( '/[^0-9.].*/', '', $server_info ), '.' );

	return version_compare( $version, $mariadb ? '10.0.2' : '5.7', '>=' );
}

/**
 * Takes the lock that guards the ordine manuale of a post type.
 *
 * Whoever reads the order to check it and then writes it (saving, placing a
 * new post first) holds the lock meanwhile, so no other of them runs in
 * between.
 *
 * With a replicated database (HyperDB, LudicrousDB) the rest of the request
 * reads from the primary: the lock must be taken on one server for all, and
 * the order checked under it must not be a replica's lagging copy. On a
 * multi-primary cluster (Galera, Percona XtraDB Cluster) named locks hold on
 * one node only, so saves made through different nodes are not kept apart.
 *
 * No lock is taken where the server would release another named lock of the
 * session to take this one (see supports_several_named_locks()), nor where
 * there are no named locks at all (the SQLite drop-in): the caller goes on
 * without one. Errors are suppressed, so they are not logged either.
 *
 * @param string $post_type Post type slug.
 * @param int    $timeout   Seconds to wait for the lock.
 * @return bool|null True once taken, false if it is still held by another
 *                   request after `$timeout`, null if no lock can be taken
 *                   (the caller goes on without one).
 */
function lock_manual_order( string $post_type, int $timeout = ORDER_LOCK_TIMEOUT ): ?bool {
	global $wpdb;

	if ( method_exists( $wpdb, 'send_reads_to_masters' ) ) {
		$wpdb->send_reads_to_masters();
	}

	if ( ! supports_several_named_locks( (string) $wpdb->db_server_info() ) ) {
		return null;
	}

	$suppressed = $wpdb->suppress_errors();
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- A lock, not data.
	$taken = $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK( %s, %d )', get_order_lock_name( $post_type ), $timeout ) );
	$wpdb->suppress_errors( $suppressed );

	return null === $taken ? null : '1' === (string) $taken;
}

/**
 * Releases the lock taken with lock_manual_order().
 *
 * @param string $post_type Post type slug.
 * @return void
 */
function unlock_manual_order( string $post_type ): void {
	global $wpdb;

	$suppressed = $wpdb->suppress_errors();
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- A lock, not data.
	$wpdb->query( $wpdb->prepare( 'SELECT RELEASE_LOCK( %s )', get_order_lock_name( $post_type ) ) );
	$wpdb->suppress_errors( $suppressed );
}

/**
 * Checks a new sequence against the posts in the ordine manuale, before anything is written.
 *
 * This is the single gate a save goes through: every check that can refuse a
 * save, including telling whether the order changed since the Pagina Ordina
 * was opened, belongs here, so a refused save never writes a thing.
 *
 * With `$opened_state`, the state of the order the Pagina Ordina showed, the
 * sequence is refused if the order has changed since (see get_order_state()),
 * and must list every post of the order, as the Pagina Ordina does. The
 * conflict is checked before the posts: a post trashed meanwhile is a change
 * of the order, not a foreign post.
 *
 * @param string          $post_type    Post type slug.
 * @param int[]           $ids          Post IDs in the new order.
 * @param array<int, int> $current      `menu_order` keyed by post ID, from get_current_menu_orders().
 * @param string|null     $opened_state State of the order when the Pagina Ordina was opened, from
 *                                      get_order_state(); null to skip the conflict check.
 * @return \WP_Error|null Why the sequence is refused, or null if it may be saved.
 */
function validate_manual_order( string $post_type, array $ids, array $current, ?string $opened_state = null ): ?\WP_Error {
	if ( ! $ids ) {
		return new \WP_Error( 'simple_content_order_empty_order', __( 'There is no order to save.', 'simple-content-order' ) );
	}

	if ( null !== $opened_state && ! hash_equals( get_order_state( $current ), $opened_state ) ) {
		return new \WP_Error(
			'simple_content_order_conflict',
			__( 'The order has changed since this page was opened. Reload the page to see the current order; your changes here will be lost.', 'simple-content-order' ),
			array( 'post_type' => $post_type )
		);
	}

	if ( count( $ids ) !== count( array_unique( $ids ) ) ) {
		return new \WP_Error( 'simple_content_order_duplicate_posts', __( 'The order lists the same item more than once.', 'simple-content-order' ) );
	}

	// Only posts of this post type, in a status the Pagina Ordina lists.
	foreach ( $ids as $id ) {
		if ( ! array_key_exists( $id, $current ) ) {
			return new \WP_Error(
				'simple_content_order_foreign_post',
				__( 'The order holds an item that cannot be sorted here.', 'simple-content-order' ),
				array( 'post_type' => $post_type )
			);
		}
	}

	if ( null !== $opened_state && count( $ids ) !== count( $current ) ) {
		return new \WP_Error( 'simple_content_order_incomplete_order', __( 'The order does not list every item. Reload the page and try again.', 'simple-content-order' ) );
	}

	return null;
}

/**
 * Cleans the cache of posts whose `menu_order` was just written.
 *
 * Given an ID, clean_post_cache() loads the post one query at a time: with
 * ~1000 posts, more than the save itself. Instead each batch is dropped from
 * the cache and loaded again in one query, so clean_post_cache() finds the
 * full, up-to-date post and hands it to the callbacks of its action.
 *
 * @param int[] $ids Post IDs.
 * @return void
 */
function clean_saved_posts_cache( array $ids ): void {
	foreach ( array_chunk( $ids, CACHE_CLEAN_BATCH ) as $batch ) {
		// Cached copies still hold the old menu_order; _prime_post_caches() skips cached posts.
		wp_cache_delete_multiple( $batch, 'posts' );
		_prime_post_caches( $batch, false, false );

		foreach ( $batch as $id ) {
			clean_post_cache( $id );
		}
	}
}

/**
 * Saves a new ordine manuale for a post type.
 *
 * The post at index 0 gets `menu_order` 0, the next one 1 and so on. Only the
 * posts whose stored `menu_order` differs are written, and nothing else in
 * them: not `post_modified`, so "last updated" dates, sitemaps and feeds stay
 * as they were, and no save hooks run. Each written post's cache is cleaned.
 *
 * The posts are written in one statement: if it fails, none of them changes.
 *
 * Any post of the post type left out of `$ids` keeps its `menu_order`.
 *
 * With `$opened_state`, the save is refused, writing nothing, if the order has
 * changed since that state was read (see validate_manual_order()).
 *
 * A successful save also records the post type as initialized: the Pagina
 * Ordina retries a missing initialization when it opens, which would otherwise
 * overwrite the order just saved with the order by date.
 *
 * Does not check capabilities or nonces: the "Save order" request does.
 *
 * @param string      $post_type    Post type slug.
 * @param int[]       $ids          Post IDs in the new order, first to last.
 * @param string|null $opened_state State of the order the new one was made from, from
 *                                  get_order_state(); null to skip the conflict check.
 * @return int|\WP_Error Number of posts whose `menu_order` changed, or why
 *                       nothing was saved.
 */
function save_manual_order( string $post_type, array $ids, ?string $opened_state = null ): int|\WP_Error {
	$saved = save_manual_order_with_state( $post_type, $ids, $opened_state );

	return is_wp_error( $saved ) ? $saved : $saved['changed'];
}

/**
 * Saves a new ordine manuale for a post type, like save_manual_order(), and returns its new state.
 *
 * The check and the write run under the lock of the ordine manuale (see
 * lock_manual_order()), so no other save, and no new post placed first, can
 * change the order between them. The new state is worked out from the order
 * read under the lock plus the posts written, not read again: any change made
 * by anyone else afterwards makes the next save of the same page a conflict.
 *
 * @param string      $post_type    Post type slug.
 * @param int[]       $ids          Post IDs in the new order, first to last.
 * @param string|null $opened_state State of the order the new one was made from; null to skip the conflict check.
 * @return array{changed: int, state: string}|\WP_Error Number of posts whose
 *         `menu_order` changed and the state of the order once saved, or why
 *         nothing was saved.
 */
function save_manual_order_with_state( string $post_type, array $ids, ?string $opened_state = null ): array|\WP_Error {
	if ( ! is_sortable_post_type( $post_type ) ) {
		return new \WP_Error( 'simple_content_order_not_sortable', __( 'This content cannot be sorted.', 'simple-content-order' ) );
	}

	$locked = lock_manual_order( $post_type );
	if ( false === $locked ) {
		return new \WP_Error( 'simple_content_order_busy', __( 'The order is being saved by someone else. Please try again in a moment.', 'simple-content-order' ) );
	}

	try {
		return write_manual_order( $post_type, array_values( array_map( 'intval', $ids ) ), $opened_state );
	} finally {
		if ( $locked ) {
			unlock_manual_order( $post_type );
		}
	}
}

/**
 * Checks and writes a new ordine manuale; the caller holds its lock.
 *
 * @param string      $post_type    Post type slug, ordinabile.
 * @param int[]       $ids          Post IDs in the new order, first to last.
 * @param string|null $opened_state State of the order the new one was made from; null to skip the conflict check.
 * @return array{changed: int, state: string}|\WP_Error See save_manual_order_with_state().
 */
function write_manual_order( string $post_type, array $ids, ?string $opened_state ): array|\WP_Error {
	global $wpdb;

	$current = get_current_menu_orders( $post_type );
	$refused = validate_manual_order( $post_type, $ids, $current, $opened_state );
	if ( $refused ) {
		return $refused;
	}

	$changes = array();
	foreach ( $ids as $position => $id ) {
		if ( $current[ $id ] !== $position ) {
			$changes[ $id ] = $position;
		}
	}

	if ( $changes ) {
		$cases = implode( ' ', array_fill( 0, count( $changes ), 'WHEN %d THEN %d' ) );
		$in    = implode( ', ', array_fill( 0, count( $changes ), '%d' ) );
		$args  = array();
		foreach ( $changes as $id => $position ) {
			$args[] = $id;
			$args[] = $position;
		}

		// One statement for every changed post: dragging the last post to the top changes
		// every row, and a single statement is atomic, so a failed save writes nothing
		// (~33 bytes per post: 1000 posts take ~33 KB, far below max_allowed_packet).
		// No transaction: START TRANSACTION would commit any transaction already open.
		// wp_update_post() is out: it bumps post_modified, runs every save hook and, with
		// the light posts of the list, would blank the content.
		// A database error is still logged, but not printed: printed, it would break the JSON answer.
		$shown = $wpdb->hide_errors();
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- $cases and $in only hold %d placeholders, which the sniffs can't see.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Writes only menu_order; the post cache is cleaned right after.
		$updated = $wpdb->query(
			// phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- Two replacements per post for the CASE and one for the IN list, spread into the call.
			$wpdb->prepare(
				"UPDATE {$wpdb->posts} SET menu_order = CASE ID {$cases} END WHERE ID IN ({$in})",
				...array_merge( $args, array_keys( $changes ) )
			)
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare
		$wpdb->show_errors( $shown );

		if ( false === $updated ) {
			return new \WP_Error( 'simple_content_order_write_failed', __( 'The order could not be saved. Please try again.', 'simple-content-order' ) );
		}

		clean_saved_posts_cache( array_keys( $changes ) );
	}

	mark_post_type_initialized( $post_type );

	return array(
		'changed' => count( $changes ),
		'state'   => get_order_state( array_replace( $current, $changes ) ),
	);
}

/**
 * Parses the order sent by the Pagina Ordina: post IDs separated by commas.
 *
 * The IDs travel as one string, not as an array field: with ~1000 posts an
 * array would run into PHP's `max_input_vars` (1000 by default), which drops
 * the fields past the limit without an error.
 *
 * @param mixed $value Submitted value.
 * @return int[]|null Post IDs in order, or null if the value is not a list of IDs.
 */
function parse_submitted_order( mixed $value ): ?array {
	if ( ! is_string( $value ) || ! preg_match( '/^[1-9][0-9]*(,[1-9][0-9]*)*$/', $value ) ) {
		return null;
	}

	return array_map( 'intval', explode( ',', $value ) );
}

/**
 * Handles the "Save order" request of the Pagina Ordina.
 *
 * Checks the nonce of the post type and that the user may reorder it (its
 * `edit_others_posts`), then saves the order unless it changed since the page
 * was opened (the `state` field, see get_order_state()). Answers with JSON: on
 * success the number of changed posts, the new state of the order and a
 * message; on failure an error code, a message and an HTTP error, 409 for a
 * conflict.
 *
 * @return void
 */
function ajax_save_manual_order(): void {
	// phpcs:disable WordPress.Security.NonceVerification.Missing -- The post type is read to pick the nonce action, verified right below.
	$post_type = isset( $_POST['post_type'] ) && is_string( $_POST['post_type'] ) ? sanitize_key( wp_unslash( $_POST['post_type'] ) ) : '';
	// phpcs:enable WordPress.Security.NonceVerification.Missing

	if ( '' === $post_type || ! check_ajax_referer( get_save_order_nonce_action( $post_type ), 'nonce', false ) ) {
		wp_send_json_error(
			array( 'message' => __( 'Your session has expired. Please reload the page.', 'simple-content-order' ) ),
			403
		);
	}

	if ( ! current_user_can_reorder( $post_type ) ) {
		wp_send_json_error(
			array( 'message' => __( 'Sorry, you are not allowed to reorder this content.', 'simple-content-order' ) ),
			403
		);
	}

	$ids = parse_submitted_order( isset( $_POST['order'] ) ? sanitize_text_field( wp_unslash( $_POST['order'] ) ) : null );
	if ( null === $ids ) {
		wp_send_json_error(
			array( 'message' => __( 'There is no order to save.', 'simple-content-order' ) ),
			400
		);
	}

	// A page that sends no state (one opened before an update of the plugin) can't tell what it showed: a conflict.
	$opened_state = isset( $_POST['state'] ) && is_string( $_POST['state'] ) ? sanitize_text_field( wp_unslash( $_POST['state'] ) ) : '';

	$result = save_manual_order_with_state( $post_type, $ids, $opened_state );
	if ( is_wp_error( $result ) ) {
		$statuses = array(
			'simple_content_order_conflict'     => 409,
			'simple_content_order_busy'         => 503,
			'simple_content_order_write_failed' => 500,
		);
		wp_send_json_error(
			array(
				'code'    => $result->get_error_code(),
				'message' => $result->get_error_message(),
			),
			$statuses[ $result->get_error_code() ] ?? 400
		);
	}

	wp_send_json_success(
		array(
			'changed' => $result['changed'],
			'state'   => $result['state'],
			'message' => __( 'Order saved.', 'simple-content-order' ),
		)
	);
}
add_action( 'wp_ajax_' . SAVE_ORDER_ACTION, __NAMESPACE__ . '\ajax_save_manual_order' );
