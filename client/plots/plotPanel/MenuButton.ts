import { icons } from '#dom'

/** the background of the button: when hovered, and while what it opens is open */
const HOVER_COLOR = '#f0f0f0'
const OPEN_COLOR = 'darkgray'
/** in px: the padding of the button, and the blank side of its icon */
const BUTTON_PADDING = 3
const ICON_BLANK = 3

/** The button of a plot that opens its options, used by mouse and keyboard. What it opens is up to the user of the button,
 * which calls mark() whenever that opens or closes: a menu (./PlotPanel.ts), or a panel in the page (../gb/view/ControlPanel.ts) */
export class MenuButton {
	div: any
	private isOpen = false

	constructor(
		holder: any,
		opts: { title: string; testid: string; onClick: () => unknown; /** Escape is pressed */ onEscape: () => unknown }
	) {
		this.div = holder
			.append('div')
			.attr('role', 'button')
			.attr('tabindex', 0)
			.attr('data-testid', opts.testid)
			// not aria-label, whose tooltip (src/style.css) would stay over the open menu
			.attr('title', opts.title)
			.style('flex', 'none')
			.style('padding', `${BUTTON_PADDING}px`)
			// the lines of the icon start at the left edge of the holder, as the plot does
			.style('margin-inline-start', `${-BUTTON_PADDING - ICON_BLANK}px`)
			.style('border-radius', '3px')
			.style('cursor', 'pointer')
			.style('line-height', 0)
			.on('click', () => opts.onClick())
			.on('mouseenter', () => !this.isOpen && this.div.style('background-color', HOVER_COLOR))
			.on('mouseleave', () => !this.isOpen && this.div.style('background-color', null))
			.on('keydown', (event: KeyboardEvent) => {
				if (event.key == 'Escape') opts.onEscape()
				// does not scroll the page
				else if (event.key == ' ') event.preventDefault()
			})
			// not on keydown: a menu takes the focus, and would get the keyup
			.on('keyup', (event: KeyboardEvent) => {
				if (event.key == 'Enter' || event.key == ' ') this.div.node().click()
			})
		icons.burguer(this.div.append('span').style('pointer-events', 'none'), { title: '' })
	}

	mark(isOpen: boolean) {
		this.isOpen = isOpen
		const color = isOpen ? OPEN_COLOR : this.div.node().matches(':hover') ? HOVER_COLOR : null
		this.div.attr('aria-expanded', String(isOpen)).style('background-color', color)
	}
}
