/**
 * `DataPointInteractions` — shared orchestration for the
 * cover → quadtree hit-test → hover ring → tooltip → click menu pipeline
 * used by manhattan, the DA volcano, and the cohort volcano (and any future
 * scatter-style plot with the same UX shape).
 *
 * The caller owns:
 *   - cover (HTML div or SVG rect with `pointer-events: all`)
 *   - hoverLayer (SVG `<g>` or div with `pointer-events: none`)
 *   - hoverTip (Menu instance, typically shared with the parent component)
 *
 * The module owns:
 *   - the d3-quadtree built from `points` at `attach()`
 *   - a private click Menu (so we can wire `onHide` to clear our hover state
 *     without colliding with the caller's hover-tip Menu)
 *   - the `clickMenuIsShown` flag and event handlers on the cover
 *
 * Defaults match manhattan / DA volcano behaviour. The cohort-volcano-specific
 * features (cluster step, per-dot precision filter, dynamic hit radius) are
 * exposed as optional config; absent, behaviour collapses to the standard flow.
 */

import { quadtree, type Quadtree } from 'd3-quadtree'
import { Menu } from './menu'
import { findPointsInRadius } from './quadtreeHitTest'
import { drawHoverShapes, type HoverShapeSpec } from './hoverShapes'
import { showResultsTable } from './resultsTable'
import { openActionMenu, openMultiHitClickMenu, type ActionMenuItem } from './dataPointClickMenu'

export interface DataPointInteractionsOpts<T> {
	/** HTML div or SVG rect, `pointer-events: all`. The caller positions it. */
	cover: any
	/** Layer where hover shapes render. Should be `pointer-events: none`. */
	hoverLayer: any
	/** Hover tooltip Menu — typically the parent component's shared tip.
	 * `attach()` sets `pointer-events: none` on this Menu's outer `<div>` so
	 * the cursor passes through it to the cover (a hover tooltip is
	 * informational; without this a flipped wide tooltip can cover the cursor
	 * and cause a mouseleave-then-show flicker loop). `detach()` restores the
	 * default. If a caller needs an *interactive* tooltip elsewhere, they
	 * should use a separate `Menu` instance. */
	hoverTip: Menu

	/** Underlying point data; the quadtree is built from this at attach time. */
	points: T[]
	/** Quadtree x accessor (and the x used for distance / per-dot filtering). */
	getX: (d: T) => number
	/** Quadtree y accessor (and the y used for distance / per-dot filtering). */
	getY: (d: T) => number
	/**
	 * Optional: map a mouse event to the same coordinate space as `getX`/`getY`.
	 * Needed when the points live inside a transformed (zoomed/panned) `<g>`, since
	 * cover-local pixels then diverge from the quadtree's coordinates —
	 * `e => pointer(e, seriesG.node())` inverts the full screen CTM and lands back
	 * in the untransformed space the quadtree was built in.
	 * Default: pixels relative to the cover's bounding rect.
	 */
	toLocalCoords?: (event: MouseEvent) => [number, number]

	/**
	 * Broad-query radius for the quadtree pre-filter, in cover-local pixels.
	 * Pass a function when the underlying max dot radius can change at runtime
	 * (e.g. cohort volcano's size-legend menu mutates its `radiusRange`).
	 */
	hitRadius: number | (() => number)
	/**
	 * Optional per-dot precision filter applied after the broad query —
	 * candidates are kept only if `distance ≤ perDotRadius(d) + perDotBuffer`.
	 * Use this when dot radius varies per-point so small dots don't have the
	 * same generous hit zone as big ones.
	 */
	perDotRadius?: (d: T) => number
	/** Forgiveness margin around `perDotRadius`. Default 0. */
	perDotBuffer?: number
	/** Filter out dots that should not be hit (e.g. legend-hidden categories). */
	isHidden?: (d: T) => boolean

	/**
	 * Optional second-stage cluster step: take the closest hit (the seed)
	 * and return a related set of dots to show together. Used by cohort
	 * volcano for its 5px-around-seed cluster. If omitted, the candidates
	 * from the broad query are used directly.
	 */
	getCluster?: (seed: T, all: T[]) => T[]

	/** Per-dot hover decoration — see `hoverShapes.ts`. */
	toHoverSpec: (d: T) => HoverShapeSpec

	/** Cap on rows shown in the multi-hit hover tooltip. Default 5. */
	maxTooltipRows?: number
	/** Cap on rows of the default multi-hit click menu, which then lists the dots nearest to the click and tells
	 * how many it leaves out. For a plot where thousands of dots can be under the cursor. Default: no cap. */
	maxMenuRows?: number
	/** Used in the default header / "and N more X..." footer. Default "item". */
	itemNoun?: string
	/** Renders the body of the tooltip when a single dot is hit. */
	renderSingleHoverTooltip: (d: T, container: any) => void
	/** Builds `{ columns, rows }` for the multi-hit hover table and click menu. */
	buildMultiHitTableData: (dots: T[]) => { columns: any[]; rows: any[] }

