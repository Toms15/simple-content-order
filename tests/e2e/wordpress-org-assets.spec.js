// @ts-check
const { createHash } = require( 'node:crypto' );
const fs = require( 'node:fs' );
const path = require( 'node:path' );
const { test, expect } = require( '@playwright/test' );

const ROOT = path.resolve( __dirname, '../..' );
const ASSETS_DIR = path.join( ROOT, '.wordpress-org' );
const PNG_SIGNATURE = Buffer.from( [ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ] );

/*
 * The icon and banners of the WordPress.org plugin page, as the owner provided them.
 * The SHA-256 pins each file to those exact bytes: replacing an asset means updating
 * its hash here on purpose.
 */
const ASSETS = [
	{
		// Not provided at this size: derived with `sips -Z 128` from the owner's 512×512 icon.
		name: 'icon-128x128.png',
		width: 128,
		height: 128,
		sha256: 'efad130a105fc7cd2e72027314dca04ba137764839e652fbbd4f82d8547bc19b',
	},
	{
		name: 'icon-256x256.png',
		width: 256,
		height: 256,
		sha256: '575eb587da9e507d4654ffccfdb8a013aeb676c9f55f7c6c5baf0a11be9d4eb2',
	},
	{
		name: 'banner-772x250.png',
		width: 772,
		height: 250,
		sha256: '0d3ffbfe91c1568d66d9378b788178c43bfdda7bcf6bde7eb1fa4e556bdf4b3b',
	},
	{
		name: 'banner-1544x500.png',
		width: 1544,
		height: 500,
		sha256: '122c02fe60cb46272bfb91cccad8a71b6d2e118458b2729bf8287e93a8c7803b',
	},
];

test.describe( 'WordPress.org icon and banners', () => {
	for ( const { name, width, height, sha256 } of ASSETS ) {
		test( `${ name } is the owner's PNG, ${ width }×${ height } pixels`, () => {
			const file = path.join( ASSETS_DIR, name );
			expect( fs.existsSync( file ), `.wordpress-org/${ name } exists` ).toBe( true );

			const bytes = fs.readFileSync( file );
			expect( bytes.subarray( 0, 8 ).equals( PNG_SIGNATURE ), `${ name } is a PNG` ).toBe( true );
			// The first chunk is IHDR: width and height follow its type.
			expect( bytes.subarray( 12, 16 ).toString( 'latin1' ) ).toBe( 'IHDR' );
			expect( { width: bytes.readUInt32BE( 16 ), height: bytes.readUInt32BE( 20 ) } ).toEqual( { width, height } );

			expect( createHash( 'sha256' ).update( bytes ).digest( 'hex' ), `${ name } is unchanged` ).toBe( sha256 );
		} );
	}

	test( 'there is no icon.svg, which WordPress.org would prefer to the PNG icons', () => {
		const svgs = fs.readdirSync( ASSETS_DIR ).filter( ( file ) => /^icon.*\.svg$/i.test( file ) );
		expect( svgs ).toEqual( [] );
	} );
} );
