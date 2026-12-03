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

/**
 * Installs an uploaded plugin zip under another folder name when a browser test asks for it.
 *
 * In wp-env the working copy is mapped onto wp-content/plugins/simple-content-order, so the
 * distributable zip can't be installed under its own folder name without overwriting it. While
 * the `simple_content_order_fixtures_zip_install_dir` option holds a folder name, the folder
 * unpacked from an uploaded zip is renamed to it before WordPress moves it into place.
 *
 * @param string|\WP_Error $source        Path of the unpacked folder.
 * @param string           $remote_source Path of the folder the package was unpacked into.
 * @return string|\WP_Error Path of the folder to install.
 */
function simple_content_order_fixtures_rename_uploaded_plugin( $source, string $remote_source ) {
	global $wp_filesystem;

	$folder = sanitize_file_name( (string) get_option( 'simple_content_order_fixtures_zip_install_dir', '' ) );
	if ( '' === $folder || is_wp_error( $source ) ) {
		return $source;
	}

	$renamed = trailingslashit( $remote_source ) . $folder;
	if ( ! $wp_filesystem->move( untrailingslashit( $source ), $renamed ) ) {
		return new WP_Error( 'simple_content_order_fixtures_rename_failed', 'Could not rename the uploaded plugin folder.' );
	}

	return trailingslashit( $renamed );
}
add_filter( 'upgrader_source_selection', 'simple_content_order_fixtures_rename_uploaded_plugin', 10, 2 );
