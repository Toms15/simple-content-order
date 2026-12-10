=== Sortline ===
Contributors: toms15
Tags: order, sort, custom post type, drag and drop, menu order
Requires at least: 6.5
Tested up to: 7.2
Requires PHP: 8.1
Stable tag: 1.0.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Drag and drop manual order for posts and custom post types

== Description ==

Sortline lets you decide by hand the sequence of the content of one or more post types and shows the content in that order.

Choose the sortable post types in Tools > Content Order, then open Reorder under the menu of each one, put its content in the order you want and save it. The manual order is the default order of those post types: the admin list, archives and queries that ask for no order of their own follow it, while a query that asks for another order still gets it.

= Features =

* **Reorder screen** under the menu of every sortable post type, listing its content in every status but trashed: published, scheduled, draft, pending, private.
* **Drag and drop**, or move an item with the arrow buttons: to the top, up, down, to the bottom. The buttons work from the keyboard, and screen readers hear the new position after each move.
* **Reset order** puts the content back in publication date order, newest first; like any other change, it counts once you save it.
* **Safe saves**: if someone else changed the order after you opened the screen, Sortline saves nothing and asks you to reload, instead of overwriting their work.
* **Any non-hierarchical post type**: posts and custom post types, including those shown in another plugin's menu.
* **Followed where you expect it**: the admin list, archives, taxonomy archives, the blog home and any `new WP_Query` without `orderby`. Queries that ask for another order, such as a click on a column, searches and feeds, keep it.
* **Asked for by name**: `'orderby' => 'manual'` in `WP_Query` and `get_posts()`, `?orderby=manual` in the REST API.
* **Query Loop block**: a "Manual order" toggle in the block settings.
* **New posts go first**, however they are created, without touching the order of the others.
* **Sticky posts** stay where the manual order puts them.
* **Nothing locked in**: the order is stored in each post's `menu_order`, a WordPress field. Deactivating the plugin removes nothing; deleting it removes only its settings.
* **Multisite** ready, translation ready (Italian included), no external requests and no tracking.

= Credits =

The arrow icons of the Reorder screen are from [Phosphor Icons](https://phosphoricons.com/) (version 2, bold weight), released under the [MIT license](https://github.com/phosphor-icons/core/blob/main/LICENSE): Copyright (c) 2023 Phosphor Icons.

== Installation ==

1. In Plugins > Add New, search for "Sortline", then install and activate it. Or upload the `sortline` folder to `/wp-content/plugins/` and activate it in Plugins.
2. Go to Tools > Content Order, tick the post types you want to sort and save.
3. Open Reorder under the menu of a sortable post type, arrange its content and click "Save order".

The first time a post type becomes sortable, its manual order follows the publication date, newest first, so nothing changes on the site until you reorder it.

== Frequently Asked Questions ==

= Which queries follow the manual order? =

Queries on a sortable post type that ask for no `orderby`: the admin list, archives, taxonomy archives, the blog home and any `new WP_Query` without `orderby`. Sticky posts stay where the manual order puts them. Queries that ask for a sort of their own keep it: an `orderby` in the query or the URL, a click on a column in the admin list, searches and feeds. Setting only `order`, without `orderby`, does not change this: the query follows the manual order and `order` is ignored.

= Why do get_posts(), the REST API and the Query Loop block still sort by date? =

They send `orderby=date` by default, so they ask for the date order explicitly and get it. To show content in the manual order, ask for it with `orderby=manual`, or use `new WP_Query` without `orderby`, or let the Query Loop block inherit the query from the template.

= How do I ask for the manual order explicitly? =

Pass `'orderby' => 'manual'` to `new WP_Query` or `get_posts()`, or `?orderby=manual` to the REST API (`/wp/v2/<rest_base>`). It works on sortable post types only and uses the same sequence as the Reorder screen (`menu_order` first, then newest first, then highest ID first); `order` is ignored and sticky posts stay in their place. On a post type that is not sortable the query keeps the date order, and the REST API rejects the value. In the Query Loop block, switch on "Manual order" in the block settings: the toggle shows when the block does not inherit the query and its post type is sortable. It replaces the block's "Order by" setting: picking an option there switches it off. If you make the block inherit the query, or pick a post type that is not sortable, the block goes back to the date order. If the post type stops being sortable after the block was saved, the block is left as it is: on the front end it shows the date order until the post type is sortable again, and opening it in the editor does not change it, though its editor preview lists no posts and a warning in the block settings explains why (when no post type at all is sortable, the plugin adds nothing to the editor, so there is no warning). Pick an option in "Order by" to save it with another order.

= Where do new posts go? =

At the top of the manual order of a sortable post type, whatever status they are created in (an auto-draft counts once it is first saved) and however they are created: the editors, the REST API, WP-CLI, importers, duplicates. To do so the new post gets a `menu_order` one less than the lowest of the other posts, which can be negative; the other posts are not touched, so their order stays as it is. Editing a post never moves it, unless you change its Order field (post types with page attributes). While a post is being created its Order field is ignored and the post goes first; set the Order once the post is saved (in the classic editor, after the page reloads), or use the Reorder screen. Posts of post types that are not sortable keep the `menu_order` they are created with.

= What about posts created while a post type is not sortable? =

If you take a post type out of the sortable ones, or deactivate the plugin, and create posts meanwhile, those posts go to the top of the manual order when the post type is sortable again: ticked again in the settings, or the plugin activated again with the post type still ticked. Among themselves they go newest first, then highest ID first; the other posts keep their order. They are told apart by their ID, so a post created before (a draft, say) and published meanwhile stays where it was. On a multisite network, deactivating and activating the plugin for the whole network does this on every site. A post type that has never been sortable is not concerned: when first ticked its order follows the publication date.

= What if the order changes while I am reordering? =

If, after you opened the Reorder screen, someone else saved an order, or a post of that post type was created, trashed, deleted or restored, "Save order" saves nothing and asks you to reload the page. Your unsaved arrangement stays on screen until you reload, so you can note it and redo it on the current order. Edits that leave the order alone, such as a new title or another status, don't get in the way.

= What happens to the order if I deactivate or delete the plugin? =

Deactivating removes nothing: activate the plugin again and everything is as you left it, with the posts created meanwhile at the top of the manual order. Deleting the plugin from the Plugins screen removes its settings (on a multisite network, from every site), and nothing else. The manual order stays in each post's `menu_order`, a WordPress field the plugin does not own, so the posts keep it; without the plugin, queries go back to sorting by date.

== Screenshots ==

1. The Reorder screen of a post type, with its content in every status and the "Save order" and "Reset order" sidebar.
2. Dragging an item into a new place.
3. Tools > Content Order, where you choose the sortable post types.
4. The "Manual order" toggle of the Query Loop block.

== Changelog ==

= 1.0.0 =
* Initial release.

== Upgrade Notice ==

= 1.0.0 =
Initial release.
