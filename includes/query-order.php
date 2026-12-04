<?php
/**
 * Applies the ordine manuale to the queries of the post types ordinabili.
 *
 * The ordine manuale is a default, not a rule (ADR-0001): it applies only to
 * queries that ask for no `orderby`, or that ask for it by name with
 * `orderby=manual`. On those queries sticky posts stay where the ordine
 * manuale puts them (ADR-0002).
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
 * The `orderby` value that asks for the ordine manuale explicitly.
 *
 * Accepted by WP_Query, get_posts() and the REST API of the post types
 * ordinabili; the Query Loop block toggle sets it.
 */
const MANUAL_ORDERBY = 'manual';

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
 * It does when every post type it fetches is ordinabile and it either asks for
 * `orderby=manual` or asks for no `orderby` at all. Without an `orderby`,
 * searches (ordered by relevance) and feeds (read by date) keep their native
 * order; asked for by name, the ordine manuale applies to them too.
 * Single-post queries never change.
 *
 * Only `orderby` makes a sort explicit: a query that sets just `order` (e.g.
 * `?order=asc` on an archive) still follows the ordine manuale, and its
 * `order` is ignored, as it is with `orderby=manual`. `get_posts()`, the REST
 * API and the Query Loop block send `orderby=date` by default, so they keep
 * the date order unless they ask for `manual`.
 *
 * @param \WP_Query $query Query, parsed.
 * @return bool True if the ordine manuale applies.
 */
function query_uses_manual_order( \WP_Query $query ): bool {
	$orderby  = $query->get( 'orderby' );
	$asked    = MANUAL_ORDERBY === $orderby;
	$implicit = empty( $orderby );

	if ( ! $asked && ! $implicit ) {
		return false;
	}

	if ( $query->is_singular() ) {
		return false;
	}

	if ( $implicit && ( $query->is_search() || $query->is_feed() ) ) {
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

/**
 * Adds `manual` to the `orderby` values the REST API accepts for a post type ordinabile.
 *
 * Registered for each post type ordinabile by register_rest_orderby(); the
 * other post types keep the native list, so `orderby=manual` gets the native
 * error for an invalid value.
 *
 * @param array<string, mixed> $params Collection parameters of the posts endpoint.
 * @return array<string, mixed> The parameters, `manual` added to the `orderby` values.
 */
function add_rest_orderby( array $params ): array {
	if ( isset( $params['orderby']['enum'] ) && is_array( $params['orderby']['enum'] ) && ! in_array( MANUAL_ORDERBY, $params['orderby']['enum'], true ) ) {
		$params['orderby']['enum'][] = MANUAL_ORDERBY;
	}

	return $params;
}

/**
 * Makes the REST API of each post type ordinabile accept `orderby=manual`.
 *
 * Runs on `rest_api_init` before WordPress registers its routes, when the
 * post types are registered and the routes read their parameters.
 *
 * @return void
 */
function register_rest_orderby(): void {
	foreach ( get_sortable_post_types() as $post_type ) {
		add_filter( "rest_{$post_type}_collection_params", __NAMESPACE__ . '\add_rest_orderby' );
	}
}
add_action( 'rest_api_init', __NAMESPACE__ . '\register_rest_orderby', 1 );
