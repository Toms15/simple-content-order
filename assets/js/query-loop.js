/**
 * Adds the «Manual order» toggle to the settings of the Query Loop block.
 *
 * Shown when the block does not inherit the query and its post type is
 * ordinabile. Switched on, it sets the block's orderBy to `manual`; switched
 * off, back to the default date order.
 */
( function ( wp, settings ) {
	const { addFilter } = wp.hooks;
	const { createHigherOrderComponent } = wp.compose;
	const { createElement: el, Fragment, useEffect } = wp.element;
	const { InspectorControls } = wp.blockEditor;
	const { PanelBody, ToggleControl } = wp.components;
	const { __ } = wp.i18n;

	const MANUAL = settings.orderby;
	const DEFAULT_ORDERBY = 'date';

	/**
	 * Tells whether the toggle applies to a query of the block.
	 *
	 * @param {Object} query The block's `query` attribute.
	 * @return {boolean} True when the query is the block's own, on a post type ordinabile.
	 */
	function canUseManualOrder( query ) {
		return ! query.inherit && settings.postTypes.includes( query.postType || 'post' );
	}

	/**
	 * The toggle panel, plus the block's own controls.
	 *
	 * @param {Object} props Props of the Query Loop block edit component.
	 * @return {Object} Element.
	 */
	function QueryLoopEdit( props ) {
		const { BlockEdit, attributes, setAttributes } = props;
		const query = attributes.query || {};
		const available = canUseManualOrder( query );
		const enabled = MANUAL === query.orderBy;

		// A query that can no longer use the ordine manuale (it now inherits, or
		// its post type is not ordinabile) goes back to the date order, which
		// WordPress and the REST API accept for every post type.
		useEffect( () => {
			if ( enabled && ! available ) {
				setAttributes( { query: { ...query, orderBy: DEFAULT_ORDERBY } } );
			}
		}, [ enabled, available ] );

		const blockEdit = el( BlockEdit, props );
		if ( ! available ) {
			return blockEdit;
		}

		return el(
			Fragment,
			null,
			blockEdit,
			el(
				InspectorControls,
				null,
				el(
					PanelBody,
					{ title: __( 'Manual order', 'simple-content-order' ) },
					el( ToggleControl, {
						__nextHasNoMarginBottom: true,
						label: __( 'Manual order', 'simple-content-order' ),
						help: __( 'Show the content in the manual order set on the Reorder screen.', 'simple-content-order' ),
						checked: enabled,
						onChange: ( checked ) =>
							setAttributes( { query: { ...query, orderBy: checked ? MANUAL : DEFAULT_ORDERBY } } ),
					} )
				)
			)
		);
	}

	const withManualOrderToggle = createHigherOrderComponent(
		( BlockEdit ) => ( props ) =>
			'core/query' === props.name ? el( QueryLoopEdit, { ...props, BlockEdit } ) : el( BlockEdit, props ),
		'withSimpleContentOrderToggle'
	);

	addFilter( 'editor.BlockEdit', 'simple-content-order/query-loop', withManualOrderToggle );
} )( window.wp, window.simpleContentOrderQueryLoop );
