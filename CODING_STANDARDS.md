# Coding standards

Rules that every change to Sortline must follow. Reviewers apply them to every PR; anything that breaks one is a **BLOCKER** unless noted otherwise.

## Tooling is the floor

- `npm test` must pass: PHPCS with the WordPress Coding Standards (`phpcs.xml.dist`), Plugin Check, PHPUnit and Playwright.
- `phpcs:ignore` / `phpcs:disable` only for a single named sniff, with a `--` reason on the same line. Never disable a whole standard.
- Plugin Check runs on what ships: `npm run build` copies the git-tracked files minus `.distignore` into `build/sortline/`, and Plugin Check checks that folder. A new development-only file or folder goes into `.distignore`, never into the distributed plugin.

## Local hooks

`npm install` / `npm ci` installs git hooks with [Lefthook](https://lefthook.dev) (`lefthook.yml`, through the `prepare` script):

- **pre-commit** runs PHPCS on the staged PHP files only; a commit with no PHP file staged runs no check.
- **pre-push** runs PHPCS, Plugin Check and PHPUnit (single site and multisite), starting wp-env first if it is not running; it leaves wp-env running, so stop it with `npm run env:stop` when done. Playwright does not run here: run the full `npm test` locally before opening a PR.
- Personal overrides go in `lefthook-local.yml`, which git ignores.
- Skip them for a single command with `LEFTHOOK=0` (e.g. `LEFTHOOK=0 git push`) or `--no-verify`. CI sets `LEFTHOOK=0`, so they never run there.

## CI

`.github/workflows/test.yml` runs `npm test` on every pull request, cancelling a run its PR's next push supersedes. It does not run on pushes to `main`, which would repeat the PR's run, so it is the last check before `main`. No path is skipped, documentation included: the suite reads every tracked file (`readme.txt` through Plugin Check and PHPUnit, every file through `tests/e2e/build.spec.js`).

## PHP

- Target PHP 8.1 and WordPress 6.5: no APIs newer than either (`PHPCompatibilityWP` and `minimum_wp_version` enforce this).
- Every PHP file that ships starts with `if ( ! defined( 'ABSPATH' ) ) { exit; }`.
- Use type declarations for parameters and return values where WordPress callbacks allow it.

## Unique prefix

Everything global carries the plugin's prefix, so it can't clash with core or other plugins:

| What | Prefix | Example |
| --- | --- | --- |
| Namespaces and classes | `Sortline` | `Sortline\Settings` |
| Functions outside a namespace, global variables | `sortline_` | `$sortline_tests_dir` |
| Constants outside a namespace | `SORTLINE_` | `SORTLINE_VERSION` |
| Options, transients, user/post meta | `sortline_` | `sortline_post_types` |
| Hooks the plugin fires | `sortline_` | `sortline_saved` |
| Script and style handles, nonce actions, AJAX/REST names | `sortline` | `sortline-sort` |
| CSS classes and HTML ids | `sortline-` | `sortline-list` |

PHP code lives in the `Sortline` namespace.

## Security

- **Escape late**: escape every value at the point of output with the function matching its context (`esc_html()`, `esc_attr()`, `esc_url()`, `wp_kses_post()`, `esc_js()`…), including translated strings (`esc_html__()`, `esc_attr_e()`…).
- **Sanitize early**: read request data only through `wp_unslash()` and a sanitizer (`sanitize_key()`, `absint()`, `sanitize_text_field()`…); validate against an allow-list where possible (e.g. registered post types).
- **Nonces**: every state-changing request (form, AJAX, REST) verifies a nonce with `check_admin_referer()`, `check_ajax_referer()` or the REST nonce.
- **Capabilities**: every screen and every state-changing request checks the capability the spec requires (`manage_options` for the Impostazioni di ordinamento screen, the post type's `edit_others_posts` for the Pagina Ordina) on the server, not only in the UI.
- **Database**: use the WordPress APIs; when raw SQL is unavoidable, always go through `$wpdb->prepare()`.

## Internationalization

- Source strings are in English, text domain `sortline`, translatable with the WordPress i18n functions; add a `translators:` comment for every placeholder.
- JavaScript strings go through `wp.i18n` with `wp_set_script_translations()`.
- The language files in `languages/` are generated, never edited by hand except for the translations in the `.po` files. After adding, changing or removing a string, run `npm run i18n` (wp-env must be running): it regenerates `sortline.pot`, updates every `.po` from it, and rebuilds the `.mo` and the JavaScript JSON files. With no string changed it leaves the files as they were. It skips the paths `.distignore` lists, so whatever does not ship is not translated. Translate the new strings in each `.po` (the it_IT one following `GLOSSARY.md`), then run `npm run i18n` again. The tests fail while the `.pot` misses a string or the it_IT translation is incomplete.

## JavaScript and CSS

- No external JavaScript dependencies and no build step: plain JavaScript and CSS shipped as written, using only libraries bundled with WordPress (`jquery`, `jquery-ui-sortable`, `wp-a11y`, `wp-i18n`…) declared as script dependencies.
- No CDN or remote assets.
- Enqueue assets only on the plugin's own screens, with the plugin version as the asset version.
  - Exception: block editor extensions (e.g. the Query Loop toggle) load on `enqueue_block_editor_assets`, since the editor is where they apply, and only when they can apply (e.g. at least one post type ordinabile).
- Accessibility: every interaction is keyboard-operable and announced with `wp.a11y.speak()` where the spec asks for it.

## Data

- `menu_order` is the only place the manual order is stored; disabling a post type ordinabile or uninstalling the plugin never touches it.
- Uninstall removes only the plugin's own options.

## Tests

- Every acceptance criterion has a test at an agreed seam: PHPUnit (integration, on wp-env) on the public PHP API, or Playwright in the browser.
- Tests leave the environment as they found it.

## Code origin

- Original code only: never copy code from other plugins with similar features.
