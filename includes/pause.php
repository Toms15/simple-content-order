<?php
/**
 * Pausa dell'ordinamento: while a post type that has been ordinabile is not
 * (taken out of the Impostazioni di ordinamento, or the plugin inactive), new
 * posts are not placed first; when it is ordinabile again, the posts created
 * meanwhile go to the top of its ordine manuale.
 *
 * Posts created during a pause are told apart by their ID: when the pause
 * starts the highest ID of the post type is recorded, and every post above it
 * was created later (see docs/adr/0003-pausa-riconosciuta-dall-id.md).
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Option holding, for every post type in pause, the highest post ID when the pause started.
 *
 * Autoloaded, so checking for pauses to end costs no query on each request;
 * once written it stays, empty when no post type is in pause. A site that
 * lacks it (updated from a version without pauses) gets it on its first
 * request, see end_pauses_of_sortable_post_types().
 */
const PAUSES_OPTION = 'simple_content_order_paused_post_types';

/**
 * Returns the post types in pause, with the highest post ID recorded when each pause started.
 *
 * @return array<string, int> Highest post ID keyed by post type slug.
 */
function get_paused_post_types(): array {
	$paused = get_option( PAUSES_OPTION, array() );

	if ( ! is_array( $paused ) ) {
		return array();
	}

	$valid = array();
	foreach ( $paused as $post_type => $highest_id ) {
		if ( is_string( $post_type ) && is_int( $highest_id ) && $highest_id >= 0 ) {
			$valid[ $post_type ] = $highest_id;
		}
	}

	return $valid;
}

/**
 * Returns the post types in pause as stored, past the options cache.
 *
 * The cache holds the options as they were when the request started: a write
 * meanwhile by another request (a pause ended, or started) is only seen in the
 * database. Read with this right before changing the record.
 *
 * @return array<string, int> Highest post ID keyed by post type slug.
 */
function get_stored_paused_post_types(): array {
	wp_cache_delete( 'alloptions', 'options' );
	wp_cache_delete( 'notoptions', 'options' );
	wp_cache_delete( PAUSES_OPTION, 'options' );

	return get_paused_post_types();
}

/**
 * Returns the highest ID among the posts of a post type, auto-drafts left out.
 *
 * An auto-draft is not a post yet: one opened before a pause and saved during
 * it is created during the pause, and should it have the highest ID it is
 * among the posts that go first.
 *
 * @param string $post_type Post type slug.
 * @return int Highest post ID, 0 when the post type has no post.
 */
function get_highest_post_id( string $post_type ): int {
	global $wpdb;

	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Must see the stored posts, not a cached copy.
	return (int) $wpdb->get_var( $wpdb->prepare( "SELECT MAX(ID) FROM {$wpdb->posts} WHERE post_type = %s AND post_status <> 'auto-draft'", $post_type ) );
}

/**
 * Starts a pause for post types, recording their highest post ID.
 *
 * Only post types whose ordine manuale has been initialized get a pause: one
 * never ordinabile is initialized from the publication date when first
 * enabled. A post type already in pause keeps the ID recorded by the first
 * event: a pause that overlaps another counts from the start of the first.
 *
 * @param mixed[] $post_types Post type slugs; anything but a string is ignored.
 * @return void
 */
function start_pauses( array $post_types ): void {
	$recorded = get_stored_paused_post_types();
	$paused   = $recorded;

	foreach ( array_intersect( get_initialized_post_types(), array_filter( $post_types, 'is_string' ) ) as $post_type ) {
		if ( ! isset( $paused[ $post_type ] ) ) {
			$paused[ $post_type ] = get_highest_post_id( $post_type );
		}
	}

	if ( $paused !== $recorded ) {
		update_option( PAUSES_OPTION, $paused, true );
	}
}

/**
 * Starts a pause for every post type in the Impostazioni di ordinamento.
 *
 * Reads the saved slugs, not get_sortable_post_types(): a post type not
 * registered yet in this request (its plugin loaded later) still gets its
 * pause, which ends only once it is registered and ordinabile again.
 *
 * @return void
 */
function start_pauses_of_sortable_post_types(): void {
	$saved = get_option( SETTINGS_OPTION, array() );

	start_pauses( is_array( $saved ) ? $saved : array() );
}

/**
 * Ends the pause of a post type: the posts created during it go to the top of its ordine manuale.
 *
 * Runs under the lock of the ordine manuale, as saving and placing a new post
 * do. With the lock still held by another request after the wait, or should a
 * write fail, the pause goes on and the next request that sees the post type
 * ordinabile tries again (see end_pauses_of_sortable_post_types()).
 *
 * @param string $post_type Post type slug.
 * @return bool True once the pause is over (or there was none), false if it goes on.
 */
function end_pause( string $post_type ): bool {
	$locked = lock_manual_order( $post_type );
	if ( false === $locked ) {
		return false;
	}

	try {
		// Read from the database under the lock, so a request that ended this pause, or
		// started another, meanwhile is seen: neither is redone nor lost.
		$paused = get_stored_paused_post_types();
		if ( ! isset( $paused[ $post_type ] ) ) {
			return true;
		}

		if ( ! put_posts_above_id_first( $post_type, $paused[ $post_type ] ) ) {
			return false;
		}

		unset( $paused[ $post_type ] );
		update_option( PAUSES_OPTION, $paused, true );

		return true;
	} finally {
		if ( $locked ) {
			unlock_manual_order( $post_type );
		}
	}
}