	// --- Default click flow (used unless onSingleClick / onMultiClick override) ---

	/** Action buttons rendered in the action menu for a single picked dot. */
	getActions?: (d: T) => ActionMenuItem[]
	/** Renders the info section of the action menu (below the action buttons). */
	renderSingleHitInfo?: (d: T, container: any) => void
	/** Stable row identifier for the multi-hit click menu. Required for that flow. */
	getRowKey?: (d: T) => string

	// --- Click-flow overrides ---

	/** Replace the default single-hit action menu (e.g. manhattan launches lollipop directly). */
	onSingleClick?: (d: T, event: MouseEvent, ctx: ClickContext) => void
	/** Replace the default multi-hit click menu. */
	onMultiClick?: (dots: T[], event: MouseEvent, ctx: ClickContext) => void

	/** Forwarded to `new Menu({...})` for the click menu. Default `padding: ''`. */
	clickMenuPadding?: string

	/** Called with the dots under the cursor on every hover, and with [] when the cursor leaves
	 * them, so a caller can mirror the hover onto other plots showing the same items. */
	onHover?: (dots: T[]) => void
	/** Called with the dot that the user picks for the default action menu: by a click on it alone, or by its row in
	 * the multi-hit click menu */
	onPick?: (d: T) => void
}

/** Passed to override callbacks. Before the override fires the module has
 * already set its hover-suppression flag and drawn hover rings. Override
 * EITHER shows `clickMenu` (its `onHide` auto-clears both) OR calls
 * `dismiss()` if the override does not show a menu (e.g. manhattan's
 * single-click goes straight to a lollipop launch). */
export interface ClickContext {
	/** The module's click `Menu`. Showing it auto-manages cleanup via its `onHide`. */
	clickMenu: Menu
	/** Immediately clear the hover-suppression flag and hover rings. Use when
	 * the override does not show a menu. */
	dismiss: () => void
}

export class DataPointInteractions<T> {
	private opts: DataPointInteractionsOpts<T>
	private qt: Quadtree<T> | null = null
	/** The menu opened on click. Also handed to `onSingleClick`/`onMultiClick` overrides
	 * via `ClickContext`; public so callers and tests can reach it directly. */
	readonly clickMenu: Menu
	private clickMenuIsShown = false

	constructor(opts: DataPointInteractionsOpts<T>) {
		this.opts = opts
		this.clickMenu = new Menu({
			padding: opts.clickMenuPadding ?? '',
			onHide: () => {
				this.clickMenuIsShown = false
				drawHoverShapes(this.opts.hoverLayer, [])
				// the hover before the click, which the open menu kept
				this.opts.onHover?.([])
			}
		})
	}

	/** Build the quadtree and wire mousemove / mouseleave / click on the cover. */
	attach(): void {
		this.qt = quadtree<T>().x(this.opts.getX).y(this.opts.getY).addAll(this.opts.points)

		// Hover tooltip is informational, not interactive — make it transparent
		// to mouse events so the cursor passes through to the cover. Without
		// this, a flipped wide tooltip can cover the cursor, causing a
		// mouseleave-then-show flicker loop.
		this.opts.hoverTip.d.style('pointer-events', 'none')

		this.opts.cover.on('mousemove', (event: MouseEvent) => this.onMousemove(event))
		this.opts.cover.on('mouseleave', () => this.onMouseleave())
		this.opts.cover.on('click', (event: MouseEvent) => this.onClick(event))
	}

	/** Detach, then dispose of the click Menu. Use instead of `detach()` when this instance is
	 * being discarded rather than paused — a Menu owns a div on `<body>` and a body-level
	 * mousedown listener, so a caller that constructs a new DataPointInteractions per render
	 * leaks both for every render unless it destroys the old one. Not reusable afterwards. */
	destroy(): void {
		this.detach()
		this.clickMenu.destroy()
	}

	/** Detach event handlers and clear hover state. Quadtree is dropped. */
	detach(): void {
		this.opts.cover.on('mousemove', null)
		this.opts.cover.on('mouseleave', null)
		this.opts.cover.on('click', null)
		drawHoverShapes(this.opts.hoverLayer, [])
		this.opts.hoverTip.hide()
		this.opts.hoverTip.d.style('pointer-events', null)
		this.clickMenu.hide()
		this.qt = null
	}

	private resolveHitRadius(): number {
		const r = this.opts.hitRadius
		return typeof r === 'function' ? r() : r
	}

	private localCoords(event: MouseEvent): [number, number] {
		if (this.opts.toLocalCoords) return this.opts.toLocalCoords(event)
		const rect = (this.opts.cover.node() as Element).getBoundingClientRect()
		return [event.clientX - rect.left, event.clientY - rect.top]
	}

	private findCandidates(event: MouseEvent): T[] {
		if (!this.qt) return []
		const [mx, my] = this.localCoords(event)
		const hits = findPointsInRadius<T>(this.qt, mx, my, this.resolveHitRadius(), this.opts.getX, this.opts.getY)

		const buffer = this.opts.perDotBuffer ?? 0
		return hits
			.filter(c => {
				if (this.opts.isHidden && this.opts.isHidden(c.point)) return false
				if (this.opts.perDotRadius) return c.distance <= this.opts.perDotRadius(c.point) + buffer
				return true
			})
			.sort((a, b) => a.distance - b.distance)
			.map(c => c.point)
	}

