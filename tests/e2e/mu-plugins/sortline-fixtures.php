<?php
/**
 * Plugin Name: Sortline test fixtures
 * Description: Registers the post types the browser tests need and the REST route they prepare their data with. Loaded only in wp-env, never shipped.
 *
 * @package Sortline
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
function sortline_fixtures_register_post_types(): void {
	// While the WordPress.org screenshots are taken, the site shows only the post types a real one would.
	if ( get_option( 'sortline_fixtures_screenshots' ) ) {
		sortline_fixtures_register_screenshot_post_types();
		return;
	}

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
			get_option( 'sortline_fixtures_issues_in_block_editor' )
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
add_action( 'init', 'sortline_fixtures_register_post_types' );

/**
 * Registers the post types of the WordPress.org screenshots (tests/e2e/screenshots.spec.js),
 * in place of the test ones, whose slugs and labels mean nothing to a visitor.
 *
 * @return void
 */
function sortline_fixtures_register_screenshot_post_types(): void {
	register_post_type(
		'project',
		array(
			'labels'       => array(
				'name'          => 'Projects',
				'singular_name' => 'Project',
				'add_new'       => 'Add Project',
				'add_new_item'  => 'Add Project',
			),
			'public'       => true,
			'show_in_rest' => true,
			'menu_icon'    => 'dashicons-portfolio',
			'supports'     => array( 'title', 'editor' ),
		)
	);
	register_post_type(
		'team_member',
		array(
			'labels'       => array(
				'name'          => 'Team members',
				'singular_name' => 'Team member',
				'add_new'       => 'Add Team member',
				'add_new_item'  => 'Add Team member',
			),
			'public'       => true,
			'show_in_rest' => true,
			'menu_icon'    => 'dashicons-groups',
			'supports'     => array( 'title', 'editor' ),
		)
	);
}

/**
 * Adds the top-level menu of a stand-in plugin, which hosts the Issues post type.
 *
 * @return void
 */
function sortline_fixtures_add_plugin_menu(): void {
	if ( get_option( 'sortline_fixtures_screenshots' ) ) {
		return;
	}

	add_menu_page( 'Fixture plugin', 'Fixture plugin', 'edit_posts', 'sco-fixture-plugin', '__return_null' );
	add_submenu_page( 'sco-fixture-plugin', 'Fixture settings', 'Fixture settings', 'edit_posts', 'sco-fixture-settings', '__return_null' );
}
add_action( 'admin_menu', 'sortline_fixtures_add_plugin_menu' );

/**
 * Installs an uploaded plugin zip under another folder name when a browser test asks for it.
 *
 * In wp-env the working copy is mapped onto wp-content/plugins/sortline, so the
 * distributable zip can't be installed under its own folder name without overwriting it. While
 * the `sortline_fixtures_zip_install_dir` option holds a folder name, the folder
 * unpacked from an uploaded zip is renamed to it before WordPress moves it into place.
 *
 * @param string|\WP_Error $source        Path of the unpacked folder.
 * @param string           $remote_source Path of the folder the package was unpacked into.
 * @return string|\WP_Error Path of the folder to install.
 */
function sortline_fixtures_rename_uploaded_plugin( $source, string $remote_source ) {
	global $wp_filesystem;

	$folder = sanitize_file_name( (string) get_option( 'sortline_fixtures_zip_install_dir', '' ) );
	if ( '' === $folder || is_wp_error( $source ) ) {
		return $source;
	}

	$renamed = trailingslashit( $remote_source ) . $folder;
	if ( ! $wp_filesystem->move( untrailingslashit( $source ), $renamed ) ) {
		return new WP_Error( 'sortline_fixtures_rename_failed', 'Could not rename the uploaded plugin folder.' );
	}

	return trailingslashit( $renamed );
}
add_filter( 'upgrader_source_selection', 'sortline_fixtures_rename_uploaded_plugin', 10, 2 );

/**
 * Makes the "Save order" write fail while a browser test asks for it.
 *
 * While the `sortline_fixtures_break_save` option is set, the UPDATE that
 * writes the ordine manuale is turned into one the database rejects.
 *
 * @param string $query SQL query.
 * @return string Query to run.
 */
