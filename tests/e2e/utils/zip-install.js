// @ts-check
const { execFileSync } = require( 'node:child_process' );
const path = require( 'node:path' );
const { expect } = require( '@playwright/test' );
const { wpCli } = require( './wp-cli' );

const ROOT = path.resolve( __dirname, '../../..' );
const BUILD_DIR = path.join( ROOT, 'build/simple-content-order' );
const ZIP = path.join( ROOT, 'build/simple-content-order.zip' );

// Folder the zip is installed under in wp-env, where the working copy occupies its own name
// (see the fixtures mu-plugin).
const ZIP_INSTALL_DIR = 'simple-content-order-zip-install';
const ZIP_INSTALL_OPTION = 'simple_content_order_fixtures_zip_install_dir';
const ZIP_INSTALL_ROW = `tr[data-plugin="${ ZIP_INSTALL_DIR }/simple-content-order.php"]`;

/**
 * Runs bin/build.sh with the given arguments.
 *
 * @param {string[]} args
 */
function build( args = [] ) {
	execFileSync( 'bash', [ 'bin/build.sh', ...args ], { cwd: ROOT, stdio: 'pipe' } );
}

/**
 * Removes the copy installed from the zip and leaves the working copy as the active plugin,
 * as the other suites expect. Call it before each test too, so an interrupted run can't leave
 * a folder behind that makes the next upload fail with "Destination folder already exists".
 */
function removeZipInstall() {
	wpCli( [ 'option', 'delete', ZIP_INSTALL_OPTION ] );
	try {
		wpCli( [ 'plugin', 'deactivate', ZIP_INSTALL_DIR ] );
	} catch {
		// Not installed or not active.
	}
	execFileSync( 'npx', [ 'wp-env', 'run', 'cli', 'rm', '-rf', `wp-content/plugins/${ ZIP_INSTALL_DIR }` ], {
		stdio: 'pipe',
	} );
	wpCli( [ 'plugin', 'activate', 'simple-content-order' ] );
}

/**
 * Uploads the zip built by `npm run zip` on Plugins > Add New and activates it in place of
 * the working copy, since only one copy of the plugin can be active at a time.
 *
 * @param {import('@playwright/test').Page} page
 */
async function installZipThroughAdmin( page ) {
	wpCli( [ 'plugin', 'deactivate', 'simple-content-order' ] );
	wpCli( [ 'option', 'update', ZIP_INSTALL_OPTION, ZIP_INSTALL_DIR ] );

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
