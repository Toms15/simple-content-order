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
 * @return int Number of posts whose `menu_order` was changed.
 */
function initialize_manual_order( string $post_type ): int {
	global $wpdb;

	$statuses = array_values( array_diff( get_post_stati(), EXCLUDED_STATUSES ) );

	$posts = get_posts(
		array(
			'post_type'        => $post_type,
			'post_status'      => $statuses,
			'posts_per_page'   => -1,
			'orderby'          => array(
				'date' => 'DESC',
				'ID'   => 'DESC',
			),
			'fields'           => 'ids',
			'suppress_filters' => true,
			'no_found_rows'    => true,
		)
	);

	if ( ! $posts ) {
		return 0;
	}

	// One query reads the current positions, so unchanged posts cost nothing.
	$ids          = array_map( 'intval', $posts );
	$placeholders = implode( ',', array_fill( 0, count( $ids ), '%d' ) );
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Reads menu_order of the posts just queried; no WordPress API returns it without loading every post.
	$current = $wpdb->get_results(
		// phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $placeholders holds one %d per ID.
		$wpdb->prepare( "SELECT ID, menu_order FROM {$wpdb->posts} WHERE ID IN ( {$placeholders} )", $ids ),
		OBJECT_K
	);

	$changed = 0;

	foreach ( $ids as $position => $id ) {
		if ( isset( $current[ $id ] ) && (int) $current[ $id ]->menu_order === $position ) {
			continue;
		}

		// wp_update_post() would run every save hook and create a revision per post.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Writes only menu_order; the post cache is cleaned right after.
		$wpdb->update( $wpdb->posts, array( 'menu_order' => $position ), array( 'ID' => $id ), array( '%d' ), array( '%d' ) );
		clean_post_cache( $id );
		++$changed;
	}

	return $changed;
}

/**
 * Initializes the ordine manuale of the post types ordinabili seen for the first time.
 *
 * Each post type in the list that is not in the initialized record is
 * initialized and added to the record; the others are left as they are.
 *
 * @param mixed $post_types Slugs of the post types ordinabili, as saved.
 * @return void
 */
function initialize_new_sortable_post_types( mixed $post_types ): void {
	if ( ! is_array( $post_types ) ) {
		return;
	}

	$initialized = get_initialized_post_types();
	$new         = array_diff( array_filter( $post_types, 'is_string' ), $initialized );

	if ( ! $new ) {
		return;
	}

	foreach ( $new as $post_type ) {
		initialize_manual_order( $post_type );
		$initialized[] = $post_type;
	}

	update_option( INITIALIZED_OPTION, array_values( array_unique( $initialized ) ), false );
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
