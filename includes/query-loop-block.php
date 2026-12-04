<?php
/**
 * The «Manual order» toggle of the Query Loop block.
 *
 * The toggle sets the block's `orderBy` to `manual` (see MANUAL_ORDERBY), which
 * the front end passes to WP_Query and the editor preview to the REST API.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Handle of the Query Loop block editor script.
 */
const QUERY_LOOP_SCRIPT_HANDLE = 'simple-content-order-query-loop';

/**
 * Loads the Query Loop toggle in the block editor, with the post types ordinabili it is shown for.
 *
 * Skipped when no post type is ordinabile: the toggle could not show.
 *
 * @return void
 */
function enqueue_query_loop_script(): void {
	$post_types = get_sortable_post_types();
	if ( ! $post_types ) {
		return;
	}

	wp_enqueue_script(
		QUERY_LOOP_SCRIPT_HANDLE,
		plugins_url( 'assets/js/query-loop.js', PLUGIN_FILE ),
		array( 'wp-block-editor', 'wp-components', 'wp-compose', 'wp-element', 'wp-hooks', 'wp-i18n' ),
		VERSION,
		array( 'in_footer' => true )
	);
	wp_add_inline_script(
		QUERY_LOOP_SCRIPT_HANDLE,
		'window.simpleContentOrderQueryLoop = ' . wp_json_encode(
			array(
				'orderby'   => MANUAL_ORDERBY,
				'postTypes' => $post_types,
			)
		) . ';',
		'before'
	);
	wp_set_script_translations( QUERY_LOOP_SCRIPT_HANDLE, 'simple-content-order', plugin_dir_path( PLUGIN_FILE ) . 'languages' );
}
add_action( 'enqueue_block_editor_assets', __NAMESPACE__ . '\enqueue_query_loop_script' );
