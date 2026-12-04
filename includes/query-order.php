<?php
/**
 * Applies the ordine manuale to the queries of the post types ordinabili.
 *
 * The ordine manuale is a default, not a rule (ADR-0001): it applies only to
 * queries that ask for no `orderby`. On those queries sticky posts stay where
 * the ordine manuale puts them (ADR-0002).
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Sort applied to the queries that follow the ordine manuale.
 *
 * Posts sharing a `menu_order` follow the initial order, newest first, then
 * highest ID first: the same sequence as the Pagina Ordina.
 */
const MANUAL_ORDER_ORDERBY = array(
	'menu_order' => 'ASC',
	'date'       => 'DESC',
	'ID'         => 'DESC',
);

/**
 * Priority of the `pre_get_posts` callback.
 *
 * Late, so an `orderby` set by another callback at the default priority counts
 * as explicit and is kept.
 */
const QUERY_ORDER_PRIORITY = 1000;

/**
 * Returns the post types a query will fetch, as WordPress resolves them.
 *
 * Mirrors how WP_Query fills in a missing `post_type` on a query that is not
 * singular: the post types of the queried custom taxonomies on a taxonomy
 * query (attachments included when they share a taxonomy), Posts otherwise.
 * `any` resolves to nothing. Single-post and page queries are not covered:
 * query_uses_manual_order() leaves them out before asking.
 *
 * @param \WP_Query $query Query, parsed.
 * @return string[] Post type slugs; empty when they can't be told.
 */
function get_query_post_types( \WP_Query $query ): array {
	$post_type = $query->get( 'post_type' );

	if ( 'any' === $post_type ) {
		return array();
	}

	if ( ! empty( $post_type ) ) {
		return array_values( array_filter( (array) $post_type, 'is_string' ) );
	}

	if ( ! $query->is_tax() ) {
		return array( 'post' );
	}

	$taxonomies = array_keys( $query->tax_query->queried_terms ?? array() );
	$post_types = array();
	foreach ( get_post_types( array( 'exclude_from_search' => false ) ) as $slug ) {
		$object_taxonomies = 'attachment' === $slug ? get_taxonomies_for_attachments() : get_object_taxonomies( $slug );
		if ( array_intersect( $taxonomies, $object_taxonomies ) ) {
			$post_types[] = $slug;
		}
	}

	return $post_types;
}

/**
 * Tells whether a query follows the ordine manuale.
 *
 * It does when it asks for no `orderby` and every post type it fetches is
 * ordinabile. Searches (ordered by relevance), feeds (read by date) and
 * single-post queries keep their native order.
 *
 * Only `orderby` makes a sort explicit: a query that sets just `order` (e.g.
 * `?order=asc` on an archive) still follows the ordine manuale, and its
 * `order` is ignored. `get_posts()`, the REST API and the Query Loop block
 * send `orderby=date` by default, so they keep the date order.
 *
 * @param \WP_Query $query Query, parsed.
 * @return bool True if the ordine manuale applies.
 */
function query_uses_manual_order( \WP_Query $query ): bool {
	if ( ! empty( $query->get( 'orderby' ) ) ) {
		return false;
	}

	if ( $query->is_search() || $query->is_feed() || $query->is_singular() ) {
		return false;
	}

	$post_types = get_query_post_types( $query );
	if ( ! $post_types ) {
		return false;
	}

	return ! array_diff( $post_types, get_sortable_post_types() );
}

/**
 * Sorts a query by the ordine manuale when it applies, keeping sticky posts in place.
 *
 * @param \WP_Query $query Query about to run.
 * @return void
 */
function apply_manual_order( \WP_Query $query ): void {
	if ( ! query_uses_manual_order( $query ) ) {
		return;
	}

	$query->set( 'orderby', MANUAL_ORDER_ORDERBY );
	$query->set( 'ignore_sticky_posts', true );
}
add_action( 'pre_get_posts', __NAMESPACE__ . '\apply_manual_order', QUERY_ORDER_PRIORITY );
