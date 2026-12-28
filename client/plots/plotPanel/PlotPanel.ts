import { rgb } from 'd3-color'
import { Menu, icons, make_one_checkbox, make_radios } from '#dom'

/** One entry of the menu of a panel */
export type MenuItem =
	| {
			kind: 'number'
			label: string
			title?: string
			value: number
			min?: number
			max?: number
			step?: number
			onChange: (value: number) => unknown
	  }
	/** a few options are radio buttons, and more are a dropdown */
	| {
			kind: 'choice'
			label: string
			title?: string
			value: string
			options: { label: string; value: string }[]
			onChange: (value: string) => unknown
	  }
	| { kind: 'checkbox'; label: string; title?: string; value: boolean; onChange: (value: boolean) => unknown }
	| { kind: 'color'; label: string; title?: string; value: string; onChange: (value: string) => unknown }
	/** what the panel renders in the cell of the row, such as a search box */
	| { kind: 'custom'; label: string; render: (holder: any) => void }
	/** closes the menu. anchor: the menu button of the panel, for an action that opens a menu of its own. icon: shows in place
	 * of the label, which is then its tooltip */
	| {
			kind: 'action'
			label: string
			icon?: 'download'
			testid?: string
			onClick: (anchor: HTMLElement) => unknown
	  }

export type MenuSection = { heading?: string; items: MenuItem[] }

type SettingItem = Exclude<MenuItem, { kind: 'action' }>

const MAX_RADIOS = 4
/** the background of the menu button: when hovered, and while its menu is open */
const HOVER_COLOR = '#f0f0f0'
const OPEN_COLOR = 'darkgray'
/** of the menu button, in px: its padding, and the blank side of its icon */
const BUTTON_PADDING = 3
const ICON_BLANK = 3

/* A plot under a header row, which has a button and the title of the plot. The button opens a menu with every option of the
plot: its settings, what can be done with its result, and its downloads. So plots that are side by side have their options
in the same place, and a plot has none around it.

The menu is not that of ../controls.js, which opens in the page and pushes the plot aside. */
export class PlotPanel {
	/** the header and the body */
	root: any
	/** for the plot */
	body: any
	menu: Menu
	private button: any
	/** the label of the setting that was last used in the menu */
	private lastUsed: string | null = null
	private caption: any
	/** read each time the menu is drawn, for the settings and the actions of then */
	private getSections: () => MenuSection[] = () => []

	constructor(holder: any, opts: { title: string; testid: string }) {
		this.root = holder
			.append('div')
			.attr('data-testid', opts.testid)
			/* as wide as its plot: the text over and under the plot wraps instead of widening the panel. The holder of a plot
			sets nowrap, which would make min-content the whole line of a text */
			.style('inline-size', 'min-content')
			.style('min-inline-size', '24em')
			.style('white-space', 'normal')
		this.menu = new Menu({ padding: '10px', testid: `${opts.testid}-menu`, onHide: () => this.markButton(false) })
		this.menu.d.on('focusin', (event: FocusEvent) => {
			this.lastUsed = (event.target as HTMLElement).getAttribute('aria-label')
		})
		// a row of buttons wraps
		this.menu.d.style('max-inline-size', '31em')
		const header = this.root
			.append('div')
			.attr('data-testid', `${opts.testid}-header`)
			.style('display', 'flex')
			.style('align-items', 'center')
			.style('gap', '10px')
			.style('padding', '5px 0')
		this.button = this.addButton(header, opts)
		const title = header.append('div')
		title.append('span').style('font-weight', 'bold').text(opts.title)
		this.caption = title.append('span').attr('data-testid', `${opts.testid}-caption`)
		this.body = this.root.append('div')
	}

	/** the main result, after the title */
	setCaption(text = '') {
		this.caption.text(text && `: ${text}`)
	}

	setMenu(getSections: () => MenuSection[]) {
		this.getSections = getSections
	}

