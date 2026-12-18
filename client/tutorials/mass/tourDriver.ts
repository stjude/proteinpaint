/*
The only file that knows which library draws the guided tour (driver.js). The tutorial runner
shows one step at a time through this small interface, so that swapping the library means
rewriting this file only.

driver.js and its css are loaded by createTourDriver(), the first time a tour starts,
so that datasets without tutorials never download them.
*/

export type TourPopoverOpts = {
	/** the element to highlight. If missing, the popover is shown by itself */
	element?: Element
	title: string
	/** html, from the dataset file */
	text: string
	/** where the popover is, relative to the element. default: the side with the most room */
	side?: 'top' | 'right' | 'bottom' | 'left'
	/** whether to show the next button. false for a step where the user must click the highlighted element */
	showNext?: boolean
	/** true for the last step, whose next button reads 'Done' */
	isLast?: boolean
	/** called when the user clicks the next button */
	onNext: () => void
	/** called when the user closes the tour with the close button, Escape or by clicking outside */
	onClose: () => void
}

export type TourDriver = {
	/** shows the step, replacing the step that is shown */
	show: (opts: TourPopoverOpts) => void
	/** removes the overlay and popover. Does not call onClose */
	destroy: () => void
}

export async function createTourDriver(): Promise<TourDriver> {
	const [{ driver }] = await Promise.all([import('driver.js'), import('driver.js/dist/driver.css')])
	// onClose of the step that is shown; changes with each step
	let onClose: (() => void) | undefined

	const instance = driver({
		allowClose: true,
		// a click outside the highlighted element does nothing, instead of closing the tour by mistake
		overlayClickBehavior: 'none',
		onDestroyed: (_element, _step, { reason }) => {
			// 'replaced' is showing the next step, 'api' is destroy() below, and 'done' is not used: the runner ends the tour
			if (reason == 'close' || reason == 'escape' || reason == 'overlay') onClose?.()
		}
	})

	return {
		show(opts) {
			onClose = opts.onClose
			instance.highlight({
				element: opts.element,
				popover: {
					title: opts.title,
					description: opts.text,
					side: opts.side,
					showButtons: opts.showNext === false ? ['close'] : ['next', 'close'],
					nextBtnText: opts.isLast ? 'Done' : 'Next',
					onNextClick: () => opts.onNext()
				}
			})
		},
		destroy() {
			onClose = undefined
			instance.destroy()
		}
	}
}
