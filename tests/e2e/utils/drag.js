// @ts-check

/**
 * Drags a row of the list above or below another one, as a user does with the mouse.
 *
 * @param {import('@playwright/test').Page}    page
 * @param {import('@playwright/test').Locator} source Row to drag.
 * @param {import('@playwright/test').Locator} target Row to drop it next to.
 * @param {'before'|'after'}                   where  Side of the target.
 * @param {object}                             [options]
 * @param {string}                             [options.handle] Part of the row to grab, the title by default.
 * @param {'start'|'end'}                      [options.x]      Grab it near its left end (default) or its right end.
 */
async function drag( page, source, target, where, { handle = '.simple-content-order-item-title', x: side = 'start' } = {} ) {
	await source.scrollIntoViewIfNeeded();
	const from = await source.locator( handle ).boundingBox();
	if ( ! from ) {
		throw new Error( 'The row to drag is not visible.' );
	}
	const x = 'end' === side ? from.x + from.width - 10 : from.x + Math.min( 10, from.width / 2 );
	await page.mouse.move( x, from.y + from.height / 2 );
	await page.mouse.down();
	// Past jQuery UI's drag threshold, so the drag starts.
	await page.mouse.move( x, from.y + from.height / 2 + ( 'after' === where ? 6 : -6 ), { steps: 2 } );

	const to = await target.boundingBox();
	if ( ! to ) {
		throw new Error( 'The row to drop next to is not visible.' );
	}
	await page.mouse.move( x, to.y + to.height * ( 'after' === where ? 0.8 : 0.2 ), { steps: 10 } );
	await page.mouse.up();
}

module.exports = { drag };
