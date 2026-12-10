// @ts-check
const { execFileSync, spawnSync } = require( 'node:child_process' );
const fs = require( 'node:fs' );
const os = require( 'node:os' );
const path = require( 'node:path' );
const { parse } = require( 'yaml' );
const { test, expect } = require( '@playwright/test' );

/**
 * The WordPress.org release: the tag/version check (bin/release-check.mjs), the
 * SVN publishing script (bin/wporg-svn.sh, run against a local SVN repository
 * standing in for plugins.svn.wordpress.org), the main-branch check
 * (bin/require-on-main.sh) and the deploy workflow that ties them together.
 * These check files and scripts, not a browser.
 */
const ROOT = path.resolve( __dirname, '../..' );
const RELEASE_CHECK = path.join( ROOT, 'bin/release-check.mjs' );
const WPORG_SVN = path.join( ROOT, 'bin/wporg-svn.sh' );
const REQUIRE_ON_MAIN = path.join( ROOT, 'bin/require-on-main.sh' );
const ZIP = path.join( ROOT, 'build/sortline.zip' );
const MAIN_FILE = fs.readFileSync( path.join( ROOT, 'sortline.php' ), 'utf8' );
const README = fs.readFileSync( path.join( ROOT, 'readme.txt' ), 'utf8' );
const VERSION = /** @type {RegExpMatchArray} */ ( MAIN_FILE.match( /^[\s*]*Version:[ \t]*(\S+)/m ) )[ 1 ];

/**
 * Escapes a string for use in a regular expression.
 *
 * @param {string} text
 * @return {string}
 */
function escape( text ) {
	return text.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' );
}

/**
 * Runs a command and returns its exit status and output, without throwing.
 *
 * @param {string}                 command Program.
 * @param {string[]}               args    Arguments.
 * @param {Record<string, string>} env     Extra environment variables.
 * @param {string}                 cwd     Working directory.
 * @return {{status: number|null, output: string}}
 */
function run( command, args, env = {}, cwd = ROOT ) {
	// GITHUB_ACTIONS would turn error lines into annotations: keep them plain.
	const base = { ...process.env };
	delete base.GITHUB_ACTIONS;
	delete base.SVN_USERNAME;
	delete base.SVN_PASSWORD;
	const result = spawnSync( command, args, { cwd, encoding: 'utf8', env: { ...base, ...env } } );
	return { status: result.status, output: `${ result.stdout }${ result.stderr }` };
}

