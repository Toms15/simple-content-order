<?php
/**
 * PHPUnit bootstrap: loads the WordPress test suite shipped with wp-env and the plugin.
 *
 * @package SimpleContentOrder
 */

$simple_content_order_tests_dir = getenv( 'WP_TESTS_DIR' );

if ( ! $simple_content_order_tests_dir ) {
	$simple_content_order_tests_dir = rtrim( sys_get_temp_dir(), '/\\' ) . '/wordpress-tests-lib';
}

if ( ! file_exists( $simple_content_order_tests_dir . '/includes/functions.php' ) ) {
	fwrite( STDERR, "WordPress test suite not found in {$simple_content_order_tests_dir}. Run the tests through `npm run test:php`.\n" ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fwrite, WordPress.Security.EscapeOutput.OutputNotEscaped
	exit( 1 );
}

// phpcs:disable WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedConstantFound -- Constants read by the WordPress test suite.
define( 'WP_TESTS_CONFIG_FILE_PATH', __DIR__ . '/wp-tests-config.php' );
define( 'WP_TESTS_PHPUNIT_POLYFILLS_PATH', dirname( __DIR__, 2 ) . '/vendor/yoast/phpunit-polyfills' );
// phpcs:enable

require_once $simple_content_order_tests_dir . '/includes/functions.php';

tests_add_filter(
	'muplugins_loaded',
	static function () {
		require dirname( __DIR__, 2 ) . '/simple-content-order.php';
	}
);

require $simple_content_order_tests_dir . '/includes/bootstrap.php';
