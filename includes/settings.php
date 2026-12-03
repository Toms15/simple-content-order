<?php
/**
 * Impostazioni di ordinamento: the Tools screen where the administrator picks
 * the post types ordinabili, and the public API that tells whether a post type
 * is one of them.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Option holding the slugs of the post types ordinabili.
 *
 * Saving keeps only the post types eligible at that moment: the slug of a
 * post type that is not registered when the option is saved is dropped.
 */
const SETTINGS_OPTION = 'simple_content_order_post_types';

/**
 * Settings group of the option, also the base of the form nonce action.
 */
const SETTINGS_GROUP = 'simple-content-order';

/**
 * Slug of the Impostazioni di ordinamento screen under Tools.
 */
const SETTINGS_PAGE = 'simple-content-order';

/**
 * Capability required to see and save the Impostazioni di ordinamento.
 */
const SETTINGS_CAPABILITY = 'manage_options';

/**
 * Returns the post types the administrator may make ordinabili.
 *
 * Eligible are the post types with an admin UI that are not hierarchical:
 * Posts plus any such custom post type. Pages, hierarchical custom post types
 * and the post types WordPress uses internally (attachments, reusable blocks,
 * navigation menus, templates, global styles, fonts…) are never eligible.
 *
 * Call it on or after `init`, once post types are registered: earlier it
 * misses every custom post type.
 *
 * @return array<string, \WP_Post_Type> Post type objects keyed by slug, in registration order.
 */
function get_eligible_post_types(): array {
	$eligible = array();

	foreach ( get_post_types( array( 'show_ui' => true ), 'objects' ) as $slug => $post_type ) {
		if ( $post_type->hierarchical ) {
			continue;
		}

		// Every built-in post type other than Posts is internal to WordPress.
		if ( $post_type->_builtin && 'post' !== $slug ) {
			continue;
		}

		$eligible[ $slug ] = $post_type;
	}

	return $eligible;
}

/**
 * Returns the slugs of the post types ordinabili.
 *
 * A saved slug counts only while its post type is still eligible, so a post
 * type that is unregistered or becomes hierarchical stops being ordinabile.
 * Call it on or after `init`, once post types are registered: earlier no
 * custom post type counts as ordinabile.
 *
 * @return string[] Slugs, in registration order.
 */
function get_sortable_post_types(): array {
	$saved = get_option( SETTINGS_OPTION, array() );

	if ( ! is_array( $saved ) ) {
		return array();
	}

	return array_values( array_intersect( array_keys( get_eligible_post_types() ), $saved ) );
}

/**
 * Tells whether a post type is ordinabile.
 *
 * Call it on or after `init`, once post types are registered: earlier it
 * returns false for every custom post type.
 *
 * @param string $post_type Post type slug.
 * @return bool True if the administrator enabled the manual order for it.
 */
function is_sortable_post_type( string $post_type ): bool {
	return in_array( $post_type, get_sortable_post_types(), true );
}

/**
 * Sanitizes the submitted list of post types ordinabili.
 *
 * Keeps only the slugs of eligible post types, so anything outside the list
 * shown on the screen is dropped.
 *
 * @param mixed $value Submitted value; anything but an array means "none".
 * @return string[] Eligible slugs, in registration order, without duplicates.
 */
function sanitize_sortable_post_types( mixed $value ): array {
	if ( ! is_array( $value ) ) {
		return array();
	}

	$submitted = array_map( 'sanitize_key', array_filter( $value, 'is_string' ) );

	return array_values( array_intersect( array_keys( get_eligible_post_types() ), $submitted ) );
}

/**
 * Registers the option, so options.php saves it with a nonce and capability check.
 *
 * @return void
 */
function register_settings(): void {
	register_setting(
		SETTINGS_GROUP,
		SETTINGS_OPTION,
		array(
			'type'              => 'array',
			'default'           => array(),
			'sanitize_callback' => __NAMESPACE__ . '\sanitize_sortable_post_types',
			'show_in_rest'      => false,
		)
	);
}
add_action( 'init', __NAMESPACE__ . '\register_settings' );

/**
 * Adds the Impostazioni di ordinamento screen under Tools.
 *
 * @return void
 */
function add_settings_page(): void {
	add_management_page(
		__( 'Content Order Settings', 'simple-content-order' ),
		__( 'Content Order', 'simple-content-order' ),
		SETTINGS_CAPABILITY,
		SETTINGS_PAGE,
		__NAMESPACE__ . '\render_settings_page'
	);
}
add_action( 'admin_menu', __NAMESPACE__ . '\add_settings_page' );

/**
 * Renders the Impostazioni di ordinamento screen.
 *
 * @return void
 */
function render_settings_page(): void {
	if ( ! current_user_can( SETTINGS_CAPABILITY ) ) {
		wp_die( esc_html__( 'Sorry, you are not allowed to access this page.', 'simple-content-order' ), 403 );
	}

	$sortable = get_sortable_post_types();
	?>
	<div class="wrap">
		<h1><?php echo esc_html( get_admin_page_title() ); ?></h1>

		<?php settings_errors(); ?>

		<form method="post" action="options.php">
			<?php settings_fields( SETTINGS_GROUP ); ?>

			<table class="form-table" role="presentation">
				<tr>
					<th scope="row"><?php esc_html_e( 'Sortable post types', 'simple-content-order' ); ?></th>
					<td>
						<fieldset id="simple-content-order-post-types">
							<legend class="screen-reader-text"><?php esc_html_e( 'Sortable post types', 'simple-content-order' ); ?></legend>
							<?php foreach ( get_eligible_post_types() as $slug => $post_type ) : ?>
								<label>
									<input
										type="checkbox"
										name="<?php echo esc_attr( SETTINGS_OPTION ); ?>[]"
										value="<?php echo esc_attr( $slug ); ?>"
										<?php checked( in_array( $slug, $sortable, true ) ); ?>
									/>
									<?php echo esc_html( $post_type->labels->name ); ?>
									<code><?php echo esc_html( $slug ); ?></code>
								</label>
								<br />
							<?php endforeach; ?>
							<p class="description">
								<?php esc_html_e( 'Choose the post types whose content you want to put in a manual order.', 'simple-content-order' ); ?>
							</p>
						</fieldset>
					</td>
				</tr>
			</table>

			<?php submit_button(); ?>
		</form>
	</div>
	<?php
}