test.describe( 'release check', () => {
	/** @type {string} */
	let fixture;

	/**
	 * Writes a plugin root with the main file and readme.txt, each optionally edited.
	 *
	 * @param {(text: string) => string} editMain   Change to the main plugin file.
	 * @param {(text: string) => string} editReadme Change to readme.txt.
	 * @return {string} The root.
	 */
	function pluginRoot( editMain = ( text ) => text, editReadme = ( text ) => text ) {
		fs.rmSync( fixture, { recursive: true, force: true } );
		fs.mkdirSync( fixture );
		fs.writeFileSync( path.join( fixture, 'sortline.php' ), editMain( MAIN_FILE ) );
		fs.writeFileSync( path.join( fixture, 'readme.txt' ), editReadme( README ) );
		return fixture;
	}

	test.beforeAll( () => {
		fixture = path.join( fs.mkdtempSync( path.join( os.tmpdir(), 'sortline-release-check-' ) ), 'plugin' );
	} );

	test.afterAll( () => {
		fs.rmSync( path.dirname( fixture ), { recursive: true, force: true } );
	} );

	test( 'passes when the tag matches the Version header, the VERSION constant, the Stable tag and a Changelog entry', () => {
		expect( README ).toMatch( new RegExp( `^Stable tag: ${ escape( VERSION ) }$`, 'm' ) );
		expect( MAIN_FILE ).toMatch( new RegExp( `^const VERSION\\s*= '${ escape( VERSION ) }';$`, 'm' ) );
		const result = run( 'node', [ RELEASE_CHECK, VERSION ] );
		expect( result.output ).toContain( `Tag ${ VERSION } matches` );
		expect( result.status ).toBe( 0 );
	} );

	test( 'fails, naming each place, for a tag other than the plugin version', () => {
		const result = run( 'node', [ RELEASE_CHECK, '9.9.9' ] );
		expect( result.status ).toBe( 1 );
		expect( result.output ).toContain( `Tag "9.9.9" does not match the Version header of sortline.php: "${ VERSION }".` );
		expect( result.output ).toContain( `Tag "9.9.9" does not match the VERSION constant of sortline.php: "${ VERSION }".` );
		expect( result.output ).toContain( `Tag "9.9.9" does not match the Stable tag of readme.txt: "${ VERSION }".` );
		expect( result.output ).toContain( 'Tag "9.9.9" has no entry in the Changelog of readme.txt ("= 9.9.9 =").' );
	} );

	test( 'fails when only the readme Stable tag lags behind', () => {
		const dir = pluginRoot( undefined, ( text ) => text.replace( /^Stable tag: .*$/m, 'Stable tag: 0.9.0' ) );
		const result = run( 'node', [ RELEASE_CHECK, `--root=${ dir }`, VERSION ] );
		expect( result.status ).toBe( 1 );
		expect( result.output ).toContain( `Tag "${ VERSION }" does not match the Stable tag of readme.txt: "0.9.0".` );
		expect( result.output ).not.toContain( 'of sortline.php:' );
		expect( result.output ).not.toContain( 'no entry in the Changelog' );
	} );

	test( 'fails when only the Version header lags behind', () => {
		const dir = pluginRoot( ( text ) => text.replace( /^( \* Version:\s+).*$/m, '$10.9.0' ) );
		const result = run( 'node', [ RELEASE_CHECK, `--root=${ dir }`, VERSION ] );
		expect( result.status ).toBe( 1 );
		expect( result.output ).toContain( `Tag "${ VERSION }" does not match the Version header of sortline.php: "0.9.0".` );
		expect( result.output ).not.toContain( 'readme.txt:' );
	} );

	test( 'fails when only the VERSION constant lags behind', () => {
		const dir = pluginRoot( ( text ) => text.replace( /^const VERSION(\s*)= '.*';$/m, "const VERSION$1= '0.9.0';" ) );
		const result = run( 'node', [ RELEASE_CHECK, `--root=${ dir }`, VERSION ] );
		expect( result.status ).toBe( 1 );
		expect( result.output ).toContain( `Tag "${ VERSION }" does not match the VERSION constant of sortline.php: "0.9.0".` );
	} );

	test( 'fails when the Changelog has no entry for the version', () => {
		const dir = pluginRoot( undefined, ( text ) => text.replace( /(== Changelog ==\s*\n\s*)= [^=\n]+ =/, '$1= 0.9.0 =' ) );
		const result = run( 'node', [ RELEASE_CHECK, `--root=${ dir }`, VERSION ] );
		expect( result.status ).toBe( 1 );
		expect( result.output ).toContain( `Tag "${ VERSION }" has no entry in the Changelog of readme.txt ("= ${ VERSION } =").` );
	} );

	test( 'does not take an Upgrade Notice entry for a Changelog entry', () => {
		// The Upgrade Notice still has "= <version> =": only the Changelog counts.
		const dir = pluginRoot( undefined, ( text ) => text.replace( /(== Changelog ==\s*\n\s*)= [^=\n]+ =/, '$1= 0.9.0 =' ) );
		expect( fs.readFileSync( path.join( dir, 'readme.txt' ), 'utf8' ) ).toMatch( new RegExp( `== Upgrade Notice ==\\s*\\n\\s*= ${ escape( VERSION ) } =` ) );
		expect( run( 'node', [ RELEASE_CHECK, `--root=${ dir }`, VERSION ] ).status ).toBe( 1 );
	} );

	test( 'fails when the Stable tag or the Changelog is missing', () => {
		const dir = pluginRoot( undefined, ( text ) => text.replace( /^Stable tag: .*\n/m, '' ).replace( /== Changelog ==[\s\S]*?(?=== Upgrade Notice ==)/, '' ) );
		const result = run( 'node', [ RELEASE_CHECK, `--root=${ dir }`, VERSION ] );
		expect( result.status ).toBe( 1 );
		expect( result.output ).toContain( 'Could not find the Stable tag of readme.txt.' );
		expect( result.output ).toContain( 'Could not find the Changelog of readme.txt.' );
	} );

	test( 'rejects tags that are not MAJOR.MINOR.PATCH', () => {
		for ( const tag of [ `v${ VERSION }`, '1.0', '1.0.0-beta' ] ) {
			const dir = pluginRoot( ( text ) => text.replaceAll( VERSION, tag ), ( text ) => text.replaceAll( VERSION, tag ) );
			const result = run( 'node', [ RELEASE_CHECK, `--root=${ dir }`, tag ] );
			expect( result.status, tag ).toBe( 1 );
			expect( result.output ).toContain( `Tag "${ tag }" is not a version tag` );
		}
	} );
} );

