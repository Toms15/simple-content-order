// @ts-check
const { wpCli } = require( './wp-cli' );

/**
 * Creates a post with WP-CLI.
 *
 * @param {string}                        postType Post type slug.
 * @param {Record<string, string|number>} fields   Post fields, e.g. post_title.
 * @return {number} Post ID.
 */
function createPost( postType, fields ) {
	const args = Object.entries( fields ).map( ( [ key, value ] ) => `--${ key }=${ value }` );
	return Number( wpCli( [ 'post', 'create', `--post_type=${ postType }`, ...args, '--porcelain' ] ) );
}

/**
 * Deletes posts for good.
 *
 * @param {number[]} ids
 */
function deletePosts( ids ) {
	if ( ids.length ) {
		wpCli( [ 'eval', `foreach ( array( ${ ids.map( Number ).join( ',' ) } ) as $id ) { wp_delete_post( $id, true ); }` ] );
	}
}

/**
 * Reads the stored menu_order of every post of a post type.
 *
 * @param {string} postType Post type slug.
 * @return {Record<string, number>} menu_order keyed by post ID.
 */
function readMenuOrders( postType ) {
	return JSON.parse(
		wpCli( [
			'eval',
			`global $wpdb; $orders = array(); foreach ( $wpdb->get_results( $wpdb->prepare( "SELECT ID, menu_order FROM {$wpdb->posts} WHERE post_type = %s", ${ JSON.stringify( postType ) } ) ) as $row ) { $orders[ $row->ID ] = (int) $row->menu_order; } echo wp_json_encode( (object) $orders );`,
		] )
	);
}

/**
 * Puts back the menu_order read with readMenuOrders(), for the posts that still exist.
 *
 * @param {Record<string, number>} orders menu_order keyed by post ID.
 */
function restoreMenuOrders( orders ) {
	const pairs = Object.entries( orders ).map( ( [ id, order ] ) => `${ Number( id ) } => ${ Number( order ) }` );
	if ( pairs.length ) {
		wpCli( [
			'eval',
			`global $wpdb; foreach ( array( ${ pairs.join( ', ' ) } ) as $id => $order ) { $wpdb->update( $wpdb->posts, array( 'menu_order' => $order ), array( 'ID' => $id ) ); clean_post_cache( $id ); }`,
		] );
	}
}

module.exports = { createPost, deletePosts, readMenuOrders, restoreMenuOrders };