	/** Draws the menu again when it is open, as after a change of a setting that shows or hides others. Not while a number
	 * is typed, which would be lost */
	update() {
		if (!this.isOpen()) return
		const active = document.activeElement
		const menu = this.menu.d.node() as HTMLElement
		const isInMenu = !!active && menu.contains(active)
		if (isInMenu && isTyping(active)) return
		// a radio button is disabled while its choice is applied, and so loses the focus to the body
		const label = isInMenu || active == document.body ? this.lastUsed : null
		this.renderMenu()
		if (!label) return
		const same = [...menu.querySelectorAll('[aria-label]')].find(e => e.getAttribute('aria-label') == label)
		;(same as HTMLElement | undefined)?.focus()
	}

	show(isShown: boolean) {
		this.root.property('hidden', !isShown)
		if (!isShown) this.menu.hide()
	}

	/** the menu lives on <body> */
	destroy() {
		this.menu.destroy()
	}

	private isOpen(): boolean {
		return this.menu.d.style('display') != 'none'
	}

	private addButton(header: any, { title, testid }: { title: string; testid: string }) {
		const button = header
			.append('div')
			.attr('role', 'button')
			.attr('tabindex', 0)
			.attr('data-testid', `${testid}-button`)
			// not aria-label, whose tooltip (src/style.css) would stay over the open menu
			.attr('title', `Options of ${title}`)
			.attr('aria-haspopup', 'dialog')
			.style('flex', 'none')
			.style('padding', `${BUTTON_PADDING}px`)
			// the lines of the icon start at the left edge of the panel, as the plot does
			.style('margin-inline-start', `${-BUTTON_PADDING - ICON_BLANK}px`)
			.style('border-radius', '3px')
			.style('cursor', 'pointer')
			.style('line-height', 0)
			.on('click', () => this.toggleMenu())
			.on('mouseenter', () => !this.isOpen() && this.button.style('background-color', HOVER_COLOR))
			.on('mouseleave', () => !this.isOpen() && this.button.style('background-color', null))
			.on('keydown', (event: KeyboardEvent) => {
				if (event.key == 'Escape') this.menu.hide()
				// does not scroll the page
				else if (event.key == ' ') event.preventDefault()
			})
			// not on keydown: the menu takes the focus, and would get the keyup
			.on('keyup', (event: KeyboardEvent) => {
				if (event.key == 'Enter' || event.key == ' ') this.button.node().click()
			})
		icons.burguer(button.append('span').style('pointer-events', 'none'), { title: '' })
		// a mousedown on it does not close the menu, which the click then would open again
		button.node().parent_menu = this.menu.dnode
		return button
	}

	private markButton(isOpen: boolean) {
		// the menu may call this before there is a button
		if (!this.button) return
		const color = isOpen ? OPEN_COLOR : this.button.node().matches(':hover') ? HOVER_COLOR : null
		this.button.attr('aria-expanded', String(isOpen)).style('background-color', color)
	}

	private toggleMenu() {
		if (this.isOpen()) return this.menu.hide()
		this.lastUsed = null
		this.renderMenu()
		this.menu.showunder(this.button.node())
		this.markButton(true)
	}

	private renderMenu() {
		this.menu.clear()
		const sections = this.getSections().filter(s => s.items.length)
		sections.forEach(({ heading, items }, i) => {
			const div = this.menu.d.append('div')
			if (i) div.style('margin-top', '8px').style('padding-top', '8px').style('border-top', '1px solid #ddd')
			if (heading) div.append('div').style('padding', '3px').style('font-weight', 'bold').text(heading)
			let table: any
			for (const item of items) {
				if (item.kind == 'action') {
					// a setting after it starts another table, so that the items keep their order
					table = undefined
					this.renderAction(div, item)
				} else {
					table ??= div.append('table')
					renderSetting(table.append('tr'), item)
				}
			}
		})
	}

