import type { TableCell } from '#dom'

/*********************************************************************
 * The name of a sample, where a plot names one sample: in a click menu,
 * or in a row of a table of samples. In order:
 * - the dataset supports sample view: the name is a button that opens the
 *   sample in sample view. The plots of one sample, such as disco, are
 *   tiles of sample view, and are not offered next to the name
 * - else the dataset has a url template for a sample: the name is a link
 * - else the name is text
 * Without sample view, a plot may offer disco next to the name, see
 * mayOfferDisco().
 *********************************************************************/

/** how a dataset shows the name of a sample */
export type SampleNameDisplay =
	| { kind: 'sampleView' }
	| { kind: 'url'; base: string; namekey: string }
	| { kind: 'text' }

/** how the name of one sample is shown */
export type SampleNameLink = { kind: 'sampleView'; open: () => void } | { kind: 'url'; href: string } | { kind: 'text' }

/** the sample of a sample view plot: the id may be left out when only the name is known */
export type SampleViewSample = { sampleId?: number | string; sampleName: string }

type TermdbConfig = {
	supportedChartTypes?: { [cohort: string]: string[] }
	urlTemplates?: { sample?: { base: string; namekey: string } }
	queries?: { singleSampleMutation?: unknown }
}

/** how the dataset of termdbConfig shows the name of a sample.
 * chartTypes: the chart types of the current cohort, from a plot of an app with a cohort; when left out, the
 * chart types of every cohort are used, for a plot without a cohort such as a genome browser track */
export function getSampleNameDisplay(termdbConfig: TermdbConfig | undefined, chartTypes?: string[]): SampleNameDisplay {
	const types = chartTypes || Object.values(termdbConfig?.supportedChartTypes || {}).flat()
	if (types.includes('sampleView')) return { kind: 'sampleView' }
	const template = termdbConfig?.urlTemplates?.sample
	if (template) return { kind: 'url', base: template.base, namekey: template.namekey }
	return { kind: 'text' }
}

/** whether a plot offers the disco plot of a sample next to its name */
export function mayOfferDisco(display: SampleNameDisplay, termdbConfig: TermdbConfig | undefined): boolean {
	return display.kind != 'sampleView' && !!termdbConfig?.queries?.singleSampleMutation
}

/** how the name of one sample is shown.
 * sample: the object of the sample, which may have the value of the namekey of the url template
 * urlName: the name in the url of a sample that does not have that value
 * open: opens the sample in sample view */
export function getSampleNameLink(
	display: SampleNameDisplay,
	sample: { [key: string]: any },
	urlName: string | number,
	open: () => void
): SampleNameLink {
	if (display.kind == 'sampleView') return { kind: 'sampleView', open }
	if (display.kind == 'url') return { kind: 'url', href: display.base + (sample[display.namekey] || urlName) }
	return { kind: 'text' }
}

/** the test id and the tooltip of the button that opens a sample in sample view */
const buttonTestId = 'sjpp-samplename-sampleview-btn'
const buttonTitle = 'Open sample view'

/** shows the name of a sample in holder, a d3 selection, and returns the new element */
export function renderSampleName(holder: any, name: string, link: SampleNameLink): any {
	if (link.kind == 'sampleView') {
		return holder
			.append('button')
			.attr('data-testid', buttonTestId)
			.attr('title', buttonTitle)
			.text(name)
			.on('click', (event: MouseEvent) => {
				// the holder may be in a row that is selected by a click
				event.stopPropagation()
				link.open()
			})
	}
	if (link.kind == 'url') {
		return (
			holder
				.append('a')
				.attr('data-testid', 'sjpp-samplename-link')
				.attr('href', link.href)
				.attr('target', '_blank')
				// the opened page must not get window.opener, nor the referrer
				.attr('rel', 'noopener noreferrer')
				.style('word-break', 'break-word')
				.text(name)
		)
	}
	return holder.append('span').text(name)
}

/** the cell of the name of a sample, in a row of renderTable() */
export function getSampleNameCell(name: string, link: SampleNameLink): TableCell {
	if (link.kind == 'sampleView') {
		return { value: name, button: { onClick: link.open, title: buttonTitle, dataTestId: buttonTestId } }
	}
	if (link.kind == 'url') return { value: name, url: link.href }
	return { value: name }
}

/** opens a sample in sample view, as a new plot of a mass app */
export function openSampleView(app: { dispatch: (action: any) => any }, sample: SampleViewSample) {
	return app.dispatch({ type: 'plot_create', config: { chartType: 'sampleView', sample } })
}
