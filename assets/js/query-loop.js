/**
 * Adds the «Manual order» toggle to the settings of the Query Loop block.
 *
 * Shown when the block does not inherit the query and its post type is
 * ordinabile. Switched on, it sets the block's orderBy to `manual`, in place
 * of the "Order by" setting, and its help says that setting is ignored;
 * switched off, back to the default date order.
 */
( function ( wp, settings ) {
	const { addFilter } = wp.hooks;
	const { createHigherOrderComponent } = wp.compose;
	const { createElement: el, Fragment, useEffect, useRef } = wp.element;
	const { InspectorControls } = wp.blockEditor;
	const { Notice, PanelBody, ToggleControl } = wp.components;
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

		// When the user makes the query inherit, or picks a post type that is not
		// ordinabile, the loop goes back to the date order, which WordPress and the
		// REST API accept for every post type. Only on such a change: a block that
		// opens with `manual` no longer valid (its post type stopped being
		// ordinabile) is left as saved, so opening the editor changes nothing and
		// `manual` applies again once the post type is ordinabile again.
		const previous = useRef( { inherit: query.inherit, postType: query.postType } );
		useEffect( () => {
			const changed = previous.current.inherit !== query.inherit || previous.current.postType !== query.postType;
			previous.current = { inherit: query.inherit, postType: query.postType };
			if ( changed && enabled && ! available ) {
				setAttributes( { query: { ...query, orderBy: DEFAULT_ORDERBY } } );
			}
			// Runs on the changes of the two keys only; `query` is read in the render they changed in.
		}, [ query.inherit, query.postType ] );

		const blockEdit = el( BlockEdit, props );

		// A block saved with `manual` whose post type is no longer ordinabile: the
		// toggle can't show, so a warning tells why the preview is empty and how
		// to choose another order.
		if ( enabled && ! query.inherit && ! available ) {
			return el(
				Fragment,
				null,
				blockEdit,
				el(
					InspectorControls,
					null,
					el(
						PanelBody,
						{ title: __( 'Order', 'sortline' ) },
						el(
							Notice,
							{ status: 'warning', isDismissible: false },
							__( 'The manual order is not available for this post type: the site shows this loop by date and the preview is empty. Pick an option in "Order by" to choose another order.', 'sortline' )
						)
					)
				)
			);
		}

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
					{ title: __( 'Order', 'sortline' ) },
					el( ToggleControl, {
						__nextHasNoMarginBottom: true,
						label: __( 'Manual order', 'sortline' ),
						// Switched on, it says why the core "Order by" field, which keeps its
						// own value, no longer applies.
						help: enabled
							? __( 'The loop shows the content in the manual order set on the Reorder screen: the "Order by" setting is ignored.', 'sortline' )
							: __( 'Show the content in the manual order set on the Reorder screen, instead of the "Order by" setting.', 'sortline' ),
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
		'withSortlineToggle'
	);

	addFilter( 'editor.BlockEdit', 'sortline/query-loop', withManualOrderToggle );
} )( window.wp, window.sortlineQueryLoop );
