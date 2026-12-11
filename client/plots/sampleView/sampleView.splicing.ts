import { renderTable, escapeHtml } from '#dom'
import { dofetch3 } from '#common/dofetch'
import type { SampleSpliceEvent, SampleSpliceEventCriteria, TermdbJunctionSampleEventsResponse } from '#types'
import type { Sample, ToolContext } from './sampleView.tiles.ts'

/*********************************************************************
 * sampleView notable splice events
 *
 * The splice events of a sample that are unusual among the samples of the dataset's junction file, from the
 * sample's file of ds.queries.junction.sampleEvents (termdb/junctions/sampleEvents): exon skipping and alternative
 * splice sites that few other samples have, ranked by the file, e.g. those of Cancer Gene Census genes first. The
 * face of the RNA splicing tile lists the first of them; expanded is a table of all, above the junction track of
 * the sample at the event of the chosen row.
 *********************************************************************/

/** events: absent for a sample without a file, or a dataset without the files; then the tile has no list */
export type SplicingData = { events?: SampleSpliceEvent[]; criteria?: SampleSpliceEventCriteria }

export type Locus = { chr: string; start: number; stop: number }

/** rows on the face of the tile */
const FACE_ROWS = 5
/** the color of the change of a label, after the gene in bold, as of the driver alterations: 7.6:1 on white */
const CHANGE_COLOR = '#4b5563'
const NOTE_COLOR = '#6b7280'
/** the badge of an event with a variant of the sample at a splice site: white text at 5:1 */
const VARIANT_COLOR = '#b45309'
const SELECTED_ROW_COLOR = '#fef3c7'
const ERROR_COLOR = '#b91c1c'
/** least bp shown on each side of the junction of an event, and the fraction of its length when that is more */
const LOCUS_PAD = 200
const LOCUS_PAD_FRACTION = 0.3
/** most bp of a region that the junction track shows: maxJunctionRegion of server/src/j2/validate.ts */
const LOCUS_MAX = 2_000_000

/** the events of a sample; without events[] for a sample that has no file */
export async function fetchSampleEvents(sample: Sample, ctx: ToolContext): Promise<SplicingData> {
	const body = { genome: ctx.vocab.genome, dslabel: ctx.vocab.dslabel, sampleName: sample.sampleName }
	const data: TermdbJunctionSampleEventsResponse = await dofetch3('termdb/junctions/sampleEvents', { body })
	if ('error' in data) throw data.error
	return data
}

/** what the event changes, after the gene name: e.g. exon 7 skipping, exons 5-7 skipping, alt. 3' site 12 bp into exon */
export function getEventChange(e: SampleSpliceEvent): string {
	if (e.type == 'exonskip') {
		const exons = e.skippedExons || []
		if (!exons.length) return 'exon skipping'
		return `${exons.length > 1 ? 'exons' : 'exon'} ${joinExons(exons)} skipping`
	}
	const site = e.type == 'a5ss' ? "alt. 5' site" : "alt. 3' site"
	if (e.siteDistance == undefined) return site
	// where the site is, only when the file tells
	return `${site} ${e.siteDistance.toLocaleString()} bp ${e.siteIn ? `into ${e.siteIn}` : 'away'}`
}

/** exon numbers with runs joined, e.g. 5-7, 9 */
function joinExons(exons: number[]): string {
	const sorted = [...exons].sort((a, b) => a - b)
	const runs: string[] = []
	for (let i = 0; i < sorted.length; i++) {
		let j = i
		while (j + 1 < sorted.length && sorted[j + 1] == sorted[j] + 1) j++
		runs.push(j > i ? `${sorted[i]}-${sorted[j]}` : String(sorted[i]))
		i = j
	}
	return runs.join(', ')
}

/** what the event does to the reading frame of the isoform; blank when unknown */
export function getEventEffect(e: SampleSpliceEvent): string {
	if (e.inFrame == undefined) return ''
	return e.inFrame ? 'In frame' : 'Frameshift'
}

