import { MenuButton } from '../../plotPanel/MenuButton.ts'

/* The control panel of the genome browser: a button, and on its right a panel that is in the page, above the block,
which it pushes down while open. It is made once, and has any ui in its body, see SectionsRenderer.ts */
export class ControlPanel {
	/** for the ui of the panel */
	body: any
	private root: any
	private panel: any
	private button: MenuButton
	private isOpen = false

	/** onToggle: the user opened or closed the panel */
	constructor(holder: any, private onToggle: (isOpen: boolean) => unknown) {
		this.root = holder
			.append('div')
			.style('display', 'none')
			.style('align-items', 'flex-start')
			.style('gap', '10px')
			.style('margin-bottom', '10px')
		this.button = new MenuButton(this.root, {
			title: 'Options of genome browser',
			testid: 'sjpp-gb-controlpanel-button',
			onClick: () => this.toggle(!this.isOpen),
			onEscape: () => this.isOpen && this.toggle(false)
		})
		this.panel = this.root
			.append('div')
			.attr('data-testid', 'sjpp-gb-controlpanel')
			// what is wide wraps or scrolls in it
			.style('min-width', 0)
		this.body = this.panel.append('div')
		this.setOpen(false)
	}

	/** neither the button nor the panel shows when there is nothing to have in the panel */
	show(hasContent: boolean) {
		this.root.style('display', hasContent ? 'flex' : 'none')
	}

	setOpen(isOpen: boolean) {
		this.isOpen = isOpen
		this.panel.style('display', isOpen ? 'block' : 'none')
		this.button.mark(isOpen)
	}

	private toggle(isOpen: boolean) {
		this.setOpen(isOpen)
		this.onToggle(isOpen)
	}
}
