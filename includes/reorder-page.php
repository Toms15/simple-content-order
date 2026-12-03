<?php
/**
 * Pagina Ordina: the screen, next to "All items" of each post type ordinabile,
 * that lists its posts in the ordine manuale.
 *
 * @package SimpleContentOrder
 */

namespace SimpleContentOrder;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Prefix of the slug of each Pagina Ordina; the post type slug follows it.
 *
 * The slug carries the post type because a post type can sit inside another
 * plugin's menu, where the screen URL is `admin.php?page=<slug>` and holds
 * nothing else that tells one post type from another.
 */
const REORDER_PAGE_PREFIX = 'simple-content-order-reorder-';

/**
 * Priority on `admin_menu` at which the Pagina Ordina entries are added.
 *
 * Late, so the "All items" entries of post types shown inside another plugin's
 * menu (added by WordPress and by plugins at the default priority) are already
 * in place.
 */
const REORDER_MENU_PRIORITY = 1000;

/**
 * Handle of the Pagina Ordina stylesheet.
 */
const REORDER_STYLE_HANDLE = 'simple-content-order-reorder';

/**
 * Returns the slug of the Pagina Ordina of a post type.
 *
 * @param string $post_type Post type slug.
 * @return string Admin page slug.
 */
function get_reorder_page_slug( string $post_type ): string {
	return REORDER_PAGE_PREFIX . $post_type;
}

/**
 * Returns the title of the Pagina Ordina of a post type, e.g. "Reorder Posts".
 *
 * @param string $post_type Post type slug.
 * @return string Title; empty if the post type is not registered.
 */
function get_reorder_page_title( string $post_type ): string {
	$object = get_post_type_object( $post_type );
	if ( ! $object ) {
		return '';
	}

	/* translators: %s: post type plural name, e.g. "Posts". */
	return sprintf( __( 'Reorder %s', 'simple-content-order' ), $object->labels->name );
}

/**
 * Returns the capability that gives access to the Pagina Ordina of a post type.
 *
 * @param string $post_type Post type slug.
 * @return string|null The post type's `edit_others_posts` capability, or null if
 *                     the post type is not registered.
 */
function get_reorder_capability( string $post_type ): ?string {
	$object = get_post_type_object( $post_type );

	return $object ? $object->cap->edit_others_posts : null;
}

/**
 * Tells whether the current user may open the Pagina Ordina of a post type.
 *
 * @param string $post_type Post type slug.
 * @return bool True for a post type ordinabile whose `edit_others_posts` the user has.
 */
function current_user_can_reorder( string $post_type ): bool {
	$capability = get_reorder_capability( $post_type );

	return null !== $capability && is_sortable_post_type( $post_type ) && current_user_can( $capability );
}

/**
 * Returns the posts of a post type in the ordine manuale.
 *
 * Every post in any status but trash and auto-draft, by `menu_order` ascending.
 * Posts sharing a `menu_order` follow the initial order: newest first, then
 * highest ID first.
 *
 * @param string $post_type Post type slug.
 * @return \WP_Post[] Posts, first to last.
 */
function get_manual_order_posts( string $post_type ): array {
	return get_posts(
		array(
			'post_type'              => $post_type,
			'post_status'            => array_values( array_diff( get_post_stati(), EXCLUDED_STATUSES ) ),
			'posts_per_page'         => -1,
			'orderby'                => array(
				'menu_order' => 'ASC',
				'date'       => 'DESC',
				'ID'         => 'DESC',
			),
			'ignore_sticky_posts'    => true,
			'no_found_rows'          => true,
			'update_post_meta_cache' => false,
			'update_post_term_cache' => false,
		)
	);
}

/**
 * Finds the admin menu holding the "All items" entry of a post type.
 *
 * @param string $post_type Post type slug.
 * @return array{parent: string, position: int}|null Parent menu slug and the
 *         position of "All items" in its submenu, or null if the post type has
 *         no entry in the admin menu.
 */
function find_all_items_menu_entry( string $post_type ): ?array {
	global $submenu;

	// Posts' "All Posts" points to edit.php; every other post type's to edit.php?post_type=<slug>.
	$all_items = 'post' === $post_type ? 'edit.php' : 'edit.php?post_type=' . $post_type;

	foreach ( (array) $submenu as $parent => $entries ) {
		$position = 0;
		foreach ( (array) $entries as $entry ) {
			if ( isset( $entry[2] ) && $all_items === $entry[2] ) {
				return array(
					'parent'   => (string) $parent,
					'position' => $position,
				);
			}
			++$position;
		}
	}

	return null;
}

/**
 * Adds a "Reorder" entry right after "All items" for each post type ordinabile.
 *
 * The entry follows "All items" wherever it is: the post type's own menu or a
 * menu of another plugin (`show_in_menu` set to its slug). A post type with no
 * "All items" entry, because it has no menu or the user can't see it, gets no
 * entry either.
 *
 * @return void
 */
