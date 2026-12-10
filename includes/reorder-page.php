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
 * Handle of the Pagina Ordina script.
 */
const REORDER_SCRIPT_HANDLE = 'simple-content-order-reorder';

/**
 * Icons of the move buttons of each row, by direction: the path of a 256×256
 * SVG drawn in the text colour.
 *
 * From Phosphor Icons v2, bold weight (MIT license, see readme.txt):
 * arrow-line-up, caret-up, caret-down, arrow-line-down. Inline, so the page
 * loads no icon font or remote asset.
 */
const MOVE_ICONS = array(
	'top'    => 'M208.49,143.51a12,12,0,0,1-17,17L140,109V224a12,12,0,0,1-24,0V109L64.49,160.49a12,12,0,0,1-17-17l72-72a12,12,0,0,1,17,0ZM216,28H40a12,12,0,0,0,0,24H216a12,12,0,0,0,0-24Z',
	'up'     => 'M216.49,168.49a12,12,0,0,1-17,0L128,97,56.49,168.49a12,12,0,0,1-17-17l80-80a12,12,0,0,1,17,0l80,80A12,12,0,0,1,216.49,168.49Z',
	'down'   => 'M216.49,104.49l-80,80a12,12,0,0,1-17,0l-80-80a12,12,0,0,1,17-17L128,159l71.51-71.52a12,12,0,0,1,17,17Z',
	'bottom' => 'M47.51,112.49a12,12,0,0,1,17-17L116,147V32a12,12,0,0,1,24,0V147l51.51-51.52a12,12,0,0,1,17,17l-72,72a12,12,0,0,1-17,0ZM216,204H40a12,12,0,0,0,0,24H216a12,12,0,0,0,0-24Z',
);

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
 * Columns of the posts table read for the Pagina Ordina list.
 *
 * Enough for the row (title, status, ID), the ordine manuale and the edit
 * capability checks; content and excerpt are left out so heavy posts don't
 * weigh on the page.
 */
const LIST_COLUMNS = array( 'ID', 'post_author', 'post_date', 'post_date_gmt', 'post_title', 'post_status', 'post_name', 'post_type', 'menu_order' );

/**
 * Returns the posts of a post type in the ordine manuale.
 *
 * Every post in any status but trash and auto-draft, by `menu_order` ascending.
 * Posts sharing a `menu_order` follow the initial order: newest first, then
 * highest ID first.
 *
 * The posts are light: only the LIST_COLUMNS fields are filled (content,
 * excerpt and the like are empty) and they are not added to the object cache.
 * Pass them around as objects, not IDs: get_post() returns such an object as
 * it is, while an ID loads the full post.
 *
 * They are for display only. Never pass them to wp_update_post() or anything
 * that saves a post: the empty content and excerpt would be written over the
 * real ones. Their `ID` and `menu_order` come from the same single read as the
 * rest of the list, so they describe exactly what the Pagina Ordina shows:
 * get_reorder_list() sums them up into the state the page carries. Saving the
 * ordine manuale, and checking at save time that it has not changed, never
 * starts from them: it reads IDs and `menu_order` again from the database.
 *
 * @param string $post_type Post type slug.
 * @return \WP_Post[] Light posts, first to last.
 */
function get_manual_order_posts( string $post_type ): array {
	global $wpdb;

	$columns = implode( ', ', LIST_COLUMNS );
	$where   = get_listed_posts_where( $post_type );

	// WP_Query always selects every column, content included: ~1000 heavy posts could exhaust the memory.
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Read-only list for one admin screen, rendered right away; $columns is a constant list, $where is prepared by get_listed_posts_where().
	$rows = $wpdb->get_results( "SELECT {$columns} FROM {$wpdb->posts} WHERE {$where} ORDER BY menu_order ASC, post_date DESC, ID DESC" );

	return array_map(
		static fn( object $row ): \WP_Post => new \WP_Post( sanitize_post( $row, 'raw' ) ),
		(array) $rows
	);
}

/**
 * Reads the posts the Pagina Ordina lists and the state of their order, together.
 *
 * The state (see get_order_state()) goes with the page, which sends it back on
 * "Save order" so a save made from an order that has changed since is refused.
 * It is summed up from the `ID` and `menu_order` of the very rows listed, read
 * in one SELECT: a single statement reads one consistent snapshot, so no write
 * can fall between the list and its state, not even one that takes no lock of
 * the ordine manuale (trashing, restoring, the Order field of Quick Edit).
 *
 * No lock is taken: with one read there is nothing to keep apart, and a save's
 * write is one statement too, which the read sees either whole or not at all.
 * Opening the page never waits for a save under way.
 *
 * @param string $post_type Post type slug.
 * @return array{posts: \WP_Post[], state: string} Light posts, first to last,
 *         from get_manual_order_posts(), and the state of the order.
 */
