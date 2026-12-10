<?php
/**
 * Plugin Name:       Sortline
 * Description:       Drag and drop manual order for posts and custom post types
 * Version:           1.0.0
 * Requires at least: 6.5
 * Requires PHP:      8.1
 * Author:            Tommaso Costantini
 * Author URI:        https://github.com/Toms15
 * License:           GPLv2 or later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       sortline
 *
 * @package Sortline
 */

namespace Sortline;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const VERSION     = '1.0.0';
const PLUGIN_FILE = __FILE__;

require_once __DIR__ . '/includes/sites.php';
require_once __DIR__ . '/includes/settings.php';
require_once __DIR__ . '/includes/initial-order.php';
require_once __DIR__ . '/includes/reorder-page.php';
require_once __DIR__ . '/includes/save-order.php';
require_once __DIR__ . '/includes/new-post-order.php';
require_once __DIR__ . '/includes/pause.php';
require_once __DIR__ . '/includes/query-order.php';
require_once __DIR__ . '/includes/query-loop-block.php';
require_once __DIR__ . '/includes/uninstall.php';

/**
 * Registers the plugin translations, so bundled language files are found.
 *
 * @return void
 */
function load_textdomain(): void {
	// phpcs:ignore PluginCheck.CodeAnalysis.DiscouragedFunctions.load_plugin_textdomainFound -- Registers the translations bundled in /languages.
	load_plugin_textdomain( 'sortline', false, dirname( plugin_basename( PLUGIN_FILE ) ) . '/languages' );
}
add_action( 'init', __NAMESPACE__ . '\load_textdomain' );
