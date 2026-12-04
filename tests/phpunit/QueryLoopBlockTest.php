<?php
/**
 * Tests for the loading of the Query Loop toggle in the block editor.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder\Tests;

use WP_UnitTestCase;

use function SimpleContentOrder\enqueue_query_loop_script;

use const SimpleContentOrder\QUERY_LOOP_SCRIPT_HANDLE;
use const SimpleContentOrder\SETTINGS_OPTION;

/**
 * The toggle script loads in the block editor only when a post type is ordinabile.
 */
class QueryLoopBlockTest extends WP_UnitTestCase {

	/**
	 * Drops the script, so each test enqueues it afresh.
	 */
	public function tear_down(): void {
		wp_dequeue_script( QUERY_LOOP_SCRIPT_HANDLE );
		wp_deregister_script( QUERY_LOOP_SCRIPT_HANDLE );

		parent::tear_down();
	}

	/**
	 * With a post type ordinabile the script loads, with the post types it shows the toggle for.
	 */
	public function test_script_loads_when_a_post_type_is_sortable(): void {
		update_option( SETTINGS_OPTION, array( 'post' ) );

		$this->assertNotFalse( has_action( 'enqueue_block_editor_assets', 'SimpleContentOrder\\enqueue_query_loop_script' ) );
		enqueue_query_loop_script();

		$this->assertTrue( wp_script_is( QUERY_LOOP_SCRIPT_HANDLE, 'enqueued' ) );
		$data = implode( '', wp_scripts()->get_data( QUERY_LOOP_SCRIPT_HANDLE, 'before' ) );
		$this->assertStringContainsString( '"postTypes":["post"]', $data );
		$this->assertStringContainsString( '"orderby":"manual"', $data );
	}

	/**
	 * With no post type ordinabile the toggle could not show, so the script does not load.
	 */
	public function test_script_is_skipped_when_no_post_type_is_sortable(): void {
		update_option( SETTINGS_OPTION, array() );

		enqueue_query_loop_script();

		$this->assertFalse( wp_script_is( QUERY_LOOP_SCRIPT_HANDLE, 'registered' ) );
	}
}
