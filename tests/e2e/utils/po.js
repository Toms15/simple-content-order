// @ts-check
const fs = require( 'node:fs' );

/**
 * @typedef {Object} PoEntry
 * @property {string}   context  msgctxt, empty when there is none.
 * @property {string}   id       msgid.
 * @property {string}   plural   msgid_plural, empty when there is none.
 * @property {string[]} strings  msgstr, or msgstr[n] in order.
 */

/**
 * Reads the entries of a PO or POT file, the header left out.
 *
 * @param {string} path File path.
 * @return {PoEntry[]}
 */
function readPoEntries( path ) {
	/** @type {PoEntry[]} */
	const entries = [];
	/** @type {Record<string, string>} */
	let fields = {};
	/** @type {string|null} */
	let field = null;

	const flush = () => {
		if ( 'msgid' in fields && '' !== fields.msgid ) {
			entries.push( {
				context: fields.msgctxt || '',
				id: fields.msgid,
				plural: fields.msgid_plural || '',
				strings: Object.keys( fields )
					.filter( ( key ) => key.startsWith( 'msgstr' ) )
					.map( ( key ) => fields[ key ] ),
			} );
		}
		fields = {};
		field = null;
	};

	for ( const line of fs.readFileSync( path, 'utf8' ).split( /\r?\n/ ) ) {
		const start = line.match( /^(msgctxt|msgid_plural|msgid|msgstr(?:\[\d+\])?) (".*")$/ );
		if ( start ) {
			field = start[ 1 ];
			fields[ field ] = JSON.parse( start[ 2 ] );
		} else if ( line.startsWith( '"' ) && field ) {
			fields[ field ] += JSON.parse( line );
		} else if ( '' === line.trim() ) {
			flush();
		}
	}
	flush();

	return entries;
}

/**
 * Returns the key that tells an entry apart: context, singular and plural.
 *
 * @param {PoEntry} entry
 * @return {string}
 */
function entryKey( entry ) {
	return [ entry.context, entry.id, entry.plural ].join( '\u0004' );
}

module.exports = { readPoEntries, entryKey };