function sortline_fixtures_break_save( string $query ): string {
	if ( str_contains( $query, 'SET menu_order = CASE ID' ) && get_option( 'sortline_fixtures_break_save' ) ) {
		return str_replace( 'CASE ID', 'CASE sortline_no_such_column', $query );
	}

	return $query;
}
add_filter( 'query', 'sortline_fixtures_break_save' );

/**
 * Registers the REST route the browser tests use to prepare and restore their data.
 *
 * One request runs a list of operations in order, so a `beforeEach` costs one
 * HTTP request instead of a WP-CLI process (and a container) per operation.
 * The route exists only where this mu-plugin is loaded, wp-env, and only on a
 * `local` environment (wp-env's default), so a copy of this file elsewhere stays
 * inert. It answers only an administrator authenticated with the REST nonce.
 *
 * @return void
 */
function sortline_fixtures_register_route(): void {
	if ( 'local' !== wp_get_environment_type() ) {
		return;
	}

	register_rest_route(
		'sortline-fixtures/v1',
		'/run',
		array(
			'methods'             => 'POST',
			'callback'            => 'sortline_fixtures_run',
			'permission_callback' => static fn(): bool => current_user_can( 'manage_options' ),
			'args'                => array(
				'operations' => array(
					'type'     => 'array',
					'required' => true,
				),
			),
		)
	);
}
add_action( 'rest_api_init', 'sortline_fixtures_register_route' );

/**
 * Runs the operations of a request, in order, and returns their results.
 *
 * Each operation is an object with an `op` name from sortline_fixtures_operations()
 * and its arguments; the first one that fails stops the run.
 *
 * @param \WP_REST_Request $request Request.
 * @return \WP_REST_Response|\WP_Error Results, one per operation, or the first error.
 */
function sortline_fixtures_run( WP_REST_Request $request ) {
	require_once ABSPATH . 'wp-admin/includes/plugin.php';
	require_once ABSPATH . 'wp-admin/includes/user.php';

	// A thousand posts take longer than the web server's default limit.
	set_time_limit( 300 ); // phpcs:ignore Squiz.PHP.DiscouragedFunctions.Discouraged -- Test-only bulk fixtures.

	$operations = sortline_fixtures_operations();
	$results    = array();
	foreach ( (array) $request->get_param( 'operations' ) as $index => $operation ) {
		$name = is_array( $operation ) ? (string) ( $operation['op'] ?? '' ) : '';
		if ( ! isset( $operations[ $name ] ) ) {
			return new WP_Error( 'sortline_fixtures_unknown_op', "Operation {$index}: unknown op \"{$name}\".", array( 'status' => 400 ) );
		}
		try {
			$results[] = $operations[ $name ]( $operation );
		} catch ( Throwable $error ) {
			return new WP_Error( 'sortline_fixtures_failed', "Operation {$index} ({$name}): " . $error->getMessage(), array( 'status' => 500 ) );
		}
	}

	return rest_ensure_response( array( 'results' => $results ) );
}

/**
 * Throws when a WordPress function answered with an error.
 *
 * @param mixed $result Return value to check.
 * @return mixed The same value.
 * @throws RuntimeException When it is a WP_Error or false.
 */
function sortline_fixtures_check( $result ) {
	if ( is_wp_error( $result ) ) {
		throw new RuntimeException( esc_html( $result->get_error_message() ) );
	}
	if ( false === $result || 0 === $result ) {
		throw new RuntimeException( 'The call failed.' );
	}

	return $result;
}

/**
 * Writes menu_order straight to the database, as the Pagina Ordina saves it.
 *
 * @param array<int|string, int|string> $orders menu_order keyed by post ID.
 * @return void
 */
function sortline_fixtures_write_menu_orders( array $orders ): void {
	global $wpdb;

	foreach ( $orders as $id => $order ) {
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Test fixture; the cache is cleaned right after.
		$wpdb->update( $wpdb->posts, array( 'menu_order' => (int) $order ), array( 'ID' => (int) $id ) );
		clean_post_cache( (int) $id );
	}
}

/**
 * Finds a user by login.
 *
 * @param string $login User login.
 * @return \WP_User User.
 * @throws RuntimeException When there is no such user.
 */
function sortline_fixtures_user( string $login ): WP_User {
	$user = get_user_by( 'login', $login );
	if ( ! $user ) {
		throw new RuntimeException( esc_html( "No user \"{$login}\"." ) );
	}

	return $user;
}

