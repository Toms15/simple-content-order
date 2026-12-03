<?php
/**
 * Plugin Name: Simple Content Order test fixtures
 * Description: Registers the post types the browser tests need. Loaded only in wp-env, never shipped.
 *
 * @package SimpleContentOrder
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

// PHPUnit (its bootstrap defines this constant) shares this install and registers its own post types.
if ( defined( 'WP_TESTS_CONFIG_FILE_PATH' ) ) {
	return;
}

/**
 * Registers one post type for each eligibility case of the Impostazioni di ordinamento.
 *
 * @return void
 */
function simple_content_order_fixtures_register_post_types(): void {
	register_post_type(
		'sco_book',
		array(
			'label'   => 'Books',
			'show_ui' => true,
		)
	);
	register_post_type(
		'sco_chapter',
		array(
			'label'        => 'Chapters',
			'show_ui'      => true,
			'hierarchical' => true,
		)
	);
	register_post_type(
		'sco_hidden',
		array(
			'label'   => 'Hidden items',
			'show_ui' => false,
		)
	);
}
add_action( 'init', 'simple_content_order_fixtures_register_post_types' );