function add_reorder_pages(): void {
	foreach ( get_sortable_post_types() as $post_type ) {
		$entry      = find_all_items_menu_entry( $post_type );
		$capability = get_reorder_capability( $post_type );
		if ( null === $entry || null === $capability ) {
			continue;
		}

		$hook = add_submenu_page(
			$entry['parent'],
			get_reorder_page_title( $post_type ),
			__( 'Reorder', 'simple-content-order' ),
			$capability,
			get_reorder_page_slug( $post_type ),
			static function () use ( $post_type ): void {
				render_reorder_page( $post_type );
			},
			$entry['position'] + 1
		);

		if ( $hook ) {
			add_action( 'load-' . $hook, __NAMESPACE__ . '\on_load_reorder_page' );
		}
	}
}
add_action( 'admin_menu', __NAMESPACE__ . '\add_reorder_pages', REORDER_MENU_PRIORITY );

/**
 * Prepares a Pagina Ordina before WordPress prints the admin header.
 *
 * @return void
 */
function on_load_reorder_page(): void {
	add_action( 'admin_enqueue_scripts', __NAMESPACE__ . '\enqueue_reorder_assets' );
}

/**
 * Enqueues the Pagina Ordina assets.
 *
 * @return void
 */
function enqueue_reorder_assets(): void {
	wp_enqueue_style(
		REORDER_STYLE_HANDLE,
		plugins_url( 'assets/css/reorder.css', PLUGIN_FILE ),
		array(),
		VERSION
	);
}

/**
 * Renders the Pagina Ordina of a post type.
 *
 * Before reading the list it retries the initialization of the ordine manuale
 * if an earlier one failed, so the list starts from the initial order.
 *
 * @param string $post_type Post type slug.
 * @return void
 */
function render_reorder_page( string $post_type ): void {
	if ( ! current_user_can_reorder( $post_type ) ) {
		wp_die( esc_html__( 'Sorry, you are not allowed to access this page.', 'simple-content-order' ), 403 );
	}

	// A no-op once the post type is in the initialized record.
	initialize_new_sortable_post_types( array( $post_type ) );

	$title = get_reorder_page_title( $post_type );
	$posts = get_manual_order_posts( $post_type );
	?>
	<div class="wrap">
		<h1><?php echo esc_html( $title ); ?></h1>

		<?php if ( ! $posts ) : ?>
			<p class="simple-content-order-empty"><?php echo esc_html( get_post_type_object( $post_type )->labels->not_found ); ?></p>
		<?php else : ?>
			<ol
				id="simple-content-order-list"
				class="simple-content-order-list"
				data-post-type="<?php echo esc_attr( $post_type ); ?>"
				aria-label="<?php echo esc_attr( $title ); ?>"
			>
				<?php
				foreach ( $posts as $post ) {
					render_reorder_item( $post );
				}
				?>
			</ol>
		<?php endif; ?>
	</div>
	<?php
}

/**
 * Renders one row of the Pagina Ordina list.
 *
 * Each row is a list item carrying the post ID, so the reordering controls can
 * move rows and read the new order back from the list.
 *
 * @param \WP_Post $post Post.
 * @return void
 */
function render_reorder_item( \WP_Post $post ): void {
	$title = get_the_title( $post );
	if ( '' === $title ) {
		$title = __( '(no title)', 'simple-content-order' );
	}

	$status = get_post_status_object( $post->post_status );
	$label  = $status ? $status->label : $post->post_status;
	$edit   = get_edit_post_link( $post->ID );
	?>
	<li class="simple-content-order-item" id="simple-content-order-item-<?php echo esc_attr( (string) $post->ID ); ?>" data-id="<?php echo esc_attr( (string) $post->ID ); ?>">
		<span class="simple-content-order-item-title"><?php echo esc_html( $title ); ?></span>
		<span class="simple-content-order-status simple-content-order-status-<?php echo esc_attr( sanitize_html_class( $post->post_status ) ); ?>"><?php echo esc_html( $label ); ?></span>
		<span class="simple-content-order-item-id">
			<?php
			/* translators: %d: post ID. */
			echo esc_html( sprintf( __( 'ID: %d', 'simple-content-order' ), $post->ID ) );
			?>
		</span>
		<?php if ( $edit ) : ?>
			<a class="simple-content-order-item-edit" href="<?php echo esc_url( $edit ); ?>">
				<?php esc_html_e( 'Edit', 'simple-content-order' ); ?>
				<span class="screen-reader-text">
					<?php
					/* translators: %s: post title. */
					echo esc_html( sprintf( __( '“%s”', 'simple-content-order' ), $title ) );
					?>
				</span>
			</a>
		<?php endif; ?>
	</li>
	<?php
}
