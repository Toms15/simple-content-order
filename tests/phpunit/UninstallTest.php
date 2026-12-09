<?php
/**
 * Tests for the uninstall routine: deleting the plugin removes all and only its
 * options, on every site of a network, and leaves menu_order alone.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder\Tests;

use WP_UnitTestCase;

/**
 * Each test runs the plugin's uninstall.php the way core's uninstall_plugin()
 * does; core runs it once per request, so it is included directly.
 */
class UninstallTest extends WP_UnitTestCase {

	/**
	 * Plugin basename as WordPress sees it.
	 */
	private const BASENAME = 'simple-content-order/simple-content-order.php';

	/**
	 * Option of another plugin whose name starts like the plugin's options.
	 */
	private const FOREIGN_OPTION = 'simple_content_order_other_plugin';

	/**
	 * Enables a post type through its option, as the Impostazioni di ordinamento save it.
	 *
	 * @param string[] $post_types Post type slugs.
	 * @return void
	 */
	private function enable_post_types( array $post_types ): void {
		update_option( \SimpleContentOrder\SETTINGS_OPTION, $post_types );
	}

	/**
	 * Runs uninstall.php as core does when the plugin is deleted.
	 *
	 * @return void
	 */
	private function run_uninstall(): void {
		$this->assertTrue( is_uninstallable_plugin( self::BASENAME ) );
		if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
			define( 'WP_UNINSTALL_PLUGIN', self::BASENAME ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedConstantFound -- Core's constant, defined as uninstall_plugin() does.
		}
		include WP_PLUGIN_DIR . '/simple-content-order/uninstall.php';
	}

	/**
	 * Names of the options in the current site's table starting with the plugin prefix.
	 *
	 * @return string[]
	 */
	private function prefixed_options(): array {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Reads the table itself, past the options cache.
		$names = $wpdb->get_col( $wpdb->prepare( "SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE %s ORDER BY option_name", $wpdb->esc_like( 'simple_content_order_' ) . '%' ) );
		return array_values( array_diff( $names, array( self::FOREIGN_OPTION ) ) );
	}

	/**
	 * Reads the stored menu_order of posts, past the post cache.
	 *
	 * @param int[] $ids Post IDs.
	 * @return array<int, int> menu_order keyed by post ID.
	 */
	private function menu_orders( array $ids ): array {
		$orders = array();
		foreach ( $ids as $id ) {
			clean_post_cache( $id );
			$orders[ $id ] = (int) get_post( $id )->menu_order;
		}
		return $orders;
	}

	/**
	 * Functions that store an option, with the position of the option name among their arguments.
	 */
	private const OPTION_WRITERS = array(
		'add_option'       => 0,
		'update_option'    => 0,
		'register_setting' => 1,
	);

	/**
	 * Functions that store data uninstall does not remove: the plugin must not call them
	 * until uninstall learns to remove what they store.
	 */
	private const UNHANDLED_WRITERS = array(
		'add_site_option',
		'update_site_option',
		'add_network_option',
		'update_network_option',
		'set_transient',
		'set_site_transient',
	);

	/**
	 * Lists the PHP files that ship with the plugin.
	 *
	 * @return string[] Absolute paths.
	 */
	private function shipped_php_files(): array {
		$root  = dirname( \SimpleContentOrder\PLUGIN_FILE );
		$files = array_merge( array( $root . '/simple-content-order.php', $root . '/uninstall.php' ), glob( $root . '/includes/*.php' ) );
		sort( $files );
		return $files;
	}

