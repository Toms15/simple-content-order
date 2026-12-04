<?php
/**
 * Tests for the bundled Italian translation.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder\Tests;

use WP_UnitTestCase;

/**
 * The languages folder ships an it_IT translation of every string of the .pot,
 * compiled for PHP (.mo) and for the Pagina Ordina script (JSON), and WordPress
 * loads it when the site is in Italian.
 */
class TranslationTest extends WP_UnitTestCase {

	/**
	 * Text domain of the plugin.
	 */
	private const DOMAIN = 'simple-content-order';

	/**
	 * Locale of the bundled translation.
	 */
	private const LOCALE = 'it_IT';

	/**
	 * Loads the WordPress PO and MO readers.
	 */
	public static function set_up_before_class(): void {
		parent::set_up_before_class();
		require_once ABSPATH . WPINC . '/pomo/po.php';
		require_once ABSPATH . WPINC . '/pomo/mo.php';
	}

	/**
	 * Puts the plugin translations back to the site locale.
	 */
	public function tear_down(): void {
		remove_filter( 'pre_determine_locale', array( $this, 'italian_locale' ) );
		unload_textdomain( self::DOMAIN );
		parent::tear_down();
	}

	/**
	 * Locale filter: the site is in Italian.
	 *
	 * @return string
	 */
	public function italian_locale(): string {
		return self::LOCALE;
	}

	/**
	 * Returns the path of a file in the plugin's languages folder.
	 *
	 * @param string $file File name.
	 * @return string
	 */
	private static function languages_file( string $file ): string {
		return dirname( \SimpleContentOrder\PLUGIN_FILE ) . '/languages/' . $file;
	}

	/**
	 * Reads a PO or POT file.
	 *
	 * @param string $file File name in the languages folder.
	 * @return \PO
	 */
	private static function read_po( string $file ): \PO {
		$po = new \PO();
		self::assertTrue( $po->import_from_file( self::languages_file( $file ) ), "$file can be read." );
		return $po;
	}

	/**
	 * Switches the plugin translations to Italian, as on a site in Italian.
	 */
	private function use_italian(): void {
		add_filter( 'pre_determine_locale', array( $this, 'italian_locale' ) );
		unload_textdomain( self::DOMAIN );
		\SimpleContentOrder\load_textdomain();
	}

	/**
	 * The .pot belongs to the plugin's text domain and lists its strings.
	 */
	public function test_pot_lists_the_plugin_strings(): void {
		$pot = self::read_po( 'simple-content-order.pot' );

		$this->assertSame( self::DOMAIN, $pot->headers['X-Domain'] ?? null );
		$this->assertArrayHasKey( 'Save order', $pot->entries );
		$this->assertArrayHasKey( 'Reorder', $pot->entries );
		$this->assertArrayHasKey( 'Moved to position %1$d of %2$d.', $pot->entries );
	}

	/**
	 * Every string with a placeholder tells translators what goes in it.
	 */
	public function test_pot_explains_every_placeholder(): void {
		$pot          = self::read_po( 'simple-content-order.pot' );
		$placeholders = 0;

		foreach ( $pot->entries as $key => $entry ) {
			// A printf placeholder such as %s, %d or %1$d, not an escaped %%.
			if ( ! preg_match( '/(?<!%)%(?:\d+\$)?[bcdeEfFgGosuxX]/', $entry->singular . $entry->plural ) ) {
				continue;
			}

			++$placeholders;
			$this->assertStringContainsString( 'translators:', (string) $entry->extracted_comments, "“{$key}” has a translators: comment." );
		}

		$this->assertGreaterThan( 0, $placeholders );
	}

	/**
	 * The Italian .po translates every string of the .pot, none of them fuzzy,
	 * and no string the .pot no longer has.
	 */
	public function test_italian_po_translates_every_string(): void {
		$pot = self::read_po( 'simple-content-order.pot' );
		$po  = self::read_po( 'simple-content-order-it_IT.po' );

		$this->assertSame( self::LOCALE, $po->headers['Language'] ?? null );
		$this->assertEqualsCanonicalizing( array_keys( $pot->entries ), array_keys( $po->entries ) );

		foreach ( $po->entries as $key => $entry ) {
			$this->assertNotSame( '', $entry->translations[0] ?? '', "“{$key}” is translated." );
			$this->assertNotContains( 'fuzzy', $entry->flags, "“{$key}” is not fuzzy." );
		}
	}

	/**
	 * The .mo holds the same translations as the .po it is compiled from.
	 */
	public function test_italian_mo_matches_po(): void {
		$po = self::read_po( 'simple-content-order-it_IT.po' );
		$mo = new \MO();
		$this->assertTrue( $mo->import_from_file( self::languages_file( 'simple-content-order-it_IT.mo' ) ) );

		$this->assertEqualsCanonicalizing( array_keys( $po->entries ), array_keys( $mo->entries ) );
		foreach ( $po->entries as $key => $entry ) {
			$this->assertSame( $entry->translations, $mo->entries[ $key ]->translations, "“{$key}” is compiled." );
		}
	}

	/**
	 * WordPress finds the JSON of each plugin script and it translates every
	 * string the .po takes from that script.
	 */
	public function test_script_translations_cover_the_javascript_strings(): void {
		$po      = self::read_po( 'simple-content-order-it_IT.po' );
		$scripts = array();
		foreach ( $po->entries as $key => $entry ) {
			foreach ( $entry->references as $reference ) {
				if ( str_starts_with( $reference, 'assets/js/' ) ) {
					$scripts[ strtok( $reference, ':' ) ][ $key ] = $entry;
				}
			}
		}
		$this->assertArrayHasKey( 'assets/js/reorder.js', $scripts );
		$this->assertArrayHasKey( 'assets/js/query-loop.js', $scripts );

		$this->use_italian();
		foreach ( $scripts as $script => $entries ) {
			$handle = 'simple-content-order-test-' . basename( $script, '.js' );
			wp_register_script( $handle, plugins_url( $script, \SimpleContentOrder\PLUGIN_FILE ), array(), \SimpleContentOrder\VERSION, true );
			$json = load_script_textdomain( $handle, self::DOMAIN, dirname( \SimpleContentOrder\PLUGIN_FILE ) . '/languages' );
			wp_deregister_script( $handle );

			$this->assertIsString( $json, "{$script} has its JSON." );
			$messages = json_decode( $json, true )['locale_data']['messages'] ?? array();
			foreach ( $entries as $key => $entry ) {
				$this->assertSame( $entry->translations, $messages[ $key ] ?? null, "“{$key}” is in the translations of {$script}." );
			}
		}
	}

	/**
	 * With the site in Italian the screens use the terms of the glossary.
	 */
	public function test_italian_uses_the_glossary_terms(): void {
		register_post_type( 'sco_translated', array( 'label' => 'Libri' ) );
		$this->use_italian();

		$this->assertSame( 'Ordina', __( 'Reorder', 'simple-content-order' ) );
		$this->assertSame( 'Ordina Libri', \SimpleContentOrder\get_reorder_page_title( 'sco_translated' ) );
		$this->assertSame( 'Salva ordine', __( 'Save order', 'simple-content-order' ) );
		$this->assertSame( 'Ordine salvato.', __( 'Order saved.', 'simple-content-order' ) );
		$this->assertSame( 'Impostazioni di ordinamento', __( 'Content Order Settings', 'simple-content-order' ) );
		$this->assertSame( 'Post type ordinabili', __( 'Sortable post types', 'simple-content-order' ) );

		unregister_post_type( 'sco_translated' );
	}
}
