<?php
/**
 * New posts of a post type ordinabile go to the top of its ordine manuale.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Statuses a post has before it is created, as `transition_post_status` reports them.
 *
 * `new` is a post being inserted; `auto-draft` is the placeholder the editors
 * open, which becomes a real post on its first save (draft, publish…).
 */
const UNCREATED_STATUSES = array( 'new', 'auto-draft' );

/**
 * Returns the `menu_order` that puts a post ahead of every other post of its post type.
 *
 * One less than the lowest `menu_order` among the other posts in the ordine
 * manuale, negative if need be; 0 when the post type has no other post.
 * Read straight from the database, never from the object cache.
 *
 * @param string $post_type Post type slug.
 * @param int    $post_id   ID of the post to leave out.
 * @return int `menu_order` for the first place.
 */
function get_first_menu_order( string $post_type, int $post_id ): int {
	global $wpdb;

	$statuses     = array_values( array_diff( get_post_stati(), EXCLUDED_STATUSES ) );
	$placeholders = implode( ', ', array_fill( 0, count( $statuses ), '%s' ) );

	// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $placeholders only holds %s.
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Must see the stored values, not a cached copy.
	$lowest = $wpdb->get_var(
		// phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- One replacement per status, spread into the call.
		$wpdb->prepare(
			"SELECT MIN(menu_order) FROM {$wpdb->posts} WHERE post_type = %s AND ID <> %d AND post_status IN ({$placeholders})",
			$post_type,
			$post_id,
			...$statuses
		)
	);
	// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared

	return null === $lowest ? 0 : (int) $lowest - 1;
}

/**
 * Puts a post at the top of the ordine manuale of its post type.
 *
 * Only the post's `menu_order` is written, nothing else: the other posts keep
 * their `menu_order`, so their order among themselves does not change, and
 * neither `post_modified` nor any save hook is touched. The post's cache is
 * cleaned.
 *
 * Does nothing for a post type that is not ordinabile.
 *
 * @param \WP_Post $post Post to move; its `menu_order` is updated too.
 * @return bool True if the post is now first, false if nothing was written.
 */
function place_post_first( \WP_Post $post ): bool {
	if ( ! is_sortable_post_type( $post->post_type ) ) {
		return false;
	}

	// Under the lock of the ordine manuale, so a save running meanwhile can't renumber the
	// other posts between the read of the lowest menu_order and this write. A post is
	// never left unplaced for the lock: past the wait it goes on without it.
	$locked = lock_manual_order( $post->post_type );

	try {
		return write_first_menu_order( $post );
	} finally {
		if ( $locked ) {
			unlock_manual_order( $post->post_type );
		}
	}
}

/**
 * Writes the `menu_order` that puts a post first; place_post_first() holds the lock.
 *
 * @param \WP_Post $post Post to move; its `menu_order` is updated too.
 * @return bool True if the post is now first, false if nothing was written.
 */
function write_first_menu_order( \WP_Post $post ): bool {
	global $wpdb;

	$first = get_first_menu_order( $post->post_type, $post->ID );

	if ( (int) $post->menu_order !== $first ) {
		// wp_update_post() would run every save hook again, from inside one.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Writes only menu_order; the post cache is cleaned right after.
		$updated = $wpdb->update( $wpdb->posts, array( 'menu_order' => $first ), array( 'ID' => $post->ID ), array( '%d' ), array( '%d' ) );
		if ( false === $updated ) {
			return false;
		}

		clean_post_cache( $post->ID );
	}

	$post->menu_order = $first;

	return true;
}

/**
 * Puts a post at the top of the ordine manuale when it is created.
 *
 * A post counts as created when it leaves `new` or `auto-draft` for any status
 * but trash and auto-draft: a post inserted directly (REST API, WP-CLI,
 * importers, duplicates) or the auto-draft of an editor saved for the first
 * time. Later changes of status, untrashing included, are edits and leave the
 * post where it is.
 *
 * The post object is updated as well, so the hooks that run after this one
 * (`save_post`, `wp_insert_post`…) see the new `menu_order`.
 *
 * Two posts created at the same moment may get the same `menu_order`: both
 * still come before every older post, and between them the newest goes first,
 * as for any posts sharing a `menu_order`.
 *
 * @param string   $new_status New post status.
 * @param string   $old_status Previous post status.
 * @param \WP_Post $post       Post.
 * @return void
 */
function on_post_status_transition( string $new_status, string $old_status, \WP_Post $post ): void {
	if ( ! in_array( $old_status, UNCREATED_STATUSES, true ) || in_array( $new_status, EXCLUDED_STATUSES, true ) ) {
		return;
	}

	place_post_first( $post );
}
add_action( 'transition_post_status', __NAMESPACE__ . '\on_post_status_transition', 10, 3 );

/**
 * Keeps the stored `menu_order` when a classic editor form drawn on the auto-draft is submitted.
 *
 * The classic editor draws its form, Order field included (post types with
 * `page-attributes`), on the auto-draft, so the field holds the auto-draft's
 * `menu_order`. An autosave or a preview may turn the auto-draft into a draft,
 * which puts it first; "Publish" or "Save draft" would then write the stale
 * Order field back and move the post down. While the form tells, with its
 * `original_post_status` field, that it was drawn on the auto-draft, the
 * `menu_order` it sends is ignored and the stored one kept: the one the post
 * got when created, or the one saved meanwhile in the Pagina Ordina. Once the
 * form is drawn again on the created post, the Order field is an edit like any
 * other and is saved.
 *
 * The block editor needs nothing of the kind: it sends only the fields the user
 * changed.
 *
 * @param array<string, mixed> $data                Post fields about to be written, slashed.
 * @param array<string, mixed> $postarr             Post fields as passed, sanitized.
 * @param array<string, mixed> $unsanitized_postarr Post fields as passed.
 * @param bool                 $update              Whether an existing post is being updated.
 * @return array<string, mixed> Post fields to write.
 */
function keep_menu_order_of_form_drawn_on_auto_draft( array $data, array $postarr, array $unsanitized_postarr, bool $update ): array {
	global $wpdb;

	if ( ! $update || empty( $postarr['ID'] ) || 'auto-draft' !== ( $unsanitized_postarr['original_post_status'] ?? null ) ) {
		return $data;
	}

	if ( ! is_sortable_post_type( (string) $data['post_type'] ) ) {
		return $data;
	}

	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Must see the stored value, not a cached copy.
	$stored = $wpdb->get_var( $wpdb->prepare( "SELECT menu_order FROM {$wpdb->posts} WHERE ID = %d", $postarr['ID'] ) );
	if ( null !== $stored ) {
		$data['menu_order'] = (int) $stored;
	}

	return $data;
}
add_filter( 'wp_insert_post_data', __NAMESPACE__ . '\keep_menu_order_of_form_drawn_on_auto_draft', 10, 4 );