/**
 * Files of a directory tree, relative to it, sorted; `.svn` folders skipped.
 *
 * @param {string} dir
 * @return {string[]}
 */
function filesIn( dir ) {
	return fs
		.readdirSync( dir, { recursive: true, withFileTypes: true } )
		.filter( ( entry ) => entry.isFile() )
		.map( ( entry ) => path.relative( dir, path.join( entry.parentPath, entry.name ) ) )
		.filter( ( file ) => ! file.split( path.sep ).includes( '.svn' ) )
		.sort();
}

/**
 * Files under a path of an SVN repository, relative to it, sorted.
 *
 * @param {string} url
 * @return {string[]}
 */
function svnFiles( url ) {
	return execFileSync( 'svn', [ 'list', '--recursive', url ], { encoding: 'utf8' } )
		.split( '\n' )
		.filter( ( line ) => line && ! line.endsWith( '/' ) )
		.sort();
}

const HAS_SVN = spawnSync( 'svn', [ '--version', '--quiet' ] ).status === 0 && spawnSync( 'svnadmin', [ '--version', '--quiet' ] ).status === 0;

test.describe( 'publishing to the WordPress.org SVN repository', () => {
	// CI installs Subversion; locally a missing svn skips these.
	test.skip( ! HAS_SVN && ! process.env.CI, 'Subversion (svn, svnadmin) is not installed.' );

	const username = 'deploy-user-5d2a';
	const password = 'deploy-password-8e3c1f';
	const credentials = { SVN_USERNAME: username, SVN_PASSWORD: password };
	/** @type {string} */
	let work;
	/** @type {string} */
	let repo;
	/** @type {string[]} */
	let distributable;

	test.beforeAll( () => {
		execFileSync( 'bash', [ 'bin/build.sh', '--zip' ], { cwd: ROOT, stdio: 'ignore' } );
		distributable = execFileSync( 'unzip', [ '-Z1', ZIP ], { encoding: 'utf8' } )
			.split( '\n' )
			.filter( ( line ) => line && ! line.endsWith( '/' ) )
			.map( ( line ) => line.replace( /^sortline\//, '' ) )
			.sort();

		// A repository as WordPress.org sets it up, after an earlier release that
		// shipped a file and a screenshot this release no longer has, and a
		// readme.txt that was executable then.
		work = fs.mkdtempSync( path.join( os.tmpdir(), 'sortline-wporg-svn-' ) );
		repo = `file://${ path.join( work, 'repo' ) }`;
		execFileSync( 'svnadmin', [ 'create', path.join( work, 'repo' ) ] );
		execFileSync( 'svn', [ 'mkdir', '--quiet', '--message', 'Set up', `${ repo }/trunk`, `${ repo }/tags`, `${ repo }/assets` ] );
		const seed = path.join( work, 'seed' );
		execFileSync( 'svn', [ 'checkout', '--quiet', repo, seed ] );
		fs.writeFileSync( path.join( seed, 'trunk/removed-in-this-release.php' ), '<?php\n' );
		fs.writeFileSync( path.join( seed, 'trunk/readme.txt' ), 'Earlier readme\n', { mode: 0o755 } );
		fs.copyFileSync( path.join( ROOT, '.wordpress-org/icon-128x128.png' ), path.join( seed, 'assets/screenshot-99.png' ) );
		execFileSync( 'svn', [ 'add', '--quiet', path.join( seed, 'trunk/removed-in-this-release.php' ), path.join( seed, 'trunk/readme.txt' ), path.join( seed, 'assets/screenshot-99.png' ) ] );
		execFileSync( 'svn', [ 'propset', '--quiet', 'svn:executable', '*', path.join( seed, 'trunk/readme.txt' ) ] );
		execFileSync( 'svn', [ 'commit', '--quiet', '--message', 'Earlier release', seed ] );
	} );

	test.afterAll( () => {
		if ( work ) {
			fs.rmSync( work, { recursive: true, force: true } );
		}
	} );

	test( 'a dry run lists what would go to trunk, the tag and assets, and commits nothing', () => {
		const before = svnFiles( repo );
		const result = run( 'bash', [ WPORG_SVN, 'prepare', ZIP, repo, VERSION, path.join( work, 'dry-run' ) ] );
		expect( result.output ).toContain( `Prepared release ${ VERSION }` );
		expect( result.status ).toBe( 0 );

		expect( result.output ).toMatch( /^A\s+.*trunk\/sortline\.php$/m );
		expect( result.output ).toMatch( /^D\s+.*trunk\/removed-in-this-release\.php$/m );
		expect( result.output ).toMatch( /^D\s+.*assets\/screenshot-99\.png$/m );
		expect( result.output ).toMatch( new RegExp( `^A\\s+\\+?\\s*tags/${ escape( VERSION ) }$`, 'm' ) );
		for ( const file of [ ...distributable, ...filesIn( path.join( ROOT, '.wordpress-org' ) ) ] ) {
			expect( result.output ).toMatch( new RegExp( `^${ escape( file ) }$`, 'm' ) );
		}

		expect( filesIn( path.join( work, 'dry-run/trunk' ) ) ).toEqual( distributable );
		expect( filesIn( path.join( work, 'dry-run/tags', VERSION ) ) ).toEqual( distributable );
		expect( svnFiles( repo ) ).toEqual( before );
	} );

	test( 'a dry run works before the plugin has an SVN repository, against an empty local one', () => {
		const local = run( 'bash', [ WPORG_SVN, 'local-repo', path.join( work, 'empty-repo' ) ] );
		expect( local.status, local.output ).toBe( 0 );
		const url = local.output.trim().split( '\n' ).pop() ?? '';
		expect( url ).toBe( `file://${ path.join( work, 'empty-repo' ) }` );
		expect( execFileSync( 'svn', [ 'list', url ], { encoding: 'utf8' } ).split( '\n' ).filter( Boolean ).sort() ).toEqual( [ 'assets/', 'tags/', 'trunk/' ] );

		const result = run( 'bash', [ WPORG_SVN, 'prepare', ZIP, url, VERSION, path.join( work, 'dry-run-empty' ) ] );
		expect( result.status, result.output ).toBe( 0 );
		expect( filesIn( path.join( work, 'dry-run-empty/tags', VERSION ) ) ).toEqual( distributable );
		expect( svnFiles( url ) ).toEqual( [] );
	} );

	test( 'deploys exactly the distributable zip to trunk and the tag, and .wordpress-org to assets', () => {
		const prepared = run( 'bash', [ WPORG_SVN, 'prepare', ZIP, repo, VERSION, path.join( work, 'release' ) ] );
		expect( prepared.status, prepared.output ).toBe( 0 );
		const committed = run( 'bash', [ WPORG_SVN, 'commit', path.join( work, 'release' ), VERSION ], credentials );
		expect( committed.status, committed.output ).toBe( 0 );

		expect( svnFiles( `${ repo }/trunk` ) ).toEqual( distributable );
		expect( svnFiles( `${ repo }/tags/${ VERSION }` ) ).toEqual( distributable );
		expect( svnFiles( `${ repo }/assets` ) ).toEqual( filesIn( path.join( ROOT, '.wordpress-org' ) ) );
		for ( const file of distributable ) {
			expect( execFileSync( 'svn', [ 'cat', `${ repo }/tags/${ VERSION }/${ file }` ] ).equals( fs.readFileSync( path.join( ROOT, 'build/sortline', file ) ) ), file ).toBe( true );
		}

		// Every image in assets/ is served with its type, so WordPress.org shows it.
		/** @type {Record<string, string>} */
		const types = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml' };
		const images = filesIn( path.join( ROOT, '.wordpress-org' ) );
		expect( images ).toContain( 'icon-256x256.png' );
		for ( const file of images ) {
			const mimeType = execFileSync( 'svn', [ 'propget', 'svn:mime-type', `${ repo }/assets/${ file }` ], { encoding: 'utf8' } ).trim();
			expect( mimeType, file ).toBe( types[ file.split( '.' ).pop()?.toLowerCase() ?? '' ] );
		}
		expect( prepared.output ).not.toContain( 'binary mime-type' );

		// readme.txt is no longer executable, in trunk or the tag.
		for ( const where of [ 'trunk', `tags/${ VERSION }` ] ) {
			expect( execFileSync( 'svn', [ 'proplist', `${ repo }/${ where }/readme.txt` ], { encoding: 'utf8' } ), where ).not.toContain( 'svn:executable' );
		}

		for ( const output of [ prepared.output, committed.output ] ) {
			expect( output ).not.toContain( password );
			expect( output ).not.toContain( username );
		}
	} );

	test( 'refuses to overwrite a tag that already exists', () => {
		// The previous test releases this version; on a retry of this test alone,
		// release it here.
		if ( ! svnFiles( `${ repo }/tags` ).some( ( file ) => file.startsWith( `${ VERSION }/` ) ) ) {
			expect( run( 'bash', [ WPORG_SVN, 'prepare', ZIP, repo, VERSION, path.join( work, 'first' ) ] ).status ).toBe( 0 );
			expect( run( 'bash', [ WPORG_SVN, 'commit', path.join( work, 'first' ), VERSION ], credentials ).status ).toBe( 0 );
		}
		const result = run( 'bash', [ WPORG_SVN, 'prepare', ZIP, repo, VERSION, path.join( work, 'again' ) ] );
		expect( result.status ).toBe( 1 );
		expect( result.output ).toContain( `Tag ${ VERSION } already exists` );
	} );

	test( 'stops before touching SVN when the version does not match the distributable', () => {
		const result = run( 'bash', [ WPORG_SVN, 'prepare', ZIP, repo, '9.9.9', path.join( work, 'mismatch' ) ] );
		expect( result.status ).toBe( 1 );
		expect( result.output ).toContain( 'Tag "9.9.9" does not match the Version header of sortline.php' );
		expect( fs.existsSync( path.join( work, 'mismatch' ) ) ).toBe( false );
	} );

	test( 'refuses to commit without credentials, and prints none', () => {
		for ( const env of [ {}, { SVN_USERNAME: username }, { SVN_PASSWORD: password } ] ) {
			const result = run( 'bash', [ WPORG_SVN, 'commit', path.join( work, 'dry-run' ), VERSION ], env );
			expect( result.status ).toBe( 1 );
			expect( result.output ).toMatch( /SVN_(USERNAME|PASSWORD) is not set/ );
			expect( result.output ).not.toContain( password );
		}
	} );
} );

test.describe( 'releasing only commits on main', () => {
	/** @type {string} */
	let clone;

	/**
	 * Runs git in the clone.
	 *
	 * @param {...string} args
	 * @return {string}
	 */
	function git( ...args ) {
		return execFileSync( 'git', [ '-C', clone, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args ], { encoding: 'utf8' } ).trim();
	}

	/**
	 * Runs the script in the clone.
	 *
	 * @param {...string} args
	 */
	function check( ...args ) {
		return run( 'bash', [ REQUIRE_ON_MAIN, ...args ], {}, clone );
	}

	test.beforeAll( () => {
		// A clone whose origin/main has two commits, and a branch off it with one
		// more that never reached main.
		clone = fs.mkdtempSync( path.join( os.tmpdir(), 'sortline-require-on-main-' ) );
		git( 'init', '--quiet', '--initial-branch=main' );
		git( 'commit', '--quiet', '--allow-empty', '--message', 'First' );
		git( 'tag', '1.0.0' );
		git( 'commit', '--quiet', '--allow-empty', '--message', 'Second' );
		git( 'update-ref', 'refs/remotes/origin/main', 'main' );
		git( 'checkout', '--quiet', '-b', 'feature' );
		git( 'commit', '--quiet', '--allow-empty', '--message', 'Not merged' );
		git( 'tag', '--annotate', '--message', 'Release', '1.0.1' );
	} );

	test.afterAll( () => {
		if ( clone ) {
			fs.rmSync( clone, { recursive: true, force: true } );
		}
	} );

	test( 'passes for a tagged commit on main, and for the tip of main', () => {
		for ( const target of [ '1.0.0', git( 'rev-parse', 'main' ) ] ) {
			const result = check( target, 'origin/main' );
			expect( result.output, target ).toContain( 'is on origin/main.' );
			expect( result.status, target ).toBe( 0 );
		}
	} );

	test( 'fails, naming the commit, for a tag on a commit that is not on main', () => {
		const result = check( '1.0.1' );
		expect( result.status ).toBe( 1 );
		expect( result.output ).toContain( `Commit ${ git( 'rev-parse', '1.0.1^{commit}' ) } is not on origin/main: tag a commit that was merged to main.` );
	} );

	test( 'fails clearly when main or the commit is missing', () => {
		const noMain = check( '1.0.0', 'origin/missing' );
		expect( noMain.status ).toBe( 1 );
		expect( noMain.output ).toContain( 'Cannot find origin/missing: fetch the full history' );
		const noCommit = check( '9.9.9' );
		expect( noCommit.status ).toBe( 1 );
		expect( noCommit.output ).toContain( 'Cannot find the commit 9.9.9.' );
	} );
} );

test.describe( 'deploy workflow', () => {
	/** @typedef {{name?: string, uses?: string, run?: string, shell?: string, if?: string, env?: Record<string, string>, with?: Record<string, unknown>}} Step */
	const source = fs.readFileSync( path.join( ROOT, '.github/workflows/deploy.yml' ), 'utf8' );
	const workflow = parse( source );
	/** @type {{env?: Record<string, string>, environment?: string, steps: Step[]}[]} */
	const jobs = Object.values( workflow.jobs );
	const steps = jobs.flatMap( ( job ) => job.steps );

	test( 'runs on version tags without a "v", and by hand as a dry run, only', () => {
		expect( Object.keys( workflow.on ).sort() ).toEqual( [ 'push', 'workflow_dispatch' ] );
		expect( workflow.on.push ).toEqual( { tags: [ '[0-9]+.[0-9]+.[0-9]+' ] } );
	} );

	test( 'commits only on a tag push, in the one step that gets the SVN secrets', () => {
		const withSecrets = steps.filter( ( step ) => JSON.stringify( step ).includes( 'secrets.' ) );
		expect( withSecrets.map( ( step ) => step.name ) ).toEqual( [ 'Commit to WordPress.org' ] );
		const [ commit ] = withSecrets;
		expect( commit.if ).toBe( "github.event_name == 'push' && startsWith(github.ref, 'refs/tags/')" );
		expect( commit.env ).toMatchObject( { SVN_USERNAME: '${{ secrets.SVN_USERNAME }}', SVN_PASSWORD: '${{ secrets.SVN_PASSWORD }}' } );
		expect( commit.run ).not.toMatch( /\$\{\{|SVN_PASSWORD|SVN_USERNAME|set -x/ );
		expect( steps.filter( ( step ) => step.run?.includes( 'wporg-svn.sh commit' ) ) ).toEqual( [ commit ] );
		expect( source.match( /secrets\./g ) ).toHaveLength( 2 );
	} );

	test( 'runs a tag push, and only a tag push, in the wordpress-org environment', () => {
		expect( jobs ).toHaveLength( 1 );
		expect( jobs[ 0 ].environment ).toBe( "${{ github.event_name == 'push' && 'wordpress-org' || '' }}" );
	} );

	test( 'checks the tagged commit is on main before touching SVN', () => {
		const names = steps.map( ( step ) => step.name );
		const onMain = /** @type {Step} */ ( steps.find( ( step ) => step.run?.includes( 'bin/require-on-main.sh' ) ) );
		expect( onMain ).toMatchObject( { if: "github.event_name == 'push'", run: 'bash bin/require-on-main.sh "$GITHUB_SHA" origin/main' } );
		const svnSteps = steps.filter( ( step ) => /\bsvn(admin)?\b|wporg-svn\.sh/.test( step.run ?? '' ) );
		expect( svnSteps.length ).toBeGreaterThan( 0 );
		for ( const step of svnSteps ) {
			expect( names.indexOf( step.name ), step.name ).toBeGreaterThan( names.indexOf( onMain.name ) );
		}
	} );

	test( 'serializes runs and never cancels one halfway, nor lets a dry run replace a waiting release', () => {
		expect( workflow.concurrency ).toEqual( { group: 'deploy-wordpress-org-${{ github.event_name }}', 'cancel-in-progress': false } );
	} );

	test( 'deploys the zip built by the build script', () => {
		const runs = steps.map( ( step ) => step.run ?? '' );
		const build = runs.findIndex( ( script ) => script.trim() === 'npm run zip' );
		const prepare = runs.findIndex( ( script ) => script.includes( 'bin/wporg-svn.sh prepare build/sortline.zip ' ) );
		expect( build ).toBeGreaterThanOrEqual( 0 );
		expect( prepare ).toBeGreaterThan( build );
		expect( runs.join( '\n' ) ).not.toMatch( /rsync|\bzip -|svn (add|commit|import)/ );
	} );

	test( 'falls back to an empty local repository only on a dry run', () => {
		const fallback = /** @type {Step} */ ( steps.find( ( step ) => step.run?.includes( 'wporg-svn.sh local-repo' ) ) );
		expect( fallback.if ).toBe( "github.event_name != 'push'" );
		expect( steps.indexOf( fallback ) ).toBeLessThan( steps.findIndex( ( step ) => step.run?.includes( 'wporg-svn.sh prepare' ) ) );
	} );

	test.describe( 'picking the version', () => {
		const pick = /** @type {Step} */ ( steps.find( ( step ) => step.name === 'Pick the version' ) );
		/** @type {string} */
		let dir;

		/**
		 * Runs the step's script as GitHub would, with a GITHUB_OUTPUT file of its own.
		 *
		 * @param {Record<string, string>} env Values of EVENT, TAG and INPUT_VERSION.
		 * @return {{status: number|null, output: string, written: string}}
		 */
		function pickVersion( env ) {
			const githubOutput = path.join( dir, `output-${ Math.random().toString( 36 ).slice( 2 ) }` );
			fs.writeFileSync( githubOutput, '' );
			const result = run( 'bash', [ '-e', '-c', pick.run ?? '' ], { EVENT: '', TAG: '', INPUT_VERSION: '', ...env, GITHUB_OUTPUT: githubOutput } );
			return { ...result, written: fs.readFileSync( githubOutput, 'utf8' ) };
		}

		test.beforeAll( () => {
			dir = fs.mkdtempSync( path.join( os.tmpdir(), 'sortline-pick-version-' ) );
		} );

		test.afterAll( () => {
			fs.rmSync( dir, { recursive: true, force: true } );
		} );

		test( 'runs in bash, which the check relies on', () => {
			expect( pick.shell ).toBe( 'bash' );
		} );

		test( 'takes the tag on a push, the typed-in version or the plugin header on a dry run', () => {
			expect( pickVersion( { EVENT: 'push', TAG: '2.3.4' } ).written ).toBe( 'version=2.3.4\n' );
			expect( pickVersion( { EVENT: 'workflow_dispatch', INPUT_VERSION: '5.6.7' } ).written ).toBe( 'version=5.6.7\n' );
			const fromHeader = pickVersion( { EVENT: 'workflow_dispatch' } );
			expect( fromHeader.status, fromHeader.output ).toBe( 0 );
			expect( fromHeader.written ).toBe( `version=${ VERSION }\n` );
		} );

		test( 'rejects a typed-in value that is not a version before printing or writing it', () => {
			for ( const value of [ `${ VERSION }\ninjected=1`, `v${ VERSION }`, '1.0', `${ VERSION } `, '::stop-commands::x' ] ) {
				const result = pickVersion( { EVENT: 'workflow_dispatch', INPUT_VERSION: value } );
				expect( result.status, JSON.stringify( value ) ).toBe( 1 );
				expect( result.output ).toContain( 'The version must be MAJOR.MINOR.PATCH' );
				expect( result.output ).not.toContain( value );
				expect( result.output ).not.toContain( 'injected' );
				expect( result.written, JSON.stringify( value ) ).toBe( '' );
			}
		} );
	} );

	test( 'reads only the repository, and pins third-party actions to commit SHAs', () => {
		expect( workflow.permissions ).toEqual( { contents: 'read' } );
		for ( const step of steps.filter( ( item ) => item.uses ) ) {
			expect( step.uses ).toMatch( /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/ );
		}
		expect( steps.find( ( step ) => step.uses?.startsWith( 'actions/checkout@' ) )?.with ).toEqual( { 'fetch-depth': 0, 'persist-credentials': false } );
	} );
} );

test.describe( 'test workflow', () => {
	test( 'installs Subversion, so the SVN tests run in CI instead of being skipped', () => {
		const workflow = parse( fs.readFileSync( path.join( ROOT, '.github/workflows/test.yml' ), 'utf8' ) );
		/** @type {{run?: string}[]} */
		const steps = Object.values( workflow.jobs ).flatMap( ( job ) => job.steps );
		expect( steps.some( ( step ) => /apt-get install .*\bsubversion\b/.test( step.run ?? '' ) ) ).toBe( true );
	} );
} );
