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
 * Most posts written by one UPDATE statement while saving.
 *
 * Keeps each statement, which carries two placeholders per post, well below
 * the database's packet size.
 */
const SAVE_ORDER_BATCH = 500;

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

	$statuses     = array_values( array_diff( get_post_stati(), EXCLUDED_STATUSES ) );
	$placeholders = implode( ', ', array_fill( 0, count( $statuses ), '%s' ) );

	// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $placeholders only holds %s.
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Must see the stored values, not a cached copy.
	$rows = $wpdb->get_results(
		// phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- One replacement per status, spread into the call.
		$wpdb->prepare(
			"SELECT ID, menu_order FROM {$wpdb->posts} WHERE post_type = %s AND post_status IN ({$placeholders})",
			$post_type,
			...$statuses
		)
	);
	// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared

	$orders = array();
	foreach ( (array) $rows as $row ) {
		$orders[ (int) $row->ID ] = (int) $row->menu_order;
	}

	return $orders;
}

/**
 * Checks a new sequence against the posts in the ordine manuale, before anything is written.
 *
 * This is the single gate a save goes through: every check that can refuse a
 * save, including telling whether the order changed since the Pagina Ordina
 * was opened, belongs here, so a refused save never writes a thing.
 *
 * @param string          $post_type Post type slug.
 * @param int[]           $ids       Post IDs in the new order.
 * @param array<int, int> $current   `menu_order` keyed by post ID, from get_current_menu_orders().
 * @return \WP_Error|null Why the sequence is refused, or null if it may be saved.
 */
function validate_manual_order( string $post_type, array $ids, array $current ): ?\WP_Error {
	if ( ! $ids ) {
		return new \WP_Error( 'simple_content_order_empty_order', __( 'There is no order to save.', 'simple-content-order' ) );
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

	return null;
}

/**
 * Builds the post object a just-saved post's cache is cleaned with.
 *
 * Given an ID, clean_post_cache() loads the full post first, one query per post:
 * with ~1000 posts, more than the save itself. Given a post object it uses it as
 * it is. Only what it reads is filled, ID and post type; `menu_order` is the new
 * one. Trade-off: callbacks of the `clean_post_cache` action get this light post,
 * so one that reads other fields from it finds them empty.
 *
 * @param int    $id         Post ID.
 * @param string $post_type  Post type slug.
 * @param int    $menu_order New `menu_order`.
 * @return \WP_Post Light post, never cached or saved.
 */
function light_post_for_cache( int $id, string $post_type, int $menu_order ): \WP_Post {
	return new \WP_Post(
		(object) array(
			'ID'         => $id,
			'post_type'  => $post_type,
			'menu_order' => $menu_order,
			'filter'     => 'raw',
		)
	);
}

/**
 * Saves a new ordine manuale for a post type.
 *
 * The post at index 0 gets `menu_order` 0, the next one 1 and so on. Only the
 * posts whose stored `menu_order` differs are written, and nothing else in
 * them: not `post_modified`, so "last updated" dates, sitemaps and feeds stay
 * as they were, and no save hooks run. Each written post's cache is cleaned.
 *
 * Any post of the post type left out of `$ids` keeps its `menu_order`.
 *
 * A successful save also records the post type as initialized: the Pagina
 * Ordina retries a missing initialization when it opens, which would otherwise
 * overwrite the order just saved with the order by date.
 *
 * Does not check capabilities or nonces: the "Save order" request does.
 *
 * @param string $post_type Post type slug.
 * @param int[]  $ids       Post IDs in the new order, first to last.
 * @return int|\WP_Error Number of posts whose `menu_order` changed, or why
 *                       nothing was saved.
 */
function save_manual_order( string $post_type, array $ids ): int|\WP_Error {
	global $wpdb;

	if ( ! is_sortable_post_type( $post_type ) ) {
		return new \WP_Error( 'simple_content_order_not_sortable', __( 'This content cannot be sorted.', 'simple-content-order' ) );
	}

	$ids     = array_values( array_map( 'intval', $ids ) );
	$current = get_current_menu_orders( $post_type );
	$refused = validate_manual_order( $post_type, $ids, $current );
	if ( $refused ) {
		return $refused;
	}

	$changes = array();
	foreach ( $ids as $position => $id ) {
		if ( $current[ $id ] !== $position ) {
			$changes[ $id ] = $position;
		}
	}

	foreach ( array_chunk( $changes, SAVE_ORDER_BATCH, true ) as $batch ) {
		$cases = implode( ' ', array_fill( 0, count( $batch ), 'WHEN %d THEN %d' ) );
		$in    = implode( ', ', array_fill( 0, count( $batch ), '%d' ) );
		$args  = array();
		foreach ( $batch as $id => $position ) {
			$args[] = $id;
			$args[] = $position;
		}

		// One statement per batch instead of one per post: dragging the last post to the
		// top changes every row. wp_update_post() is out: it bumps post_modified, runs
		// every save hook and, with the light posts of the list, would blank the content.
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- $cases and $in only hold %d placeholders, which the sniffs can't see.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Writes only menu_order; the post cache is cleaned right after.
		$updated = $wpdb->query(
			// phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- Two replacements per post for the CASE and one for the IN list, spread into the call.
			$wpdb->prepare(
				"UPDATE {$wpdb->posts} SET menu_order = CASE ID {$cases} END WHERE ID IN ({$in})",
				...array_merge( $args, array_keys( $batch ) )
			)
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare

		foreach ( $batch as $id => $position ) {
			clean_post_cache( light_post_for_cache( $id, $post_type, $position ) );
		}

		if ( false === $updated ) {
			return new \WP_Error( 'simple_content_order_write_failed', __( 'The order could not be saved. Please try again.', 'simple-content-order' ) );
		}
	}

	mark_post_type_initialized( $post_type );

	return count( $changes );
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
 * `edit_others_posts`), then saves the order. Answers with JSON: on success the
 * number of changed posts and a message, on failure a message and an HTTP error.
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

	$result = save_manual_order( $post_type, $ids );
	if ( is_wp_error( $result ) ) {
		$status = 'simple_content_order_write_failed' === $result->get_error_code() ? 500 : 400;
		wp_send_json_error( array( 'message' => $result->get_error_message() ), $status );
	}

	wp_send_json_success(
		array(
			'changed' => $result,
			'message' => __( 'Order saved.', 'simple-content-order' ),
		)
	);
}
add_action( 'wp_ajax_' . SAVE_ORDER_ACTION, __NAMESPACE__ . '\ajax_save_manual_order' );