	private renderAction(holder: any, item: Extract<MenuItem, { kind: 'action' }>) {
		const action = holder
			.append('div')
			.attr('role', 'button')
			.attr('tabindex', 0)
			.attr('data-testid', item.testid || null)
			.style('display', 'inline-block')
			.style('vertical-align', 'middle')
			.style('margin', '3px 15px 3px 3px')
			.style('cursor', 'pointer')
			.on('click', () => {
				this.menu.hide()
				void item.onClick(this.button.node())
			})
			.on('keydown', (event: KeyboardEvent) => {
				// does not scroll the page
				if (event.key == ' ') event.preventDefault()
			})
			.on('keyup', (event: KeyboardEvent) => {
				if (event.key == 'Enter' || event.key == ' ') action.node().click()
			})
		if (item.icon) icons[item.icon](action.attr('title', item.label), {})
		else action.style('border-bottom', '1px dashed currentColor').text(item.label)
	}
}

/** whether an input has a number that was not submitted */
function isTyping(e: Element): boolean {
	return e instanceof HTMLInputElement && e.type == 'number' && e.value != e.defaultValue
}

function renderSetting(tr: any, item: SettingItem) {
	const label = tr.append('td').attr('class', 'sja-termdb-config-row-label').style('padding', '3px 10px 3px 3px')
	label.text(item.label)
	if ('title' in item && item.title) label.attr('title', item.title)
	const cell = tr.append('td').style('padding', '3px')
	switch (item.kind) {
		case 'number':
			return renderNumber(cell, item)
		case 'choice':
			return item.options.length > MAX_RADIOS ? renderDropdown(cell, item) : renderRadios(cell, item)
		case 'checkbox':
			return make_one_checkbox({ holder: cell, checked: item.value, callback: item.onChange }).attr(
				'aria-label',
				item.label
			)
		case 'color':
			return (
				cell
					.append('input')
					.attr('type', 'color')
					.attr('aria-label', item.label)
					// the input takes no name of a color, such as red
					.property('value', rgb(item.value).formatHex())
					.on('change', (event: Event) => item.onChange((event.target as HTMLInputElement).value))
			)
		case 'custom':
			return item.render(cell)
	}
}

/** Submitted by Enter or when it loses the focus. A number out of range becomes the nearest one that is allowed */
function renderNumber(cell: any, item: Extract<MenuItem, { kind: 'number' }>) {
	const { min = -Infinity, max = Infinity } = item
	const input = cell
		.append('input')
		.attr('type', 'number')
		.attr('aria-label', item.label)
		.attr('min', item.min ?? null)
		.attr('max', item.max ?? null)
		.attr('step', item.step ?? 'any')
		// also its defaultValue, which tells what is typed from what is set
		.attr('value', item.value)
		.style('inline-size', '7em')
		.on('change', () => {
			const node: HTMLInputElement = input.node()
			const typed = node.valueAsNumber
			// an input without a number has the last one again
			const value = Number.isFinite(typed) ? Math.min(max, Math.max(min, typed)) : Number(node.defaultValue)
			const isChanged = value != Number(node.defaultValue)
			node.value = node.defaultValue = String(value)
			if (isChanged) void item.onChange(value)
		})
}

function renderRadios(cell: any, item: Extract<MenuItem, { kind: 'choice' }>) {
	const { inputs } = make_radios({
		holder: cell,
		options: item.options.map(o => ({ ...o, checked: o.value === item.value })),
		styles: { display: 'inline-block', padding: '0 10px 0 0' },
		callback: async (value: any) => void (await item.onChange(value))
	} as any)
	inputs.attr('aria-label', (o: { label: string }) => `${item.label}: ${o.label}`)
}

function renderDropdown(cell: any, item: Extract<MenuItem, { kind: 'choice' }>) {
	const select = cell
		.append('select')
		.attr('aria-label', item.label)
		// a long option does not widen the menu
		.style('max-inline-size', '18em')
		.on('change', () => item.onChange(select.property('value')))
	for (const o of item.options) select.append('option').attr('value', o.value).text(o.label)
	select.property('value', item.value)
}