/** The region to show an event in: its junction, with room for the exons at its ends. The room is less for a
 * junction so long that the region would be more than the junction track shows, and the region ends at the ends of
 * the chromosome, of chrLength bp when given: the browser does not open at a region beyond them */
export function getEventLocus(e: SampleSpliceEvent, chrLength?: number): Locus {
	const length = e.stop - e.start
	const pad = Math.max(
		0,
		Math.min(Math.max(LOCUS_PAD, Math.round(length * LOCUS_PAD_FRACTION)), Math.floor((LOCUS_MAX - length) / 2))
	)
	const stop = e.stop + pad
	return { chr: e.chr, start: Math.max(0, e.start - pad), stop: chrLength ? Math.min(stop, chrLength) : stop }
}

/** how the events were chosen, e.g. "At least 5 reads and 10% of the event in the sample; in at most 46 of 922 samples" */
export function getCriteriaText(c: SampleSpliceEventCriteria = {}): string {
	const parts: string[] = []
	const inSample = [
		c.minReads != undefined ? `${c.minReads} reads` : '',
		c.minPct != undefined ? `${c.minPct}% of the event` : ''
	].filter(Boolean)
	if (inSample.length) parts.push(`at least ${inSample.join(' and ')} in the sample`)
	if (c.maxCohortCount != undefined)
		parts.push(
			`in at most ${c.maxCohortCount.toLocaleString()}` +
				(c.cohortSize != undefined ? ` of ${c.cohortSize.toLocaleString()}` : '') +
				' samples'
		)
	if (!parts.length) return ''
	const text = parts.join('; ')
	return text.charAt(0).toUpperCase() + text.slice(1)
}

/** the events shown on the face: the first of each gene, as one variant can make several junctions of a gene */
export function getFaceEvents(events: SampleSpliceEvent[]): SampleSpliceEvent[] {
	const genes = new Set<string>()
	const first: SampleSpliceEvent[] = []
	for (const e of events) {
		if (genes.has(e.gene)) continue
		genes.add(e.gene)
		first.push(e)
		if (first.length == FACE_ROWS) break
	}
	return first
}

/** the face of the tile: the first events; nothing for a sample without a file, as before the files */
export function renderSplicingFace(face: any, data: SplicingData) {
	if (!data.events) return
	const div = face.append('div').attr('data-testid', 'sjpp-sampleview-splicing-face').style('padding', '6px 4px 0')
	if (!data.events.length) {
		div.append('div').style('color', NOTE_COLOR).text('No notable splice events')
		return
	}
	const shown = getFaceEvents(data.events)
	for (const e of shown) {
		const line = div
			.append('div')
			.style('display', 'flex')
			.style('align-items', 'baseline')
			.style('gap', '6px')
			.style('margin-bottom', '4px')
			.style('white-space', 'nowrap')
			.attr('title', getEventTitle(e, data.criteria))
		line
			.append('span')
			.attr('data-testid', 'sjpp-sampleview-splicing-label')
			.style('flex', '1')
			.style('overflow', 'hidden')
			.style('text-overflow', 'ellipsis')
			.html(getLabelHtml(e))
		if (e.variant) line.append('span').style('flex', 'none').html(getVariantBadgeHtml(e))
		line
			.append('span')
			.style('flex', 'none')
			.style('font-size', '0.85em')
			.style('color', CHANGE_COLOR)
			.text(`${Math.round(e.pct)}%`)
	}
	const more = data.events.length - shown.length
	if (more > 0)
		div
			.append('div')
			.attr('data-testid', 'sjpp-sampleview-splicing-more')
			.style('color', NOTE_COLOR)
			.style('font-size', '0.75em')
			.style('margin', '4px 0')
			.text(`+${more} more, click to see all`)
}

/** the label of an event, with the gene in bold and the change in gray, e.g. TP53 exon 7 skipping */
function getLabelHtml(e: SampleSpliceEvent): string {
	return (
		`<span style="font-weight:600">${escapeHtml(e.gene)}</span> ` +
		`<span style="color:${CHANGE_COLOR}">${escapeHtml(getEventChange(e))}</span>`
	)
}

