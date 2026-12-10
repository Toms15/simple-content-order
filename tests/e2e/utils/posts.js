// @ts-check
const { runFixture, runFixtures } = require( './fixtures' );

/**
 * Writes the menu_order of a post straight to the database, as the Pagina Ordina saves it.
 *
 * @param {number} id    Post ID.
 * @param {number} order menu_order.
 * @return {Promise<void>}
 */
async function setMenuOrder( id, order ) {
	await restoreMenuOrders( { [ id ]: order } );
}

/**
 * Turns post fields into a create_post operation.
 *
 * @param {string}                        postType Post type slug.
 * @param {Record<string, string|number>} fields   Post fields, e.g. post_title.
 * @return {{ op: string } & Record<string, any>}
 */
function createPostOperation( postType, fields ) {
	const { menu_order: menuOrder, ...rest } = fields;
	return { op: 'create_post', post_type: postType, fields: rest, ...( menuOrder === undefined ? {} : { menu_order: Number( menuOrder ) } ) };
}

/**
 * Creates a post.
 *
 * A new post of a post type ordinabile goes to the top of the ordine manuale, so
 * a `menu_order` among the fields is written after the post is created.
 *
 * @param {string}                        postType Post type slug.
 * @param {Record<string, string|number>} fields   Post fields, e.g. post_title.
 * @return {Promise<number>} Post ID.
 */
async function createPost( postType, fields ) {
	return ( await createPosts( postType, [ fields ] ) )[ 0 ];
}

/**
 * Creates several posts in one request, one after the other, as createPost() does.
 *
 * @param {string}                          postType Post type slug.
 * @param {Record<string, string|number>[]} list     Fields of each post.
 * @return {Promise<number[]>} Post IDs, in the order given.
 */
function createPosts( postType, list ) {
	return runFixtures( list.map( ( fields ) => createPostOperation( postType, fields ) ) );
}

/**
 * Deletes posts for good.
 *
 * @param {number[]} ids
 * @return {Promise<void>}
 */
async function deletePosts( ids ) {
	if ( ids.length ) {
		await runFixtures( [ deletePostsOperation( ids ) ] );
	}
}

/**
 * Turns posts to delete into an operation, to run with others in one runFixtures() request.
 *
 * @param {number[]} ids
 * @return {{ op: string } & Record<string, any>}
 */
function deletePostsOperation( ids ) {
	return { op: 'delete_posts', ids };
}

/**
 * Reads the stored menu_order of every post of a post type.
 *
 * @param {string} postType Post type slug.
 * @return {Promise<Record<string, number>>} menu_order keyed by post ID.
 */
function readMenuOrders( postType ) {
	return runFixture( 'read_menu_orders', { post_type: postType } );
}

/**
 * Turns readMenuOrders() into an operation, to run with others in one runFixtures() request.
 *
 * @param {string} postType Post type slug.
 * @return {{ op: string } & Record<string, any>}
 */
function readMenuOrdersOperation( postType ) {
	return { op: 'read_menu_orders', post_type: postType };
}

/**
 * Puts back the menu_order read with readMenuOrders(), for the posts that still exist.
 *
 * @param {Record<string, number>} orders menu_order keyed by post ID.
 * @return {Promise<void>}
 */
async function restoreMenuOrders( orders ) {
	if ( Object.keys( orders ).length ) {
		await runFixtures( [ restoreMenuOrdersOperation( orders ) ] );
	}
}

/**
 * Turns the menu_order to put back into an operation, to run with others in one runFixtures() request.
 *
 * @param {Record<string, number>} orders menu_order keyed by post ID.
 * @return {{ op: string } & Record<string, any>}
 */
function restoreMenuOrdersOperation( orders ) {
	return { op: 'set_menu_orders', orders };
}

/**
 * Reads a field of a post, e.g. post_status.
 *
 * @param {number} id    Post ID.
 * @param {string} field Field name.
 * @return {Promise<any>}
 */
function postField( id, field ) {
	return runFixture( 'get_post_field', { id, field } );
}

/**
 * Updates fields of a post through wp_update_post().
 *
 * @param {number}                        id     Post ID.
 * @param {Record<string, string|number>} fields Post fields.
 * @return {Promise<void>}
 */
async function updatePost( id, fields ) {
	await runFixture( 'update_post', { id, fields } );
}

module.exports = {
	createPost,
	createPostOperation,
	createPosts,
	deletePosts,
	deletePostsOperation,
	postField,
	readMenuOrders,
	readMenuOrdersOperation,
	restoreMenuOrders,
	restoreMenuOrdersOperation,
	setMenuOrder,
	updatePost,
};
