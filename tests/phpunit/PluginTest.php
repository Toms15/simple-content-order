<?php
/**
 * Smoke tests for the plugin bootstrap.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder\Tests;

use WP_UnitTestCase;

/**
 * The plugin loads, registers its text domain and survives activation cycles.
 */
class PluginTest extends WP_UnitTestCase {

	/**
	 * Plugin basename as WordPress sees it.
	 */
	private const BASENAME = 'simple-content-order/simple-content-order.php';

	/**
	 * The main file is loaded and its bootstrap hook is registered.
	 */
	public function test_plugin_is_loaded(): void {
		$this->assertSame( '0.1.0', \SimpleContentOrder\VERSION );
		$this->assertNotFalse( has_action( 'init', 'SimpleContentOrder\load_textdomain' ) );
	}

	/**
	 * The header declares what wordpress.org requires.
	 */
	public function test_plugin_header(): void {
		$data = get_file_data(
			\SimpleContentOrder\PLUGIN_FILE,
			array(
				'Name'        => 'Plugin Name',
				'TextDomain'  => 'Text Domain',
				'RequiresWP'  => 'Requires at least',
				'RequiresPHP' => 'Requires PHP',
				'License'     => 'License',
			)
		);

		$this->assertSame( 'Simple Content Order', $data['Name'] );
		$this->assertSame( 'simple-content-order', $data['TextDomain'] );
		$this->assertSame( '6.5', $data['RequiresWP'] );
		$this->assertSame( '8.1', $data['RequiresPHP'] );
		$this->assertSame( 'GPLv2 or later', $data['License'] );
	}

	/**
	 * The text domain is registered with the plugin's bundled languages folder,
	 * so WordPress loads translations shipped with the plugin.
	 */
	public function test_text_domain_uses_plugin_languages_folder(): void {
		$languages_dir = WP_PLUGIN_DIR . '/simple-content-order/languages';

		// Pretend the folder ships an Italian translation, without writing files.
		$fake_files = static function ( $files, $path ) use ( $languages_dir ) {
			return rtrim( $path, '/' ) === $languages_dir ? array( $languages_dir . '/simple-content-order-it_IT.mo' ) : $files;
		};
		add_filter( 'pre_get_language_files_from_path', $fake_files, 10, 2 );

		\SimpleContentOrder\load_textdomain();
		$path = $GLOBALS['wp_textdomain_registry']->get( 'simple-content-order', 'it_IT' );

		remove_filter( 'pre_get_language_files_from_path', $fake_files, 10 );

		$this->assertSame( $languages_dir . '/', $path );
	}

	/**
	 * Activation and deactivation hooks run without errors or output.
	 *
	 * The main file is already loaded by the bootstrap, so this covers the core
	 * activation cycle only; loading the file on activation is covered by Playwright.
	 */
	public function test_activation_cycle_is_clean(): void {
		$this->assertFileExists( WP_PLUGIN_DIR . '/' . self::BASENAME );

		deactivate_plugins( self::BASENAME, true );
		$this->assertFalse( is_plugin_active( self::BASENAME ) );

		ob_start();
		$result = activate_plugin( self::BASENAME );
		$output = ob_get_clean();

		$this->assertNull( $result );
		$this->assertSame( '', $output );
		$this->assertTrue( is_plugin_active( self::BASENAME ) );

		ob_start();
		deactivate_plugins( self::BASENAME );
		$output = ob_get_clean();

		$this->assertSame( '', $output );
		$this->assertFalse( is_plugin_active( self::BASENAME ) );
	}
}