/** marks an event with a variant of the sample at one of its splice sites; the variant name is from the file */
function getVariantBadgeHtml(e: SampleSpliceEvent): string {
	return (
		`<span data-testid="sjpp-sampleview-splicing-variant" title="${escapeHtml(getVariantTitle(e))}" ` +
		`style="font-size:0.75em;color:white;background:${VARIANT_COLOR};border-radius:3px;padding:0 4px">variant</span>`
	)
}

function getVariantTitle(e: SampleSpliceEvent): string {
	const v = e.variant!
	const where = v.distance ? `${v.distance} bp from a splice site of the event` : 'at a splice site of the event'
	return `${v.name}, a variant of this sample ${where}`
}

/** the tooltip of an event on the face */
function getEventTitle(e: SampleSpliceEvent, criteria?: SampleSpliceEventCriteria): string {
	const lines = [
		`${e.gene} ${getEventChange(e)} (${e.isoform})`,
		[getEventEffect(e), `${e.pct}% of the event, ${e.reads.toLocaleString()} reads`].filter(Boolean).join(', '),
		getCohortText(e, criteria)
	]
	if (e.variant) lines.push(getVariantTitle(e))
	return lines.join('\n')
}

/** e.g. "in 3 of 922 samples" */
function getCohortText(e: SampleSpliceEvent, criteria?: SampleSpliceEventCriteria): string {
	const of = criteria?.cohortSize != undefined ? ` of ${criteria.cohortSize.toLocaleString()}` : ''
	return e.cohortCount == 1 ? `in this sample only${of ? `,${of} samples` : ''}` : `in ${e.cohortCount}${of} samples`
}

/** what the events are and how they were chosen, e.g. "Exon skipping and alternative splice sites of this sample that
 * few other samples have, those of Cancer Gene Census genes first. At least 5 reads and ... samples." */
function getDescription(criteria?: SampleSpliceEventCriteria): string {
	const cutoffs = getCriteriaText(criteria)
	return (
		'Exon skipping and alternative splice sites of this sample that few other samples have' +
		(criteria?.priorityGenes ? `, those of ${criteria.priorityGenes} genes first` : '') +
		(cutoffs ? `. ${cutoffs}.` : '.')
	)
}

/** at the top of the expanded tile of a sample without notable events, above its junction track */
export function renderNoSplicingEvents(holder: any, data: SplicingData) {
	holder
		.append('div')
		.attr('data-testid', 'sjpp-sampleview-splicing-none')
		.style('color', NOTE_COLOR)
		.style('font-size', '0.85em')
		.style('padding', '5px')
		.text(`No notable splice events. Looked for: ${getDescription(data.criteria)}`)
}

/** The expanded tile of a sample with events: how they were chosen, the table of the events, and under it the junction
 * track of the sample at the event of the chosen row, the first to start with. showEvent() puts the track of an event
 * into the holder that it is given */
