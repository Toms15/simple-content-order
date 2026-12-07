<?php
/**
 * Runs when the plugin is deleted from the Plugins screen: removes the
 * plugin's options (see includes/uninstall.php).
 *
 * @package SimpleContentOrder
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

// Only core's uninstall_plugin() defines this.
if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}

require_once __DIR__ . '/simple-content-order.php';

\SimpleContentOrder\uninstall();
