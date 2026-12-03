<?php
/**
 * Tests for the Impostazioni di ordinamento and the post type ordinabile API.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder\Tests;

use WP_UnitTestCase;

use function SimpleContentOrder\get_eligible_post_types;
use function SimpleContentOrder\get_sortable_post_types;
use function SimpleContentOrder\is_sortable_post_type;

use const SimpleContentOrder\SETTINGS_OPTION;

/**
 * Which post types are eligible, how the choice is saved and read back.
 */
class SettingsTest extends WP_UnitTestCase {

	/**
	 * Registers custom post types covering each eligibility case.
	 */
	public function set_up(): void {
		parent::set_up();

		register_post_type(
			'sco_test_flat',
			array(
				'label'   => 'Flat items',
				'show_ui' => true,
			)
		);
		register_post_type(
			'sco_test_tree',
			array(
				'label'        => 'Tree items',
				'show_ui'      => true,
				'hierarchical' => true,
			)
		);
		register_post_type(
			'sco_test_hidden',
			array(
				'label'   => 'Hidden items',
				'show_ui' => false,
			)
		);
	}

	/**
	 * Posts and non-hierarchical custom post types with an admin UI are eligible.
	 */
	public function test_eligible_post_types_include_posts_and_flat_cpts(): void {
		$eligible = get_eligible_post_types();

		$this->assertArrayHasKey( 'post', $eligible );
		$this->assertArrayHasKey( 'sco_test_flat', $eligible );
		$this->assertInstanceOf( \WP_Post_Type::class, $eligible['sco_test_flat'] );
	}

	/**
	 * Pages, hierarchical CPTs, CPTs without UI and WordPress internals are not eligible.
	 */
	public function test_eligible_post_types_exclude_pages_hierarchical_and_internal(): void {
		$eligible = array_keys( get_eligible_post_types() );

		$excluded = array(
			'page',
			'sco_test_tree',
			'sco_test_hidden',
			'attachment',
			'revision',
			'nav_menu_item',
			'custom_css',
			'customize_changeset',
			'oembed_cache',
			'user_request',
			'wp_block',
			'wp_navigation',
			'wp_template',
			'wp_template_part',
			'wp_global_styles',
			'wp_font_family',
			'wp_font_face',
		);

		foreach ( $excluded as $slug ) {
			$this->assertNotContains( $slug, $eligible, "{$slug} must not be eligible." );
		}

		// Internal post types with an admin UI are the case that needs an explicit rule.
		$this->assertTrue( get_post_type_object( 'wp_block' )->show_ui );
		$this->assertTrue( get_post_type_object( 'wp_navigation' )->show_ui );
	}

	/**
	 * Saving keeps only eligible slugs, whatever else is submitted.
	 */
	public function test_saving_accepts_only_eligible_slugs(): void {
		update_option(
			SETTINGS_OPTION,
			array( 'sco_test_flat', 'page', 'sco_test_tree', 'sco_test_hidden', 'attachment', 'wp_block', 'not_registered', 'post', 'post', array( 'post' ), 42 )
		);

		$this->assertSame( array( 'post', 'sco_test_flat' ), get_option( SETTINGS_OPTION ) );
	}

	/**
	 * Saving something that is not a list stores no post type.
	 */
	public function test_saving_a_non_list_stores_nothing(): void {
		update_option( SETTINGS_OPTION, 'post' );

		$this->assertSame( array(), get_option( SETTINGS_OPTION ) );
	}

	/**
	 * By default no post type is ordinabile.
	 */
	public function test_no_post_type_is_sortable_by_default(): void {
		$this->assertSame( array(), get_sortable_post_types() );
		$this->assertFalse( is_sortable_post_type( 'post' ) );
		$this->assertFalse( is_sortable_post_type( 'sco_test_flat' ) );
	}

	/**
	 * The public API reports the post types the administrator enabled.
	 */
	public function test_enabled_post_types_are_sortable(): void {
		update_option( SETTINGS_OPTION, array( 'sco_test_flat' ) );

		$this->assertTrue( is_sortable_post_type( 'sco_test_flat' ) );
		$this->assertFalse( is_sortable_post_type( 'post' ) );
		$this->assertFalse( is_sortable_post_type( 'page' ) );
		$this->assertSame( array( 'sco_test_flat' ), get_sortable_post_types() );

		update_option( SETTINGS_OPTION, array() );

		$this->assertFalse( is_sortable_post_type( 'sco_test_flat' ) );
	}

	/**
	 * A stored slug stops counting once its post type is no longer eligible.
	 */
	public function test_stored_slug_of_ineligible_post_type_is_not_sortable(): void {
		$raw = static function () {
			return array( 'post', 'page', 'sco_test_tree', 'not_registered' );
		};
		add_filter( 'pre_option_' . SETTINGS_OPTION, $raw );

		$this->assertTrue( is_sortable_post_type( 'post' ) );
		$this->assertFalse( is_sortable_post_type( 'page' ) );
		$this->assertFalse( is_sortable_post_type( 'sco_test_tree' ) );
		$this->assertFalse( is_sortable_post_type( 'not_registered' ) );

		remove_filter( 'pre_option_' . SETTINGS_OPTION, $raw );

		update_option( SETTINGS_OPTION, array( 'sco_test_flat' ) );
		$this->assertTrue( is_sortable_post_type( 'sco_test_flat' ) );

		unregister_post_type( 'sco_test_flat' );
		$this->assertFalse( is_sortable_post_type( 'sco_test_flat' ) );
		$this->assertSame( array(), get_sortable_post_types() );
	}

	/**
	 * A corrupted option value means no post type is ordinabile.
	 */
	public function test_corrupted_option_means_nothing_is_sortable(): void {
		$raw = static function () {
			return 'post';
		};
		add_filter( 'pre_option_' . SETTINGS_OPTION, $raw );

		$this->assertSame( array(), get_sortable_post_types() );
		$this->assertFalse( is_sortable_post_type( 'post' ) );

		remove_filter( 'pre_option_' . SETTINGS_OPTION, $raw );
	}

	/**
	 * Disabling a post type ordinabile leaves the menu_order of its posts untouched.
	 */
	public function test_disabling_does_not_change_menu_order(): void {
		$ids = array();
		foreach ( array( 3, 1, 7 ) as $menu_order ) {
			$ids[] = self::factory()->post->create(
				array(
					'post_type'  => 'sco_test_flat',
					'menu_order' => $menu_order,
				)
			);
		}

		update_option( SETTINGS_OPTION, array( 'sco_test_flat' ) );
		$this->assertTrue( is_sortable_post_type( 'sco_test_flat' ) );
		$enabled = $this->menu_orders( $ids );

		update_option( SETTINGS_OPTION, array() );
		$this->assertFalse( is_sortable_post_type( 'sco_test_flat' ) );

		$this->assertSame( $enabled, $this->menu_orders( $ids ) );
	}

	/**
	 * Reads the stored menu_order of the given posts, bypassing the object cache.
	 *
	 * @param int[] $ids Post IDs.
	 * @return array<int, int> menu_order keyed by post ID.
	 */
	private function menu_orders( array $ids ): array {
		$orders = array();

		foreach ( $ids as $id ) {
			clean_post_cache( $id );
			$orders[ $id ] = (int) get_post_field( 'menu_order', $id );
		}

		return $orders;
	}
}
