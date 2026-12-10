// @ts-check
const { execFileSync } = require( 'node:child_process' );
const path = require( 'node:path' );
const { expect } = require( '@playwright/test' );
const { restoreOption } = require( './options' );

const ROOT = path.resolve( __dirname, '../../..' );
const BUILD_DIR = path.join( ROOT, 'build/sortline' );
const ZIP = path.join( ROOT, 'build/sortline.zip' );

// Folder the zip is installed under in wp-env, where the working copy occupies its own name
// (see the fixtures mu-plugin).
const ZIP_INSTALL_DIR = 'sortline-zip-install';
const ZIP_INSTALL_OPTION = 'sortline_fixtures_zip_install_dir';
const ZIP_INSTALL_ROW = `tr[data-plugin="${ ZIP_INSTALL_DIR }/sortline.php"]`;

/**
 * Runs bin/build.sh with the given arguments.
 *
 * @param {string[]} args
 */
function build( args = [] ) {
	execFileSync( 'bash', [ 'bin/build.sh', ...args ], { cwd: ROOT, stdio: 'pipe' } );
}

/**
 * Runs a shell script in the wp-env `cli` container, where `wp` is WP-CLI.
 *
 * Activating and deactivating the plugin under test, and removing a plugin folder,
 * stay with WP-CLI: done from a web request, the plugin being switched would already
 * be loaded in that request. Each caller does all its steps in one container run.
 *
 * @param {string} script Shell commands.
 */
function cliScript( script ) {
	execFileSync( 'npx', [ 'wp-env', 'run', 'cli', 'sh', '-c', script ], { stdio: 'pipe' } );
}

/**
 * Removes the copy installed from the zip and leaves the working copy as the active plugin,
 * as the other suites expect. Call it before each test too, so an interrupted run can't leave
 * a folder behind that makes the next upload fail with "Destination folder already exists".
 *
 * @return {Promise<void>}
 */
async function removeZipInstall() {
	await restoreOption( ZIP_INSTALL_OPTION, null );
	// Deactivating fails when the copy is not installed or not active: that is fine.
	cliScript(
		`wp plugin deactivate ${ ZIP_INSTALL_DIR } >/dev/null 2>&1; rm -rf wp-content/plugins/${ ZIP_INSTALL_DIR } && wp plugin activate sortline`
	);
}

/**
 * Uploads the zip built by `npm run zip` on Plugins > Add New and activates it in place of
 * the working copy, since only one copy of the plugin can be active at a time.
 *
 * @param {import('@playwright/test').Page} page
 */
async function installZipThroughAdmin( page ) {
	cliScript( 'wp plugin deactivate sortline' );
	await restoreOption( ZIP_INSTALL_OPTION, ZIP_INSTALL_DIR );

	await page.goto( '/wp-admin/plugin-install.php' );
	await page.locator( '.upload-view-toggle' ).click();
	await page.locator( '#pluginzip' ).setInputFiles( ZIP );
	await page.locator( '#install-plugin-submit' ).click();

	await expect( page.locator( '.wrap' ) ).toContainText( 'Plugin installed successfully.' );
	await page.getByRole( 'link', { name: 'Activate Plugin' } ).click();
	await expect( page.locator( '#message' ) ).toContainText( 'Plugin activated.' );
}

module.exports = {
	BUILD_DIR,
	ROOT,
	ZIP,
	ZIP_INSTALL_DIR,
	ZIP_INSTALL_OPTION,
	ZIP_INSTALL_ROW,
	build,
	installZipThroughAdmin,
	removeZipInstall,
};