/**
 * Deletes a test user and, for good, the posts it owns in every post type; a user
 * already gone is skipped.
 *
 * A user who opens the dashboard owns the auto-draft of its Quick Draft box, which
 * wp_delete_user() alone would leave in the trash. Only test users, whose login
 * starts with `sco_`, can be deleted, so a slip can't remove the admin and its posts.
 *
 * @param string $login User login.
 * @return void
 * @throws RuntimeException When the login is not a test user's.
 */
function sortline_fixtures_delete_user( string $login ): void {
	if ( ! str_starts_with( $login, 'sco_' ) ) {
		throw new RuntimeException( esc_html( "Refusing to delete \"{$login}\": test user logins start with sco_." ) );
	}

	$user = get_user_by( 'login', $login );
	if ( ! $user ) {
		return;
	}

	$posts = get_posts(
		array(
			'author'           => $user->ID,
			'post_type'        => array_values( get_post_types() ),
			'post_status'      => array_values( get_post_stati() ),
			'posts_per_page'   => -1,
			'fields'           => 'ids',
			'suppress_filters' => true,
		)
	);
	foreach ( $posts as $id ) {
		wp_delete_post( $id, true );
	}
	wp_delete_user( $user->ID );
}

/**
 * Lists the operations a request may run, keyed by name.
 *
 * @return array<string, callable(array<string, mixed>): mixed>
 */
