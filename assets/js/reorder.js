/**
 * Pagina Ordina: reorders the rows with drag and drop and saves the ordine
 * manuale with "Save order".
 *
 * Nothing is sent until "Save order" is clicked. Every way of moving a row
 * (drag and drop here, other controls later) changes the list in place and then
 * calls orderChanged(): the list itself is the order being edited, compared
 * with the last saved one to tell whether there are unsaved changes.
 *
 * @package SimpleContentOrder
 */
( function ( $, wp ) {
	'use strict';

	const { __ } = wp.i18n;

	const list = document.getElementById( 'simple-content-order-list' );
	if ( ! list ) {
		return;
	}

	const saveButton = /** @type {HTMLButtonElement} */ ( document.getElementById( 'simple-content-order-save' ) );
	const notice = /** @type {HTMLElement} */ ( document.getElementById( 'simple-content-order-notice' ) );
	const spinner = saveButton.parentElement?.querySelector( '.spinner' );

	const state = {
		/** IDs in the order last saved (or loaded), first to last. */
		saved: readOrder(),
		/** Whether a "Save order" request is under way. */
		saving: false,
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
	 * Enables "Save order" only when there is something to save and no save under way.
	 */
	function updateSaveButton() {
		saveButton.disabled = state.saving || ! hasUnsavedChanges();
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
	 * Call after any row is moved.
	 */
	function orderChanged() {
		hideNotice();
		updateSaveButton();
	}

	/**
	 * Sends the order shown in the list to be saved.
	 */
	function save() {
		if ( state.saving || ! hasUnsavedChanges() ) {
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
			},
		} )
			.done( ( response ) => {
				if ( response && response.success ) {
					// Rows moved while the request was under way stay unsaved.
					state.saved = order;
					showNotice( 'success', response.data.message );
				} else {
					showNotice( 'error', response?.data?.message || __( 'The order could not be saved. Please try again.', 'simple-content-order' ) );
				}
			} )
			.fail( ( xhr ) => {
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

	window.addEventListener( 'beforeunload', ( event ) => {
		if ( state.saving || hasUnsavedChanges() ) {
			event.preventDefault();
			// Older browsers show the prompt only when returnValue is set.
			event.returnValue = '';
		}
	} );
}( window.jQuery, window.wp ) );
