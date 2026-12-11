![Sortline](.wordpress-org/banner-1544x500.png)

# Sortline

[![CI](https://github.com/Toms15/sortline/actions/workflows/test.yml/badge.svg)](https://github.com/Toms15/sortline/actions/workflows/test.yml)
[![Licence: GPLv2 or later](https://img.shields.io/badge/licence-GPLv2%2B-blue.svg)](https://www.gnu.org/licenses/gpl-2.0.html)
![WordPress 6.5+](https://img.shields.io/badge/WordPress-6.5%2B-21759b.svg)
![PHP 8.1+](https://img.shields.io/badge/PHP-8.1%2B-777bb4.svg)
[![WordPress.org plugin version](https://img.shields.io/wordpress/plugin/v/sortline.svg)](https://wordpress.org/plugins/sortline/)
[![WordPress.org active installs](https://img.shields.io/wordpress/plugin/installs/sortline.svg)](https://wordpress.org/plugins/sortline/)
[![WordPress.org rating](https://img.shields.io/wordpress/plugin/rating/sortline.svg)](https://wordpress.org/plugins/sortline/)

Get it from the WordPress.org plugin directory: <https://wordpress.org/plugins/sortline/>

A WordPress plugin to put the content of posts and custom post types in the order you choose, by drag and drop, and show it in that order: in the admin list, on the front end, in the REST API and in the Query Loop block.

Choose the **sortable post types** in Tools > Content Order, then open **Reorder** under the menu of each one, arrange its content and save. That **manual order** becomes the default order of the post type: every query that asks for no order of its own follows it, while a query that asks for another order still gets it.

## Features

- **Reorder screen** under the menu of every sortable post type, listing its content in every status but trashed: published, scheduled, draft, pending, private.
- **Drag and drop**, or move an item with the arrow buttons (to the top, up, down, to the bottom). The buttons work from the keyboard, and screen readers hear the new position after each move.
- **Reset order** puts the content back in publication date order, newest first; like any other change, it counts once you save it.
- **Safe saves**: if someone else changed the order after you opened the screen, nothing is saved and you are asked to reload, so their work is never overwritten.
- **Any non-hierarchical post type**: posts and custom post types, including those shown in another plugin's menu.
- **Followed where you expect it**: the admin list, archives, taxonomy archives, the blog home and any `new WP_Query` without `orderby`; queries that ask for another order keep it.
- **Asked for by name**: `'orderby' => 'manual'` in `WP_Query` and `get_posts()`, or `?orderby=manual` in the REST API.
- **Query Loop block**: a "Manual order" toggle in the block settings.
- **New posts go first**, however they are created, without touching the order of the others.
- **Sticky posts** stay where the manual order puts them.
- **Nothing locked in**: the order is stored in each post's `menu_order`, a WordPress field. Deactivating the plugin removes nothing; deleting it removes only its settings.
- **Multisite** ready, translation ready (Italian included), no external requests and no tracking.

## Screenshots

![The Reorder screen](.wordpress-org/screenshot-1.png)

The Reorder screen of a post type, with its content in every status and the "Save order" and "Reset order" sidebar.

![Dragging an item](.wordpress-org/screenshot-2.png)

Dragging an item into a new place.

![The sorting settings](.wordpress-org/screenshot-3.png)

Tools > Content Order, where you choose the sortable post types.

![The Query Loop block toggle](.wordpress-org/screenshot-4.png)

The "Manual order" toggle of the Query Loop block.

## Requirements

- WordPress 6.5 or later
- PHP 8.1 or later

## Installation

1. On the Plugins > Add New Plugin screen, search for "Sortline", then install and activate it.
2. Go to Tools > Content Order, tick the post types you want to sort and save.
3. Open Reorder under the menu of a sortable post type, arrange its content and click "Save order".

To install it by hand instead, get the plugin zip: either the [WordPress.org download](https://downloads.wordpress.org/plugin/sortline.zip) or one built from a clone with `npm install && npm run zip` (it lands in `build/sortline.zip`). Then upload it on the Plugins > Add New Plugin > Upload Plugin screen and activate it.

The first time a post type becomes sortable, its manual order follows the publication date, newest first, so nothing changes on the site until you reorder it.

## Developers

This is a short tour; [`readme.txt`](readme.txt) is the full reference, FAQ included.

### Which queries follow the manual order

The manual order is the default order of a sortable post type, not a forced one. It applies to the queries on that post type that ask for no `orderby`: the admin list, archives, taxonomy archives, the blog home and any `new WP_Query` without `orderby`. Setting only `order`, without `orderby`, changes nothing: the query follows the manual order and `order` is ignored.

Queries that ask for an order of their own keep it: an `orderby` in the query or in the URL, a click on a column of the admin list, searches and feeds. That includes the consumers that send `orderby=date` by default: `get_posts()`, the REST API and a Query Loop block that does not inherit the query. They stay in date order until they ask for the manual order by name.

Sticky posts are not moved to the top on the queries that follow the manual order: they stay where the Reorder screen puts them. Queries with an explicit `orderby` keep the native sticky behaviour.

### `'orderby' => 'manual'`

Ask for the manual order by name in `WP_Query`:

```php
<?php
$query = new WP_Query(
    array(
        'post_type' => 'book',
        'orderby'   => 'manual',
    )
);
```

and in `get_posts()`:

```php
<?php
$books = get_posts(
    array(
        'post_type'   => 'book',
        'numberposts' => 10,
        'orderby'     => 'manual',
    )
);
```

`manual` uses the same sequence as the Reorder screen: `menu_order` first, then newest first, then highest ID first. `order` is ignored and sticky posts stay in their place. It also works for searches and feeds that ask for it. On a post type that is not sortable, or on a query that includes one, it has no effect and the query keeps the date order.

### REST API

The collection endpoint of a sortable post type accepts `orderby=manual`:

```
GET /wp-json/wp/v2/posts?orderby=manual
GET /wp-json/wp/v2/<rest_base>?orderby=manual
```

On a post type that is not sortable the REST API rejects the value as invalid.

### Query Loop block

In the block settings, switch on **Manual order**. The toggle shows when the block does not inherit the query and its post type is sortable, and it replaces the block's "Order by" setting: picking an option there switches it off. If the block is made to inherit the query, or its post type is changed to one that is not sortable, it goes back to the date order. A Query Loop block that inherits the query follows the template's query, so on the archive of a sortable post type it already shows the manual order.

If the post type stops being sortable after the block was saved, the block keeps its setting: on the front end it shows the date order until the post type is sortable again, and in the editor its preview lists no posts while a warning in the block settings explains why (when no post type at all is sortable, the plugin adds nothing to the editor, so there is no warning). Pick an option in "Order by" to save the block with another order.

### Where the order is stored

In each post's `menu_order`. New posts of a sortable post type get a `menu_order` one less than the lowest of the others, which can be negative, so they go first without touching the rest. The plugin never removes `menu_order`: deleting it removes only its settings.

## Contributing

Issues and pull requests are welcome on [GitHub](https://github.com/Toms15/sortline/issues). Domain terms are defined in [`GLOSSARY.md`](GLOSSARY.md), design decisions are recorded in [`docs/adr/`](docs/adr/), and every change follows [`CODING_STANDARDS.md`](CODING_STANDARDS.md).

### Development

You need Node.js 22.13 or later, Composer and Docker (for [wp-env](https://developer.wordpress.org/block-editor/reference-guides/packages/packages-env/)).

```sh
npm install          # also installs the git hooks (lefthook.yml)
composer install
npx playwright install chromium
npm run env:start    # WordPress at http://localhost:8888, with Sortline active
```

Log in at <http://localhost:8888/wp-admin/> with `admin` / `password`. Stop the environment with `npm run env:stop`.

### Checks

`npm test` runs everything CI runs: PHPCS, Plugin Check on the build, PHPUnit (single site and multisite) and Playwright. It starts wp-env if it is not running. Run it before opening a pull request: the pre-push hook runs every check but Playwright. CI runs it twice, on the latest WordPress and on the minimum in `Requires at least`; to run it on the minimum locally, start from a clean database with `WP_ENV_CORE=$(node bin/wp-min-version.mjs --core) npx wp-env clean development` (the minimum does not run on a database a newer WordPress has upgraded), then use `WP_ENV_CORE=$(node bin/wp-min-version.mjs --core) npm test`, and `npm run env:start` to go back to the latest.

After changing a translatable string, run `npm run i18n` with wp-env running; see [`CODING_STANDARDS.md`](CODING_STANDARDS.md).

### Release

The first release goes through a submission and review on WordPress.org. `npm run wporg:wizard` ([`bin/wporg-wizard.sh`](bin/wporg-wizard.sh)) walks the owner through it from a clean `main` in sync with `origin`, in eight stages: build the zip, submit it at <https://wordpress.org/plugins/developers/add/> asking for the slug `sortline`, wait for the approval, protect the release (the `wordpress-org` environment limited to the tag rule `*.*.*`, plus a tag ruleset letting only admins push `*.*.*` tags or a required reviewer on the environment), set the SVN secrets, run the dry run of the deploy, push the version tag and follow the deploy, and check the published page. It needs `gh` logged in with admin rights on the repository. Each stage can be run, skipped or repeated; the stages done are saved in `.git/wporg-wizard-state` (names and versions only), so re-running it resumes where it stopped, for instance once the approval email arrives. `bash bin/wporg-wizard.sh status` lists them and `bash bin/wporg-wizard.sh reset` forgets them. Before pushing the tag, whatever stages were skipped, it checks again that the plugin is approved, that the release is protected and that both SVN secrets are set, and that CI passed on the pull request whose merge is `main`, with exactly the files CI tested: `main` has no rule that a pull request be up to date before merging, so when the files differ it warns and asks before tagging. The SVN password is typed hidden and handed to `gh secret set` on its standard input: it is never printed or written to a file, and the wizard refuses to run under xtrace (`bash -x`), which would print it. Later releases follow the steps below, or the same wizard, which keeps the one-time stages and starts the others again for the new version.

1. Set the new version in the `Version` header and the `VERSION` constant of `sortline.php`, in the `Stable tag` of `readme.txt` and in `package.json`/`package-lock.json`.
2. Add its entry to the Changelog and the Upgrade Notice of `readme.txt`.
3. Build the distributable zip with `npm run zip` (`build/sortline.zip`): it holds only the git-tracked files `.distignore` does not exclude.
4. Merge those changes to `main`, then tag that commit on `main` with the version, without a "v", and push the tag:

   ```sh
   git tag 1.2.3
   git push origin 1.2.3
   ```

Pushing the tag runs [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml), which publishes the release to the plugin's WordPress.org SVN repository: the zip built by `npm run zip` goes to `trunk/` and `tags/<version>/`, and `.wordpress-org/` to `assets/`. Releases run one at a time and are never cancelled halfway; GitHub keeps only one pending run per concurrency group, so a tag pushed while another release waits replaces it: push one release tag at a time. Before committing to SVN the workflow stops if [`bin/require-on-main.sh`](bin/require-on-main.sh) finds the tagged commit is not on `main`, or if the version does not match, or if that version's tag already exists in SVN.

[`bin/release-check.mjs`](bin/release-check.mjs) (`node bin/release-check.mjs 1.2.3`) checks that the tag is `MAJOR.MINOR.PATCH` and matches the `Version` header and the `VERSION` constant of `sortline.php`, the `Stable tag` of `readme.txt` and an entry `= 1.2.3 =` in its Changelog. Run it before tagging; the workflow runs it on the files of the zip.

To try a release without publishing it, open Actions > Deploy to WordPress.org > Run workflow, optionally with a version: this dry run builds the zip, checks the version, prepares the SVN working copy and lists what a commit would send, and never commits. Until the plugin's SVN repository exists it prepares against an empty local one.

Publishing reads the WordPress.org SVN credentials from the secrets `SVN_USERNAME` and `SVN_PASSWORD` of a GitHub environment named `wordpress-org`, which the owner creates in the repository settings; restricting it to version tags (and who may push them) is part of that setup, not of this workflow. Only the commit step of a tag push receives them, and they never appear in the logs.

The screenshots in `.wordpress-org/` are regenerated with `npm run screenshots`.

## Licence

GPLv2 or later. See <https://www.gnu.org/licenses/gpl-2.0.html>.
