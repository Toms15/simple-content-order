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
 * Registers one post type for each eligibility case of the Impostazioni di ordinamento
 * and for each place a post type menu can be.
 *
 * @return void
 */
function simple_content_order_fixtures_register_post_types(): void {
	register_post_type(
		'sco_book',
		array(
			'label'    => 'Books',
			'show_ui'  => true,
			// The Attributes box prints a menu_order field in the classic editor.
			'supports' => array( 'title', 'editor', 'page-attributes' ),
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
	// Shown inside the menu of another plugin (see below), as many plugins do with their post types.
	register_post_type(
		'sco_issue',
		array_merge(
			array(
				'label'        => 'Issues',
				'show_ui'      => true,
				'show_in_menu' => 'sco-fixture-plugin',
			),
			// While a browser test asks for it, Issues open in the block editor with an Order field.
			get_option( 'simple_content_order_fixtures_issues_in_block_editor' )
				? array(
					'show_in_rest' => true,
					'supports'     => array( 'title', 'editor', 'page-attributes' ),
				)
				: array()
		)
	);
	// Has an admin UI but no menu entry.
	register_post_type(
		'sco_note',
		array(
			'label'        => 'Notes',
			'show_ui'      => true,
			'show_in_menu' => false,
		)
	);
}
add_action( 'init', 'simple_content_order_fixtures_register_post_types' );

/**
 * Adds the top-level menu of a stand-in plugin, which hosts the Issues post type.
 *
 * @return void
 */
function simple_content_order_fixtures_add_plugin_menu(): void {
	add_menu_page( 'Fixture plugin', 'Fixture plugin', 'edit_posts', 'sco-fixture-plugin', '__return_null' );
	add_submenu_page( 'sco-fixture-plugin', 'Fixture settings', 'Fixture settings', 'edit_posts', 'sco-fixture-settings', '__return_null' );
}
add_action( 'admin_menu', 'simple_content_order_fixtures_add_plugin_menu' );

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

/**
 * Makes the "Save order" write fail while a browser test asks for it.
 *
 * While the `simple_content_order_fixtures_break_save` option is set, the UPDATE that
 * writes the ordine manuale is turned into one the database rejects.
 *
 * @param string $query SQL query.
 * @return string Query to run.
 */
function simple_content_order_fixtures_break_save( string $query ): string {
	if ( str_contains( $query, 'SET menu_order = CASE ID' ) && get_option( 'simple_content_order_fixtures_break_save' ) ) {
		return str_replace( 'CASE ID', 'CASE simple_content_order_no_such_column', $query );
	}

	return $query;
}
add_filter( 'query', 'simple_content_order_fixtures_break_save' );