	/** Apply the optional cluster-around-seed step. */
	private resolveDots(candidates: T[]): T[] {
		if (!this.opts.getCluster || candidates.length === 0) return candidates
		return this.opts.getCluster(candidates[0], this.opts.points)
	}

	private onMousemove(event: MouseEvent): void {
		if (this.clickMenuIsShown) return

		const dots = this.resolveDots(this.findCandidates(event))
		if (dots.length === 0) {
			drawHoverShapes(this.opts.hoverLayer, [])
			this.opts.hoverTip.hide()
			this.opts.onHover?.([])
			return
		}

		const max = this.opts.maxTooltipRows ?? 5
		const shown = dots.slice(0, max)
		const additional = dots.length - shown.length
		this.opts.onHover?.(shown)

		drawHoverShapes(
			this.opts.hoverLayer,
			shown.map(d => this.opts.toHoverSpec(d))
		)

		// Render content BEFORE positioning so Menu.show2() can measure the
		// populated tooltip's rect. Calling show2 first would leave the menu
		// empty at measurement time (width = 0), so its right-edge clamp
		// wouldn't trigger and a wide tooltip could overflow the viewport.
		this.opts.hoverTip.clear()

		if (shown.length === 1) {
			this.opts.renderSingleHoverTooltip(shown[0], this.opts.hoverTip.d)
		} else {
			const holder = this.opts.hoverTip.d.append('div').style('margin', '10px')
			const { columns, rows } = this.opts.buildMultiHitTableData(shown)
			showResultsTable({
				tableDiv: holder,
				dataItems: shown,
				getRowKey: this.opts.getRowKey,
				columns,
				rows
			})

			if (additional > 0) {
				const noun = this.opts.itemNoun ?? 'item'
				holder
					.append('div')
					.style('font-size', '0.85em')
					.style('color', '#666')
					.style('font-style', 'italic')
					.text(`and ${additional} more ${noun}${additional > 1 ? 's' : ''}...`)
			}
		}

		// show2 handles the right-edge clamp via `right: 5px` when the tooltip
		// is wider than the room available to the right of the cursor.
		this.opts.hoverTip.show2(event.clientX, event.clientY)
	}

	private onMouseleave(): void {
		// Don't clear while the click menu is showing — its highlight must persist
		// until the user dismisses the menu (clickMenu.onHide handles cleanup).
		if (this.clickMenuIsShown) return
		drawHoverShapes(this.opts.hoverLayer, [])
		this.opts.hoverTip.hide()
		this.opts.onHover?.([])
	}

	private onClick(event: MouseEvent): void {
		const dots = this.resolveDots(this.findCandidates(event))
		if (dots.length === 0) return

		this.opts.hoverTip.hide()
		this.clickMenuIsShown = true
		// an override is given every dot, and the default menu lists those that have a ring
		const listed = this.opts.onMultiClick ? dots : dots.slice(0, this.opts.maxMenuRows)
		drawHoverShapes(
			this.opts.hoverLayer,
			listed.map(d => this.opts.toHoverSpec(d))
		)

		const ctx: ClickContext = {
			clickMenu: this.clickMenu,
			dismiss: () => {
				this.clickMenuIsShown = false
				drawHoverShapes(this.opts.hoverLayer, [])
			}
		}

		if (dots.length === 1) {
			if (this.opts.onSingleClick) this.opts.onSingleClick(dots[0], event, ctx)
			else this.openDefaultActionMenu(dots[0], event)
			return
		}

		if (this.opts.onMultiClick) this.opts.onMultiClick(dots, event, ctx)
		else this.openDefaultMultiHitMenu(listed, dots.length, event)
	}

	private openDefaultActionMenu(d: T, event: MouseEvent): void {
		this.opts.onPick?.(d)
		if (!this.opts.getActions) return
		openActionMenu({
			menu: this.clickMenu,
			event,
			actions: this.opts.getActions(d),
			renderInfo: container => this.opts.renderSingleHitInfo?.(d, container)
		})
	}

	/** dots: those to list, of the numHits under the cursor */
	private openDefaultMultiHitMenu(dots: T[], numHits: number, event: MouseEvent): void {
		if (!this.opts.getRowKey) return
		const { columns, rows } = this.opts.buildMultiHitTableData(dots)
		openMultiHitClickMenu<T>({
			menu: this.clickMenu,
			event,
			items: dots,
			columns,
			rows,
			header:
				numHits > dots.length
					? `The nearest ${dots.length.toLocaleString()} of ${numHits.toLocaleString()} ${
							this.opts.itemNoun ?? 'item'
					  }s here`
					: undefined,
			getRowKey: this.opts.getRowKey,
			onRowClick: (d, e) => this.openDefaultActionMenu(d, e as MouseEvent)
		})
	}
}