function sortline_fixtures_operations(): array {
	global $wpdb;

	return array(
		// Creates a post. A post of a post type ordinabile goes to the top of the ordine
		// manuale when created, so `menu_order` is written after the insert.
		'create_post'          => static function ( array $op ): int {
			$fields = array_merge( (array) ( $op['fields'] ?? array() ), array( 'post_type' => (string) $op['post_type'] ) );
			$id     = (int) sortline_fixtures_check( wp_insert_post( wp_slash( $fields ), true ) );
			if ( isset( $op['menu_order'] ) ) {
				sortline_fixtures_write_menu_orders( array( $id => (int) $op['menu_order'] ) );
			}
			return $id;
		},
		'update_post'          => static function ( array $op ): int {
			$fields = array_merge( (array) $op['fields'], array( 'ID' => (int) $op['id'] ) );
			return (int) sortline_fixtures_check( wp_update_post( wp_slash( $fields ), true ) );
		},
		'trash_post'           => static fn( array $op ): bool => (bool) sortline_fixtures_check( wp_trash_post( (int) $op['id'] ) ),
		'untrash_post'         => static fn( array $op ): bool => (bool) sortline_fixtures_check( wp_untrash_post( (int) $op['id'] ) ),
		'publish_post'         => static function ( array $op ): bool {
			wp_publish_post( (int) $op['id'] );
			return true;
		},
		// Deletes posts for good; posts already gone are skipped.
		'delete_posts'         => static function ( array $op ): bool {
			foreach ( (array) $op['ids'] as $id ) {
				wp_delete_post( (int) $id, true );
			}
			return true;
		},
		'get_post_field'       => static function ( array $op ) {
			clean_post_cache( (int) $op['id'] );
			return get_post_field( sanitize_key( $op['field'] ), (int) $op['id'], 'raw' );
		},
		// IDs from get_posts(); `post_status_except` stands for every status but the ones listed.
		'query_post_ids'       => static function ( array $op ): array {
			$args = (array) $op['args'];
			if ( isset( $args['post_status_except'] ) ) {
				$args['post_status'] = array_values( array_diff( get_post_stati(), (array) $args['post_status_except'] ) );
				unset( $args['post_status_except'] );
			}
			return array_map( 'intval', get_posts( array_merge( $args, array( 'fields' => 'ids' ) ) ) );
		},
		'set_menu_orders'      => static function ( array $op ): bool {
			sortline_fixtures_write_menu_orders( (array) $op['orders'] );
			return true;
		},
		// The stored menu_order of every post of a post type, in any status, keyed by ID.
		'read_menu_orders'     => static function ( array $op ) use ( $wpdb ): object {
			$orders = array();
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Must see the stored values.
			foreach ( $wpdb->get_results( $wpdb->prepare( "SELECT ID, menu_order FROM {$wpdb->posts} WHERE post_type = %s", (string) $op['post_type'] ) ) as $row ) {
				$orders[ $row->ID ] = (int) $row->menu_order;
			}
			return (object) $orders;
		},
		// The value stored in the database, or null when the option does not exist: get_option()
		// would answer the registered default for a missing option.
		'read_option'          => static function ( array $op ) use ( $wpdb ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Must see the stored value.
			$value = $wpdb->get_var( $wpdb->prepare( "SELECT option_value FROM {$wpdb->options} WHERE option_name = %s", (string) $op['name'] ) );
			return null === $value ? null : maybe_unserialize( $value );
		},
		// Puts an option back to a value read with read_option; null deletes it.
		'restore_option'       => static function ( array $op ): bool {
			$name = (string) $op['name'];
			if ( ! isset( $op['value'] ) ) {
				delete_option( $name );
			} else {
				update_option( $name, $op['value'] );
			}
			return true;
		},
		// Names of the options starting with a prefix, sorted.
		'list_options'         => static function ( array $op ) use ( $wpdb ): array {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Must see the stored options.
			$names = $wpdb->get_col( $wpdb->prepare( "SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE %s ORDER BY option_name", $wpdb->esc_like( (string) $op['prefix'] ) . '%' ) );
			return array_values( $names );
		},
		// Creates a user, after deleting any left by an interrupted run.
		'create_user'          => static function ( array $op ): int {
			sortline_fixtures_delete_user( (string) $op['login'] );
			return (int) sortline_fixtures_check(
				wp_insert_user(
					array(
						'user_login' => (string) $op['login'],
						'user_email' => $op['login'] . '@example.org',
						'user_pass'  => (string) $op['password'],
						'role'       => (string) $op['role'],
					)
				)
			);
		},
		'delete_user'          => static function ( array $op ): bool {
			sortline_fixtures_delete_user( (string) $op['login'] );
			return true;
		},
		// A user meta value, or null when the user has none.
		'read_user_meta'       => static function ( array $op ) {
			$user = sortline_fixtures_user( (string) $op['login'] );
			return metadata_exists( 'user', $user->ID, (string) $op['key'] ) ? get_user_meta( $user->ID, (string) $op['key'], true ) : null;
		},
		// Puts a user meta back to a value read with read_user_meta; null deletes it.
		'restore_user_meta'    => static function ( array $op ): bool {
			$user = sortline_fixtures_user( (string) $op['login'] );
			if ( ! isset( $op['value'] ) ) {
				delete_user_meta( $user->ID, (string) $op['key'] );
			} else {
				update_user_meta( $user->ID, (string) $op['key'], $op['value'] );
			}
			return true;
		},
		// Activates a plugin, by its file relative to the plugins folder. Run it in a request of its
		// own when another copy of the same plugin was active: that copy is loaded in the request
		// that deactivates it.
		'activate_plugin'      => static function ( array $op ): bool {
			// Null on success, a WP_Error otherwise.
			sortline_fixtures_check( activate_plugin( (string) $op['plugin'] ) ?? true );
			return true;
		},
		'deactivate_plugin'    => static function ( array $op ): bool {
			deactivate_plugins( (string) $op['plugin'] );
			return true;
		},
		// Removes a plugin folder without running its uninstall.php, as `rm -rf` would. Never the
		// working copy, which wp-env maps onto wp-content/plugins/sortline from the repository.
		'remove_plugin_folder' => static function ( array $op ): bool {
			global $wp_filesystem;

			$folder = sanitize_file_name( (string) $op['folder'] );
			if ( '' === $folder || 'sortline' === $folder || $folder !== $op['folder'] ) {
				throw new RuntimeException( esc_html( "Refusing to remove the plugin folder \"{$op['folder']}\"." ) );
			}
			$path = trailingslashit( WP_PLUGIN_DIR ) . $folder;
			if ( file_exists( $path ) ) {
				require_once ABSPATH . 'wp-admin/includes/file.php';
				sortline_fixtures_check( WP_Filesystem() );
				sortline_fixtures_check( $wp_filesystem->delete( $path, true ) );
			}
			return true;
		},
		// Names of the installed plugins as WP-CLI gives them (folder, or file without .php), read
		// from the disk afresh.
		'list_plugins'         => static function (): array {
			wp_clean_plugins_cache( false );
			$names = array_map(
				static fn( string $file ): string => str_contains( $file, '/' ) ? dirname( $file ) : basename( $file, '.php' ),
				array_keys( get_plugins() )
			);
			return array_values( array_unique( $names ) );
		},
	);
}