export function renderSplicingEvents(
	holder: any,
	data: SplicingData,
	showEvent: (browserHolder: any, event: SampleSpliceEvent) => void | Promise<void>
) {
	const events = data.events || []
	const div = holder.append('div').attr('data-testid', 'sjpp-sampleview-splicing-events').style('padding', '5px')
	div
		.append('div')
		.style('color', NOTE_COLOR)
		.style('font-size', '0.85em')
		.style('margin-bottom', '6px')
		.text(`${getDescription(data.criteria)} Click a row to see its junctions.`)
	const hasVariant = events.some(e => e.variant)
	const hasEffect = events.some(e => e.inFrame != undefined)
	const columns: any[] = [{ label: 'Gene' }, { label: 'Event' }]
	if (hasEffect) columns.push({ label: 'Reading frame' })
	columns.push(
		{
			label: '% in sample',
			align: 'right',
			tooltip:
				'Of the reads of the event and of the junctions of the isoform that it replaces, the percentage of the event'
		},
		{ label: 'Reads', align: 'right', tooltip: 'Reads of the junction in this sample' },
		{
			label: 'Samples',
			align: 'right',
			tooltip:
				'Samples with the event at the same cutoffs, this one included' +
				(data.criteria?.cohortSize != undefined ? `, of ${data.criteria.cohortSize.toLocaleString()}` : '')
		}
	)
	if (hasVariant)
		columns.push({
			label: 'Variant',
			tooltip:
				'The SNV or indel of this sample nearest to a splice site of the event' +
				(data.criteria?.variantWindow != undefined ? `, within ${data.criteria.variantWindow} bp` : '')
		})
	columns.push({ label: 'Isoform', tooltip: 'The isoform that the exons and splice sites of the event are of' })
	const rows = events.map(e => {
		const cells: any[] = [
			{ html: `<span style="font-weight:600">${escapeHtml(e.gene)}</span>` },
			{ value: getEventChange(e) }
		]
		if (hasEffect) cells.push({ value: getEventEffect(e) })
		cells.push({ value: `${e.pct}%` }, { value: e.reads.toLocaleString() }, { value: e.cohortCount.toLocaleString() })
		if (hasVariant)
			cells.push(
				e.variant
					? { html: `<span title="${escapeHtml(getVariantTitle(e))}">${escapeHtml(e.variant.name)}</span>` }
					: { value: '' }
			)
		cells.push({ value: e.isoform + (e.defaultIsoform ? '' : ' (not the default isoform)') })
		return cells
	})
	const browser = div.append('div').attr('data-testid', 'sjpp-sampleview-splicing-browser').style('margin-top', '10px')
	const title = browser.append('div').style('font-weight', 600).style('margin-bottom', '4px')
	const browserHolder = browser.append('div')
	/* shown: the latest show() call. showing: the showEvent() calls so far, which run one after another, as a call
	may remove the track of the call before (see the RNA splicing tile). A call that is no longer the latest when
	its turn comes is skipped, and one that fails later does not report in the place of the event shown since */
	let shown = 0
	let showing: Promise<void> = Promise.resolve()
	const show = (i: number) => {
		const call = ++shown
		const e = events[i]
		title.text(`${e.gene} ${getEventChange(e)}`)
		// the track of the row before is taken out of the page
		for (const child of [...browserHolder.node().children]) child.remove()
		showing = showing.then(async () => {
			if (call != shown) return
			try {
				await showEvent(browserHolder, e)
			} catch (err: any) {
				if (call != shown) return
				browserHolder
					.append('div')
					.attr('data-testid', 'sjpp-sampleview-splicing-error')
					.style('color', ERROR_COLOR)
					.text(`Error: ${err?.message || err}`)
			}
		})
		return showing
	}
	const tableDiv = div.insert('div', () => browser.node())
	/* the row of the shown event, and its background before it was highlighted (that of a striped row). The table
	styles a chosen row when its radio button changes, which the row chosen before does not hear of */
	let chosen: { tr: HTMLElement; background: string } | undefined
	const highlight = (tr: HTMLElement | null) => {
		if (chosen) chosen.tr.style.backgroundColor = chosen.background
		chosen = tr ? { tr, background: tr.style.backgroundColor } : undefined
		if (tr) tr.style.backgroundColor = SELECTED_ROW_COLOR
	}
	renderTable({
		// above the junction track
		div: tableDiv,
		columns,
		rows,
		showLines: false,
		striped: true,
		maxHeight: '30vh',
		singleMode: true,
		noRadioBtn: true,
		selectedRows: [0],
		// the table is at the top of the tile: the page does not scroll to its chosen row
		noAutoScroll: true,
		noButtonCallback: (i: number, node: HTMLElement) => {
			highlight(node.closest('tr'))
			show(i)
		},
		dataTestId: 'sjpp-sampleview-splicing-rows'
	})
	highlight(tableDiv.select('tbody tr').node())
	return show(0)
}
