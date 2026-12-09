<?php
/**
 * Sites: running a routine on every site of a network.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Runs a callback on the site, or on every site of a network, switched to it.
 *
 * @param callable $callback Called with no arguments, once per site.
 * @return void
 */
function run_on_every_site( callable $callback ): void {
	if ( ! is_multisite() ) {
		$callback();
		return;
	}

	$site_ids = get_sites(
		array(
			'fields'                 => 'ids',
			'number'                 => 0,
			'update_site_meta_cache' => false,
		)
	);
	foreach ( $site_ids as $site_id ) {
		switch_to_blog( $site_id );
		$callback();
		restore_current_blog();
	}
}