	/**
	 * Resolves an argument made of one literal string or one constant of the plugin.
	 *
	 * @param array  $tokens   Significant tokens of the argument.
	 * @param string $location File and line, for the failure message.
	 * @return string Option name.
	 */
	private function resolve_option_name( array $tokens, string $location ): string {
		$this->assertCount( 1, $tokens, "{$location}: the option name must be a literal or a constant, so uninstall can be checked" );
		$token = $tokens[0];
		if ( is_array( $token ) && T_CONSTANT_ENCAPSED_STRING === $token[0] ) {
			return stripslashes( substr( $token[1], 1, -1 ) );
		}
		$this->assertTrue( is_array( $token ) && in_array( $token[0], array( T_STRING, T_NAME_QUALIFIED, T_NAME_FULLY_QUALIFIED ), true ), "{$location}: unexpected option name" );
		$name = ltrim( $token[1], '\\' );
		foreach ( array( 'SimpleContentOrder\\' . $name, $name ) as $constant ) {
			if ( defined( $constant ) ) {
				return (string) constant( $constant );
			}
		}
		$this->fail( "{$location}: constant {$name} is not defined" );
	}

	/**
	 * Finds every option name the shipped code stores, by reading the code itself.
	 *
	 * @return string[] Option names, unique, sorted.
	 */
	private function options_written_by_the_code(): array {
		$skip    = array( T_WHITESPACE, T_COMMENT, T_DOC_COMMENT );
		$written = array();
		foreach ( $this->shipped_php_files() as $file ) {
			// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Reads a local source file.
			$tokens = array_values( array_filter( token_get_all( file_get_contents( $file ) ), static fn( $token ) => ! is_array( $token ) || ! in_array( $token[0], $skip, true ) ) );
			foreach ( $tokens as $i => $token ) {
				if ( ! is_array( $token ) || ! in_array( $token[0], array( T_STRING, T_NAME_FULLY_QUALIFIED ), true ) || '(' !== ( $tokens[ $i + 1 ] ?? null ) ) {
					continue;
				}
				$previous = $tokens[ $i - 1 ] ?? null;
				if ( is_array( $previous ) && in_array( $previous[0], array( T_OBJECT_OPERATOR, T_NULLSAFE_OBJECT_OPERATOR, T_DOUBLE_COLON, T_FUNCTION ), true ) ) {
					continue;
				}
				$function = strtolower( ltrim( $token[1], '\\' ) );
				$location = basename( $file ) . ':' . $token[2];
				$this->assertNotContains( $function, self::UNHANDLED_WRITERS, "{$location}: uninstall does not remove what {$function}() stores" );
				if ( ! isset( self::OPTION_WRITERS[ $function ] ) ) {
					continue;
				}

				// Split the call's arguments at the commas of its own parentheses.
				$arguments = array( array() );
				$depth     = 0;
				for ( $j = $i + 1; isset( $tokens[ $j ] ); $j++ ) {
					$part = $tokens[ $j ];
					if ( in_array( $part, array( '(', '[', '{' ), true ) ) {
						++$depth;
						if ( 1 === $depth ) {
							continue;
						}
					} elseif ( in_array( $part, array( ')', ']', '}' ), true ) ) {
						--$depth;
						if ( 0 === $depth ) {
							break;
						}
					} elseif ( ',' === $part && 1 === $depth ) {
						$arguments[] = array();
						continue;
					}
					$arguments[ count( $arguments ) - 1 ][] = $part;
				}
				$written[] = $this->resolve_option_name( $arguments[ self::OPTION_WRITERS[ $function ] ] ?? array(), $location );
			}
		}
		$written = array_values( array_unique( $written ) );
		sort( $written );
		return $written;
	}

	/**
	 * PLUGIN_OPTIONS, what uninstall removes, holds exactly the options the shipped code
	 * stores: an option added without joining the list fails here.
	 */
	public function test_plugin_options_lists_every_option_the_plugin_writes(): void {
		$expected = \SimpleContentOrder\PLUGIN_OPTIONS;
		sort( $expected );

		$this->assertSame( $expected, $this->options_written_by_the_code() );
	}

