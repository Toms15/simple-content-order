<?php
/**
 * Uninstall: what deleting the plugin removes. Only the plugin's own options
 * go; the ordine manuale stays in menu_order, which belongs to the posts.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Every option the plugin writes, one per site. Uninstall removes exactly
 * these: a new option joins this list.
 */
const PLUGIN_OPTIONS = array(
	SETTINGS_OPTION,
	INITIALIZED_OPTION,
	PAUSES_OPTION,
);

/**
 * Deletes the plugin's options from the current site.
 *
 * @return void
 */
function delete_plugin_options(): void {
	foreach ( PLUGIN_OPTIONS as $option ) {
		delete_option( $option );
	}
}

/**
 * Removes the plugin's options from the site, or from every site of a network.
 *
 * Called from uninstall.php when the plugin is deleted, never on deactivation.
 *
 * @return void
 */
function uninstall(): void {
	run_on_every_site( __NAMESPACE__ . '\delete_plugin_options' );
}