function get_reorder_list( string $post_type ): array {
	global $wpdb;

	// With a replicated database, the primary: a lagging replica would show an old order, whose save is a conflict.
	if ( method_exists( $wpdb, 'send_reads_to_masters' ) ) {
		$wpdb->send_reads_to_masters();
	}

	$posts  = get_manual_order_posts( $post_type );
	$orders = array();
	foreach ( $posts as $post ) {
		$orders[ (int) $post->ID ] = (int) $post->menu_order;
	}

	return array(
		'posts' => $posts,
		'state' => get_order_state( $orders ),
	);
}

/**
 * Returns the edit link of a post in the Pagina Ordina list, if the user may edit it.
 *
 * Works like get_edit_post_link(), filter included, but checks `edit_post`
 * against the light post itself: get_edit_post_link() checks it against the ID,
 * which would load each full post.
 *
 * @param \WP_Post $post Light post from get_manual_order_posts().
 * @return string|null Edit URL, or null if the user can't edit the post.
 */
function get_reorder_item_edit_link( \WP_Post $post ): ?string {
	$object = get_post_type_object( $post->post_type );
	if ( ! $object || ! $object->_edit_link ) {
		return null;
	}

	// Trade-off: core passes the post ID to `edit_post`, but map_meta_cap() would then
	// reload each full post, one query per row. The light object goes through instead,
	// since get_post() returns it as it is. A third-party `map_meta_cap` or `user_has_cap`
	// filter that casts the argument to an int would get an object here. If that is ever
	// reported, fall back to the ID and prime the posts cache in batches (`fields => ids`
	// then _prime_post_caches()), freeing each batch once rendered.
	if ( ! current_user_can( 'edit_post', $post ) ) {
		return null;
	}

	$link = admin_url( sprintf( $object->_edit_link . '&action=edit', $post->ID ) );

	/** This filter is documented in wp-includes/link-template.php */
	$link = apply_filters( 'get_edit_post_link', $link, $post->ID, 'raw' ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- Core filter, applied as get_edit_post_link() does.

	return $link ? (string) $link : null;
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
 * "All items" entry, because it has no menu, gets no entry either. Who sees the
 * entry is up to its own capability, the post type's `edit_others_posts`.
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
			add_action(
				'load-' . $hook,
				static function () use ( $post_type ): void {
					load_reorder_page( $post_type );
				}
			);
		}
	}
}
add_action( 'admin_menu', __NAMESPACE__ . '\add_reorder_pages', REORDER_MENU_PRIORITY );

/**
 * Prepares the Pagina Ordina of a post type, before WordPress prints anything.
 *
 * Refuses a user who may not reorder the post type, then retries the
 * initialization of the ordine manuale if an earlier one failed, so the list
 * starts from the initial order.
 *
 * @param string $post_type Post type slug.
 * @return void
 */
function load_reorder_page( string $post_type ): void {
	if ( ! current_user_can_reorder( $post_type ) ) {
		wp_die( esc_html__( 'Sorry, you are not allowed to access this page.', 'simple-content-order' ), 403 );
	}

	// A no-op once the post type is in the initialized record.
	initialize_new_sortable_post_types( array( $post_type ) );

	add_action( 'admin_enqueue_scripts', __NAMESPACE__ . '\enqueue_reorder_assets' );
}

/**
 * Enqueues the Pagina Ordina assets: its stylesheet and the script that
 * reorders the rows and saves the order.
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

	wp_enqueue_script(
		REORDER_SCRIPT_HANDLE,
		plugins_url( 'assets/js/reorder.js', PLUGIN_FILE ),
		array( 'jquery', 'jquery-ui-sortable', 'wp-a11y', 'wp-i18n' ),
		VERSION,
		array( 'in_footer' => true )
	);
	wp_set_script_translations( REORDER_SCRIPT_HANDLE, 'simple-content-order', plugin_dir_path( PLUGIN_FILE ) . 'languages' );
}

/**
 * Renders the Pagina Ordina of a post type.
 *
 * Runs after load_reorder_page(), which checks access.
 *
 * @param string $post_type Post type slug.
 * @return void
 */
