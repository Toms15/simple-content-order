/**
 * Pagina Ordina: reorders the rows with drag and drop or with the move buttons
 * ("Move to the top", "Move up", "Move down", "Move to the bottom"), and saves
 * the ordine manuale with "Save order".
 *
 * "Reset order" puts the rows back in the initial order, by publication date,
 * as one more way of moving them.
 *
 * Nothing is sent until "Save order" is clicked. Every way of moving a row
 * (drag and drop, the move buttons, "Reset order") changes the list in place
 * and then calls orderChanged(): the list itself is the order being edited,
 * compared with the last saved one to tell whether there are unsaved changes.
 *
 * The list carries the state of the order it shows (`data-state`), sent with
 * every save: if the order changed meanwhile the server refuses the save with
 * a 409. The page then asks to reload and keeps the unsaved changes on screen,
 * with "Save order" off, until it is reloaded.
 *
 * @package SimpleContentOrder
 */
( function ( $, wp ) {
	'use strict';

	const { __, sprintf } = wp.i18n;

	const list = document.getElementById( 'simple-content-order-list' );
	if ( ! list ) {
		return;
	}

	const saveButton = /** @type {HTMLButtonElement} */ ( document.getElementById( 'simple-content-order-save' ) );
	const resetButton = /** @type {HTMLButtonElement} */ ( document.getElementById( 'simple-content-order-reset' ) );
	const notice = /** @type {HTMLElement} */ ( document.getElementById( 'simple-content-order-notice' ) );
	const spinner = saveButton.parentElement?.querySelector( '.spinner' );

	/** Selector of the move buttons of a row. */
	const MOVE_BUTTONS = '.simple-content-order-move-top, .simple-content-order-move-up, .simple-content-order-move-down, .simple-content-order-move-bottom';

	const state = {
		/** IDs in the order last saved (or loaded), first to last. */
		saved: readOrder(),
		/** Whether a "Save order" request is under way. */
		saving: false,
		/** Whether the server refused a save because the order changed since the page was opened. */
		conflict: false,
		/** @type {HTMLButtonElement[]} Move buttons disabled at the ends of the list. */
		edgeButtons: [],
	};

	/**
	 * Reads the order shown in the list.
	 *
	 * @return {string[]} Post IDs, first to last.
	 */
	function readOrder() {
		return Array.from( list.children, ( item ) => /** @type {HTMLElement} */ ( item ).dataset.id || '' );
	}

	/**
	 * Tells whether the list differs from the last saved order.
	 *
	 * @return {boolean} True with unsaved changes.
	 */
	function hasUnsavedChanges() {
		const order = readOrder();
		return order.length !== state.saved.length || order.some( ( id, index ) => id !== state.saved[ index ] );
	}

	/**
	 * Enables "Save order" only when there is something to save, no save under
	 * way and no conflict: after one, only reloading the page can save.
	 */
	function updateSaveButton() {
		saveButton.disabled = state.saving || state.conflict || ! hasUnsavedChanges();
	}

	/**
	 * Shows a message next to "Save order" and announces it to screen readers.
	 *
	 * @param {'success'|'error'} type    Kind of message.
	 * @param {string}            message Text.
	 */
	function showNotice( type, message ) {
		notice.classList.toggle( 'notice-success', 'success' === type );
		notice.classList.toggle( 'notice-error', 'error' === type );
		/** @type {HTMLElement} */ ( notice.firstElementChild ).textContent = message;
		notice.hidden = false;
		wp.a11y.speak( message, 'error' === type ? 'assertive' : 'polite' );
	}

	/**
	 * Hides the message next to "Save order".
	 */
	function hideNotice() {
		notice.hidden = true;
	}

	/**
	 * Disables "Move to the top" and "Move up" on the first row, "Move down"
	 * and "Move to the bottom" on the last one.
	 *
	 * Only the buttons at the ends change: the ones disabled last time are
	 * enabled again, then the current ends are disabled. A move, by button or
	 * by drag and drop, never leaves any other button disabled.
	 */
	function updateMoveButtons() {
		state.edgeButtons.forEach( ( button ) => ( button.disabled = false ) );
		state.edgeButtons = [
			...( list.firstElementChild?.querySelectorAll( '.simple-content-order-move-top, .simple-content-order-move-up' ) ?? [] ),
			...( list.lastElementChild?.querySelectorAll( '.simple-content-order-move-down, .simple-content-order-move-bottom' ) ?? [] ),
		].map( ( button ) => /** @type {HTMLButtonElement} */ ( button ) );
		state.edgeButtons.forEach( ( button ) => ( button.disabled = true ) );
	}

	/**
	 * Gives every row its real height as the size it keeps out of view, then
	 * lets the rows out of view skip layout and paint (see reorder.css).
	 *
	 * jQuery UI sortable works out where a dragged row lands from the rows'
	 * positions: rows out of view sized by a guess would put them off, more so
	 * with long titles. All the heights are read first, then all written, so
	 * the list is laid out only once.
	 *
	 * The heights are set without `auto`: with it the browser would keep using,
	 * for a row already shown, the height it remembers from then, even after
	 * a new width wrapped its title differently.
	 */
	function measureRows() {
		list.classList.remove( 'simple-content-order-list-measured' );
		const rows = /** @type {HTMLElement[]} */ ( Array.from( list.children ) );
		const heights = rows.map( ( row ) => {
			const style = window.getComputedStyle( row );
			const frame = [ style.paddingTop, style.paddingBottom, style.borderTopWidth, style.borderBottomWidth ]
				.reduce( ( sum, value ) => sum + parseFloat( value ), 0 );
			return row.getBoundingClientRect().height - frame;
		} );
		rows.forEach( ( row, index ) => row.style.setProperty( 'contain-intrinsic-block-size', `${ heights[ index ] }px` ) );
		list.classList.add( 'simple-content-order-list-measured' );
	}

	/**
	 * Call after any row is moved.
	 */
	function orderChanged() {
		// The request to reload stays up until the page is reloaded.
		if ( ! state.conflict ) {
			hideNotice();
		}
		updateMoveButtons();
		updateSaveButton();
	}

	/**
	 * Moves a row with one of its move buttons, keeps the focus on the row's
	 * buttons and announces its new position.
	 *
	 * "Move up" and "Move down" move it one place, "Move to the top" and "Move
	 * to the bottom" to an end of the list. The focus stays on the button
	 * pressed, unless the row reached an end of the list and the button is
	 * now disabled: then it goes to the row's way back, "Move down" at the
	 * top and "Move up" at the bottom.
	 *
	 * @param {HTMLButtonElement} button The move button pressed.
	 */
	function moveRow( button ) {
		const row = /** @type {HTMLElement} */ ( button.closest( '.simple-content-order-item' ) );
		const up = button.classList.contains( 'simple-content-order-move-up' );
		const down = button.classList.contains( 'simple-content-order-move-down' );
		const toTop = button.classList.contains( 'simple-content-order-move-top' );

		if ( up || down ) {
			const neighbour = up ? row.previousElementSibling : row.nextElementSibling;
			if ( ! neighbour ) {
				return;
			}
			// The neighbour moves across, not the row: moving the row would take the focus off its button.
			list.insertBefore( neighbour, up ? row.nextElementSibling : row );
		} else {
			if ( row === ( toTop ? list.firstElementChild : list.lastElementChild ) ) {
				return;
			}
			// The row itself moves: the focus is set again below.
			list.insertBefore( row, toTop ? list.firstElementChild : null );
		}
		orderChanged();

		// At an end of the list the pressed button is now disabled: the row's way back takes the focus.
		const towardsTop = up || toTop;
		const target = button.disabled
			? row.querySelector( towardsTop ? '.simple-content-order-move-down' : '.simple-content-order-move-up' )
			: button;
		/** @type {HTMLButtonElement|null} */ ( target )?.focus();

		const position = Array.prototype.indexOf.call( list.children, row ) + 1;
		wp.a11y.speak(
			/* translators: 1: new position of the item, 2: number of items. */
			sprintf( __( 'Moved to position %1$d of %2$d.', 'simple-content-order' ), position, list.children.length ),
			'polite'
		);
	}

	/**
	 * Compares two rows in the initial order of the ordine manuale, the one
	 * initialize_manual_order() writes: publication date, newest first, then
	 * highest ID first.
	 *
	 * The dates are `post_date` as MySQL writes it ("2024-05-01 09:30:00"),
	 * whose text sorts as the date does.
	 *
	 * @param {HTMLElement} a
	 * @param {HTMLElement} b
	 * @return {number} Negative when `a` comes first.
	 */
	function byPublicationDate( a, b ) {
		const dateA = a.dataset.date || '';
		const dateB = b.dataset.date || '';
		if ( dateA !== dateB ) {
			return dateA < dateB ? 1 : -1;
		}
		return Number( b.dataset.id ) - Number( a.dataset.id );
	}

	/**
	 * Puts the rows back in the initial order, only on the page, and announces
	 * it: like any other move, it counts once saved with "Save order", and is
	 * undone by leaving without saving, so it asks for no confirmation.
	 *
	 * The focus stays on "Reset order": only the rows move.
	 */
	function resetOrder() {
		const rows = /** @type {HTMLElement[]} */ ( Array.from( list.children ) );
		const sorted = [ ...rows ].sort( byPublicationDate );

		if ( sorted.every( ( row, index ) => row === rows[ index ] ) ) {
			wp.a11y.speak( __( 'The order is already by publication date.', 'simple-content-order' ), 'polite' );
			return;
		}

		// One insertion for the whole list.
		const fragment = document.createDocumentFragment();
		sorted.forEach( ( row ) => fragment.appendChild( row ) );
		list.appendChild( fragment );
		orderChanged();
		wp.a11y.speak( __( 'Order reset to publication date. Save to confirm it.', 'simple-content-order' ), 'polite' );
	}

	/**
	 * Sends the order shown in the list to be saved.
	 */
	function save() {
		if ( state.saving || state.conflict || ! hasUnsavedChanges() ) {
			return;
		}

		const order = readOrder();
		state.saving = true;
		updateSaveButton();
		hideNotice();
		spinner?.classList.add( 'is-active' );

		$.ajax( {
			url: window.ajaxurl,
			method: 'POST',
			dataType: 'json',
			data: {
				action: 'simple-content-order-save-order',
				post_type: list.dataset.postType,
				nonce: list.dataset.nonce,
				// One field, not one per post: PHP drops fields past max_input_vars.
				order: order.join( ',' ),
				state: list.dataset.state,
			},
		} )
			.done( ( response ) => {
				if ( response && response.success ) {
					// Rows moved while the request was under way stay unsaved.
					state.saved = order;
					// The state of the order just saved, which the next save starts from.
					list.dataset.state = response.data.state;
					showNotice( 'success', response.data.message );
				} else {
					showNotice( 'error', response?.data?.message || __( 'The order could not be saved. Please try again.', 'simple-content-order' ) );
				}
			} )
			.fail( ( xhr ) => {
				// Nothing was written: the rows stay as they are, for the user to see before reloading.
				state.conflict = 409 === xhr.status;
				showNotice( 'error', xhr.responseJSON?.data?.message || __( 'The order could not be saved. Please try again.', 'simple-content-order' ) );
			} )
			.always( () => {
				state.saving = false;
				spinner?.classList.remove( 'is-active' );
				updateSaveButton();
			} );
	}

	/*
	 * jQuery UI sortable, tagging the rows as handles in one go. Its own
	 * _setHandleClassName() tags them one at a time, sorting every row tagged so
	 * far into document order on each step: with ~1000 rows that alone takes
	 * seconds, twice while the list is set up.
	 */
	$.widget( 'simpleContentOrder.simpleContentOrderSortable', $.ui.sortable, {
		_setHandleClassName() {
			try {
				this._removeClass( this.element.find( '.ui-sortable-handle' ), 'ui-sortable-handle' );
				const handles = this.items.flatMap( ( item ) => {
					const handle = item.instance.options.handle;
					return ( handle ? item.item.find( handle ) : item.item ).get();
				} );
				this._addClass( $( handles ), 'ui-sortable-handle' );
			} catch ( error ) {
				// A later jQuery UI may shape its items differently: slow beats broken.
				return this._super();
			}
		},
	} );

	$( list ).simpleContentOrderSortable( {
		items: '> li',
		axis: 'y',
		cursor: 'move',
		// Links keep working as links.
		cancel: 'a, button, input',
		placeholder: 'simple-content-order-placeholder',
		forcePlaceholderSize: true,
		tolerance: 'pointer',
		update: orderChanged,
	} );

	saveButton.addEventListener( 'click', save );

	// Rendered disabled, so it is never active before this script runs; from now on it always is.
	resetButton.disabled = false;
	resetButton.addEventListener( 'click', resetOrder );

	// One listener for the move buttons of every row.
	list.addEventListener( 'click', ( event ) => {
		const button = /** @type {HTMLElement} */ ( event.target ).closest( MOVE_BUTTONS );
		if ( button && ! /** @type {HTMLButtonElement} */ ( button ).disabled ) {
			moveRow( /** @type {HTMLButtonElement} */ ( button ) );
		}
	} );

	// The page renders the move buttons disabled, so they are never active before this script runs.
	list.querySelectorAll( MOVE_BUTTONS ).forEach( ( button ) => {
		/** @type {HTMLButtonElement} */ ( button ).disabled = false;
	} );
	updateMoveButtons();

	measureRows();

	// A new width of the list (window resized, admin menu folded) wraps the titles differently:
	// measure again once it settles. Not while a row is being dragged: then once it is dropped.
	let measuredWidth = list.clientWidth;
	let resizeTimer = 0;
	function measureRowsIfResized() {
		if ( list.clientWidth !== measuredWidth && ! list.querySelector( '.ui-sortable-helper' ) ) {
			measuredWidth = list.clientWidth;
			measureRows();
		}
	}
	new window.ResizeObserver( () => {
		if ( list.clientWidth !== measuredWidth ) {
			window.clearTimeout( resizeTimer );
			resizeTimer = window.setTimeout( measureRowsIfResized, 200 );
		}
	} ).observe( list );
	$( list ).simpleContentOrderSortable( 'option', 'stop', measureRowsIfResized );

	window.addEventListener( 'beforeunload', ( event ) => {
		if ( state.saving || hasUnsavedChanges() ) {
			event.preventDefault();
			// Older browsers show the prompt only when returnValue is set.
			event.returnValue = '';
		}
	} );
}( window.jQuery, window.wp ) );