	/**
	 * After the plugin has been used, uninstall leaves none of its options behind,
	 * and keeps the other options, even one whose name starts the same way.
	 */
	public function test_uninstall_removes_all_and_only_the_plugin_options(): void {
		self::factory()->post->create();
		$this->enable_post_types( array( 'post', 'page' ) );
		// Taking Posts out starts a pausa dell'ordinamento, which writes its own option.
		$this->enable_post_types( array() );
		update_option( self::FOREIGN_OPTION, 'kept' );
		$this->assertSame(
			array( 'simple_content_order_initialized_post_types', 'simple_content_order_paused_post_types', 'simple_content_order_post_types' ),
			$this->prefixed_options()
		);
		$blogname = get_option( 'blogname' );

		$this->run_uninstall();

		$this->assertSame( array(), $this->prefixed_options() );
		$this->assertSame( 'kept', get_option( self::FOREIGN_OPTION ) );
		$this->assertSame( $blogname, get_option( 'blogname' ) );
	}

	/**
	 * Uninstall leaves the ordine manuale stored in menu_order as it is.
	 */
	public function test_uninstall_keeps_menu_order(): void {
		$ids = self::factory()->post->create_many( 3 );
		$this->enable_post_types( array( 'post' ) );
		wp_update_post(
			array(
				'ID'         => $ids[0],
				'menu_order' => 7,
			)
		);
		$before = $this->menu_orders( $ids );

		$this->run_uninstall();

		$this->assertSame( $before, $this->menu_orders( $ids ) );
		$this->assertSame( 7, $before[ $ids[0] ] );
	}

	/**
	 * Deactivating the plugin removes nothing: options and menu_order stay. Only the
	 * record of the pausa dell'ordinamento is written, as deactivation starts one.
	 */
	public function test_deactivation_removes_nothing(): void {
		$ids = self::factory()->post->create_many( 2 );
		$this->enable_post_types( array( 'post' ) );
		$options = array();
		foreach ( \SimpleContentOrder\PLUGIN_OPTIONS as $name ) {
			$options[ $name ] = get_option( $name );
		}
		$orders = $this->menu_orders( $ids );

		activate_plugin( self::BASENAME );
		deactivate_plugins( self::BASENAME );

		foreach ( $options as $name => $value ) {
			wp_cache_delete( $name, 'options' );
			wp_cache_delete( 'alloptions', 'options' );
			if ( \SimpleContentOrder\PAUSES_OPTION === $name ) {
				$this->assertSame( array( 'post' ), array_keys( get_option( $name ) ), $name );
				continue;
			}
			$this->assertSame( $value, get_option( $name ), $name );
		}
		$this->assertSame( $orders, $this->menu_orders( $ids ) );
	}

	/**
	 * On a network, uninstall removes the plugin's options from every site and
	 * leaves each site's menu_order and other options alone.
	 *
	 * @group multisite
	 */
	public function test_uninstall_on_multisite_cleans_every_site(): void {
		if ( ! is_multisite() ) {
			$this->markTestSkipped( 'Runs in the multisite suite: npm run test:php:multisite.' );
		}

		$sites  = array_merge(
			array( get_current_blog_id() ),
			self::factory()->blog->create_many( 2 )
		);
		$orders = array();
		foreach ( $sites as $site ) {
			switch_to_blog( $site );
			$ids = self::factory()->post->create_many( 2 );
			$this->enable_post_types( array( 'post' ) );
			$this->enable_post_types( array() );
			$orders[ $site ] = $this->menu_orders( $ids );
			update_option( self::FOREIGN_OPTION, 'kept' );
			$this->assertCount( 3, $this->prefixed_options(), "site {$site}" );
			restore_current_blog();
		}

		$this->run_uninstall();

		$this->assertSame( $sites[0], get_current_blog_id() );
		foreach ( $sites as $site ) {
			switch_to_blog( $site );
			wp_cache_flush();
			$this->assertSame( array(), $this->prefixed_options(), "site {$site}" );
			$this->assertSame( 'kept', get_option( self::FOREIGN_OPTION ), "site {$site}" );
			$this->assertSame( $orders[ $site ], $this->menu_orders( array_keys( $orders[ $site ] ) ), "site {$site}" );
			restore_current_blog();
		}
	}
}