/**
 * Puts the posts of an ordine manuale whose ID is above a value ahead of all the others.
 *
 * Among themselves they go by publication date, newest first, then by ID,
 * highest first. The other posts keep their `menu_order`, so their order does
 * not change. Only `menu_order` is written, and only where it changes: neither
 * `post_modified` nor any save hook is touched. The posts' cache is cleaned.
 * Running it again with the same value changes nothing.
 *
 * @param string $post_type  Post type slug.
 * @param int    $highest_id Highest ID of the posts that stay where they are.
 * @return bool True if every post is in place, false if writing any of them failed.
 */
function put_posts_above_id_first( string $post_type, int $highest_id ): bool {
	global $wpdb;

	$where = get_listed_posts_where( $post_type );

	// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Must see the stored values, not a cached copy; $where is prepared by get_listed_posts_where().
	$created = $wpdb->get_results( $wpdb->prepare( "SELECT ID, menu_order FROM {$wpdb->posts} WHERE {$where} AND ID > %d ORDER BY post_date DESC, ID DESC", $highest_id ) );
	$lowest  = $wpdb->get_var( $wpdb->prepare( "SELECT MIN(menu_order) FROM {$wpdb->posts} WHERE {$where} AND ID <= %d", $highest_id ) );
	// phpcs:enable

	$created = (array) $created;
	$first   = null === $lowest ? 0 : (int) $lowest - count( $created );
	$failed  = false;

	foreach ( array_values( $created ) as $position => $post ) {
		$menu_order = $first + $position;
		if ( (int) $post->menu_order === $menu_order ) {
			continue;
		}

		// wp_update_post() would bump post_modified and run every save hook.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Writes only menu_order; the post cache is cleaned right after.
		$updated = $wpdb->update( $wpdb->posts, array( 'menu_order' => $menu_order ), array( 'ID' => $post->ID ), array( '%d' ), array( '%d' ) );
		if ( false === $updated ) {
			$failed = true;
			continue;
		}

		clean_post_cache( (int) $post->ID );
	}

	return ! $failed;
}

/**
 * Ends the pause of every post type in pause that is ordinabile.
 *
 * Runs when the plugin is activated and on every request once WordPress is
 * loaded: the pause of a post type registered too late for the activation
 * (its plugin activated in the same bulk action, or not loaded at all) ends on
 * the first request that sees it ordinabile. With no pause recorded it costs
 * nothing: the option is autoloaded. Where the option is missing it is created,
 * so the following requests find it among the autoloaded options.
 *
 * @return void
 */
function end_pauses_of_sortable_post_types(): void {
	if ( null === get_option( PAUSES_OPTION, null ) ) {
		// No option, no pause: nothing to end.
		add_option( PAUSES_OPTION, array(), '', true );
		return;
	}

	$paused = get_paused_post_types();
	if ( ! $paused ) {
		return;
	}

	foreach ( array_intersect( get_sortable_post_types(), array_keys( $paused ) ) as $post_type ) {
		end_pause( $post_type );
	}
}
add_action( 'wp_loaded', __NAMESPACE__ . '\end_pauses_of_sortable_post_types', PHP_INT_MAX );

/**
 * Ends the pauses of the post types back in the Impostazioni di ordinamento when they are saved for the first time.
 *
 * @return void
 */
function on_sortable_post_types_added_end_pauses(): void {
	end_pauses_of_sortable_post_types();
}
add_action( 'add_option_' . SETTINGS_OPTION, __NAMESPACE__ . '\on_sortable_post_types_added_end_pauses' );

/**
 * Starts the pause of the post types taken out of the Impostazioni di ordinamento and ends that of those put back.
 *
 * @param mixed $old_value Previous value.
 * @param mixed $value     Saved value.
 * @return void
 */
function on_sortable_post_types_updated_pause( mixed $old_value, mixed $value ): void {
	start_pauses( array_diff( is_array( $old_value ) ? $old_value : array(), is_array( $value ) ? $value : array() ) );
	end_pauses_of_sortable_post_types();
}
add_action( 'update_option_' . SETTINGS_OPTION, __NAMESPACE__ . '\on_sortable_post_types_updated_pause', 10, 2 );

/**
 * Ends the pauses of the post types ordinabili when the plugin is activated, on every site when network-wide.
 *
 * @param bool $network_wide Whether the plugin is activated for the whole network.
 * @return void
 */
function on_activation( bool $network_wide = false ): void {
	if ( $network_wide ) {
		run_on_every_site( __NAMESPACE__ . '\end_pauses_of_sortable_post_types' );
	} else {
		end_pauses_of_sortable_post_types();
	}
}
register_activation_hook( PLUGIN_FILE, __NAMESPACE__ . '\on_activation' );

/**
 * Starts the pause of the post types ordinabili when the plugin is deactivated, on every site when network-wide.
 *
 * @param bool $network_wide Whether the plugin is deactivated for the whole network.
 * @return void
 */
function on_deactivation( bool $network_wide = false ): void {
	if ( $network_wide ) {
		run_on_every_site( __NAMESPACE__ . '\start_pauses_of_sortable_post_types' );
	} else {
		start_pauses_of_sortable_post_types();
	}
}
register_deactivation_hook( PLUGIN_FILE, __NAMESPACE__ . '\on_deactivation' );
