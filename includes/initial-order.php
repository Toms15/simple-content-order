<?php
/**
 * Initial manual order: the first time a post type becomes ordinabile, its
 * ordine manuale is seeded from the publication date, so the site looks the
 * same as before.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Option holding the slugs of the post types whose ordine manuale has already
 * been initialized.
 *
 * It is kept apart from the post types ordinabili because that option drops the
 * slugs of post types not registered when it is saved: only this record tells a
 * first enabling from a later re-enabling. Slugs are never removed from it, so
 * disabling and re-enabling a post type leaves its ordine manuale as it is.
 */
const INITIALIZED_OPTION = 'simple_content_order_initialized_post_types';

/**
 * Post statuses left out of the ordine manuale.
 */
const EXCLUDED_STATUSES = array( 'trash', 'auto-draft' );

/**
 * Returns the post statuses the ordine manuale holds: every registered one but EXCLUDED_STATUSES.
 *
 * @return string[] Status slugs.
 */
function get_listed_statuses(): array {
	return array_values( array_diff( get_post_stati(), EXCLUDED_STATUSES ) );
}

/**
 * Returns the SQL condition, on the posts table, that picks the posts of the ordine manuale of a post type.
 *
 * The one condition the Pagina Ordina list, the check at save time and the
 * placing of new posts all read with: should they pick different sets, every
 * save would be a conflict.
 *
 * @param string $post_type Post type slug.
 * @return string Prepared condition, ready to put after WHERE.
 */
function get_listed_posts_where( string $post_type ): string {
	global $wpdb;

	$statuses     = get_listed_statuses();
	$placeholders = implode( ', ', array_fill( 0, count( $statuses ), '%s' ) );

	// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- $placeholders only holds %s, one per status, spread into the call.
	return $wpdb->prepare( "post_type = %s AND post_status IN ({$placeholders})", $post_type, ...$statuses );
}

/**
 * Returns the slugs of the post types whose ordine manuale has been initialized.
 *
 * @return string[] Slugs, in the order they were initialized.
 */
function get_initialized_post_types(): array {
	$initialized = get_option( INITIALIZED_OPTION, array() );

	if ( ! is_array( $initialized ) ) {
		return array();
	}

	return array_values( array_filter( $initialized, 'is_string' ) );
}

/**
 * Tells whether the ordine manuale of a post type has been initialized.
 *
 * @param string $post_type Post type slug.
 * @return bool True once the post type has been ordinabile at least once.
 */
function is_initialized_post_type( string $post_type ): bool {
	return in_array( $post_type, get_initialized_post_types(), true );
}

/**
 * Seeds the ordine manuale of a post type from the publication date.
 *
 * Every post of the post type, in any status but trash and auto-draft, gets a
 * `menu_order` by publication date, newest first: the newest post gets 0, the
 * next one 1 and so on. Posts published at the same moment follow their ID,
 * highest first. Only posts whose `menu_order` changes are written.
 *
 * This always rewrites the order; initialize_new_sortable_post_types() is what
 * makes sure it happens only once per post type.
 *
 * @param string $post_type Post type slug.
 * @return int|false Number of posts whose `menu_order` was changed, or false if
 *                   writing any of them failed.
 */
function initialize_manual_order( string $post_type ): int|false {
	global $wpdb;

	$statuses = get_listed_statuses();

	$posts = get_posts(
		array(
			'post_type'              => $post_type,
			'post_status'            => $statuses,
			'posts_per_page'         => -1,
			'orderby'                => array(
				'date' => 'DESC',
				'ID'   => 'DESC',
			),
			'no_found_rows'          => true,
			'update_post_meta_cache' => false,
			'update_post_term_cache' => false,
		)
	);

	$changed = 0;
	$failed  = false;

	foreach ( array_values( $posts ) as $position => $post ) {
		if ( (int) $post->menu_order === $position ) {
			continue;
		}

		// wp_update_post() would bump post_modified of every post (visible in "last
		// updated" dates, sitemaps and feeds) and run every save hook.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Writes only menu_order; the post cache is cleaned right after.
		$updated = $wpdb->update( $wpdb->posts, array( 'menu_order' => $position ), array( 'ID' => $post->ID ), array( '%d' ), array( '%d' ) );
		if ( false === $updated ) {
			$failed = true;
			continue;
		}

		clean_post_cache( $post->ID );
		++$changed;
	}

	return $failed ? false : $changed;
}

/**
 * Initializes the ordine manuale of the post types ordinabili seen for the first time.
 *
 * Each eligible post type in the list that is not in the initialized record is
 * initialized and added to the record; the others are left as they are.
 *
 * @param mixed $post_types Slugs of the post types ordinabili, as saved.
 * @return void
 */
function initialize_new_sortable_post_types( mixed $post_types ): void {
	if ( ! is_array( $post_types ) ) {
		return;
	}

	// Before `init` no post type is eligible, so nothing is initialized or recorded
	// until a later save; anything not eligible (e.g. Pages) is never touched.
	$eligible = array_intersect( array_keys( get_eligible_post_types() ), $post_types );
	$new      = array_diff( $eligible, get_initialized_post_types() );

	if ( ! $new ) {
		return;
	}

	$done = array();
	foreach ( $new as $post_type ) {
		// A post type whose initialization failed stays out of the record, so the next change of the sortable post types retries it.
		if ( false !== initialize_manual_order( $post_type ) ) {
			$done[] = $post_type;
		}
	}

	if ( $done ) {
		mark_post_type_initialized( ...$done );
	}
}

/**
 * Adds post types to the record of those whose ordine manuale has been initialized.
 *
 * @param string ...$post_types Post type slugs.
 * @return void
 */
function mark_post_type_initialized( string ...$post_types ): void {
	// Re-read the record right before writing it, so a concurrent save can't drop its slugs.
	$recorded    = get_initialized_post_types();
	$initialized = array_values( array_unique( array_merge( $recorded, $post_types ) ) );

	if ( $initialized !== $recorded ) {
		update_option( INITIALIZED_OPTION, $initialized, false );
	}
}

/**
 * Runs the initialization when the post types ordinabili are saved for the first time.
 *
 * @param string $option Option name.
 * @param mixed  $value  Saved value.
 * @return void
 */
function on_sortable_post_types_added( string $option, mixed $value ): void {
	initialize_new_sortable_post_types( $value );
}
add_action( 'add_option_' . SETTINGS_OPTION, __NAMESPACE__ . '\on_sortable_post_types_added', 10, 2 );

/**
 * Runs the initialization when the post types ordinabili change.
 *
 * @param mixed $old_value Previous value.
 * @param mixed $value     Saved value.
 * @return void
 */
function on_sortable_post_types_updated( mixed $old_value, mixed $value ): void {
	initialize_new_sortable_post_types( $value );
}
add_action( 'update_option_' . SETTINGS_OPTION, __NAMESPACE__ . '\on_sortable_post_types_updated', 10, 2 );