function render_reorder_page( string $post_type ): void {
	$title = get_reorder_page_title( $post_type );
	$list  = get_reorder_list( $post_type );
	$posts = $list['posts'];
	?>
	<div class="wrap">
		<h1 id="simple-content-order-title"><?php echo esc_html( $title ); ?></h1>

		<?php if ( ! $posts ) : ?>
			<p class="simple-content-order-empty"><?php echo esc_html( get_post_type_object( $post_type )->labels->not_found ); ?></p>
		<?php else : ?>
			<p class="description"><?php esc_html_e( 'Drag the items, or move them with the arrow buttons, into the order you want, then save it.', 'simple-content-order' ); ?></p>

			<div class="simple-content-order-layout">
				<?php // The sidebar on wide screens; below 850px, with the notice, a bar above the list. ?>
				<div class="simple-content-order-toolbar">
					<div class="simple-content-order-sidebar postbox">
						<h2 class="simple-content-order-sidebar-title"><?php echo esc_html_x( 'Order', 'title of the box holding Save order and Reset order', 'simple-content-order' ); ?></h2>
						<div class="simple-content-order-save-action">
							<button type="button" id="simple-content-order-save" class="button button-primary" disabled>
								<?php esc_html_e( 'Save order', 'simple-content-order' ); ?>
							</button>
							<span class="spinner"></span>
						</div>
						<div class="simple-content-order-reset-action">
							<?php // Starts disabled, as it does nothing without the script; the script enables it for good. ?>
							<button type="button" id="simple-content-order-reset" class="button-link" disabled>
								<?php esc_html_e( 'Reset order', 'simple-content-order' ); ?>
							</button>
						</div>
					</div>
					<div id="simple-content-order-notice" class="simple-content-order-notice notice inline" hidden><p></p></div>
				</div>

				<ol
					id="simple-content-order-list"
					class="simple-content-order-list"
					data-post-type="<?php echo esc_attr( $post_type ); ?>"
					data-nonce="<?php echo esc_attr( wp_create_nonce( get_save_order_nonce_action( $post_type ) ) ); ?>"
					data-state="<?php echo esc_attr( $list['state'] ); ?>"
					aria-labelledby="simple-content-order-title"
				>
					<?php
					foreach ( $posts as $post ) {
						render_reorder_item( $post );
					}
					?>
				</ol>
			</div>
		<?php endif; ?>
	</div>
	<?php
}

/**
 * Renders one row of the Pagina Ordina list.
 *
 * Each row is a list item carrying the post ID, so the reordering controls can
 * move rows and read the new order back from the list, and its publication
 * date (`post_date`, which initialize_manual_order() sorts by), so "Reset
 * order" can put the rows back in the initial order without asking the server.
 *
 * It takes two lines: the title with its Edit link, the ID and the status
 * first, then the move buttons. Those, named after the post, move it from the
 * keyboard too: to the top, one place up, one place down, to the bottom. They
 * show only an icon (see MOVE_ICONS), their name as a tooltip.
 *
 * The buttons start disabled, since they do nothing without the script; the
 * script enables them, all but "Move to the top" and "Move up" on the first
 * row and "Move down" and "Move to the bottom" on the last.
 *
 * @param \WP_Post $post Light post from get_manual_order_posts().
 * @return void
 */
function render_reorder_item( \WP_Post $post ): void {
	$title = get_the_title( $post );
	if ( '' === $title ) {
		$title = __( '(no title)', 'simple-content-order' );
	}

	$status = get_post_status_object( $post->post_status );
	$label  = $status ? $status->label : $post->post_status;
	$edit   = get_reorder_item_edit_link( $post );

	$moves = array(
		/* translators: %s: post title. */
		'top'    => __( 'Move “%s” to the top', 'simple-content-order' ),
		/* translators: %s: post title. */
		'up'     => __( 'Move “%s” up', 'simple-content-order' ),
		/* translators: %s: post title. */
		'down'   => __( 'Move “%s” down', 'simple-content-order' ),
		/* translators: %s: post title. */
		'bottom' => __( 'Move “%s” to the bottom', 'simple-content-order' ),
	);
	?>
	<li class="simple-content-order-item" id="simple-content-order-item-<?php echo esc_attr( (string) $post->ID ); ?>" data-date="<?php echo esc_attr( $post->post_date ); ?>" data-id="<?php echo esc_attr( (string) $post->ID ); ?>">
		<div class="simple-content-order-item-details">
			<span class="simple-content-order-item-title"><?php echo esc_html( $title ); ?></span>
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
			<span class="simple-content-order-item-id">
				<?php
				/* translators: %d: post ID. */
				echo esc_html( sprintf( __( 'ID: %d', 'simple-content-order' ), $post->ID ) );
				?>
			</span>
			<span class="simple-content-order-status simple-content-order-status-<?php echo esc_attr( sanitize_html_class( $post->post_status ) ); ?>"><?php echo esc_html( $label ); ?></span>
		</div>
		<div class="simple-content-order-item-move">
			<?php
			foreach ( $moves as $direction => $format ) :
				$name = sprintf( $format, $title );
				?>
				<button type="button" class="simple-content-order-move simple-content-order-move-<?php echo esc_attr( $direction ); ?>" title="<?php echo esc_attr( $name ); ?>" disabled>
					<svg class="simple-content-order-move-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" focusable="false"><path d="<?php echo esc_attr( MOVE_ICONS[ $direction ] ); ?>"/></svg>
					<span class="screen-reader-text"><?php echo esc_html( $name ); ?></span>
				</button>
			<?php endforeach; ?>
		</div>
	</li>
	<?php
}
