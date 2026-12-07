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
	 * The option list is the one place that names what uninstall removes.
	 */
	public function test_plugin_options_lists_every_option_the_plugin_writes(): void {
		$this->assertSame(
			array( 'simple_content_order_post_types', 'simple_content_order_initialized_post_types' ),
			\SimpleContentOrder\PLUGIN_OPTIONS
		);
	}

	/**
	 * After the plugin has been used, uninstall leaves none of its options behind,
	 * and keeps the other options, even one whose name starts the same way.
	 */
	public function test_uninstall_removes_all_and_only_the_plugin_options(): void {
		self::factory()->post->create();
		$this->enable_post_types( array( 'post', 'page' ) );
		update_option( self::FOREIGN_OPTION, 'kept' );
		$this->assertSame(
			array( 'simple_content_order_initialized_post_types', 'simple_content_order_post_types' ),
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
	 * Deactivating the plugin removes nothing: options and menu_order stay.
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
			$orders[ $site ] = $this->menu_orders( $ids );
			update_option( self::FOREIGN_OPTION, 'kept' );
			$this->assertCount( 2, $this->prefixed_options(), "site {$site}" );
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
