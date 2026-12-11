import tape from 'tape'
import { select } from 'd3-selection'
import type { SampleSpliceEvent } from '#types'
import {
	getEventChange,
	getEventEffect,
	getEventLocus,
	getCriteriaText,
	getFaceEvents,
	renderSplicingFace,
	renderSplicingEvents,
	renderNoSplicingEvents
} from '../sampleView.splicing.ts'
import { getSampleTools } from '../sampleView.tiles.ts'

/*
Tests:
	getEventChange(): exon skipping by exon numbers, alternative splice sites by distance
	getEventEffect() and getEventLocus()
	getCriteriaText(): the cutoffs of a file, those given
	getFaceEvents(): the first event of each gene
	renderSplicingFace(): the first events, a variant badge, a note of the rest
	renderSplicingFace(): a sample without events, and a sample without a file
	renderSplicingEvents(): the table of the events, with the columns that the events have
	renderSplicingEvents(): the junction track of the first event, then of the row clicked
	renderSplicingEvents(): the tracks of clicked rows are shown one after another
	renderSplicingEvents(): a junction track that fails to show is reported in its place
	renderNoSplicingEvents(): what was looked for
	the RNA splicing tile: a sample with events expands to its events and a browser at the event
	the RNA splicing tile: a sample without events or without a file expands to the browser of the sample
*/

const criteria = {
	minReads: 5,
	minPct: 10,
	maxCohortCount: 46,
	cohortSize: 922,
	priorityGenes: 'Cancer Gene Census',
	variantWindow: 30
}

function event(more: Partial<SampleSpliceEvent> = {}): SampleSpliceEvent {
	return {
		gene: 'RB1',
		priority: true,
		type: 'exonskip',
		chr: 'chr13',
		start: 48463834,
		stop: 48465204,
		strand: '+',
		isoform: 'ENST00000267163',
		defaultIsoform: true,
		skippedExons: [22],
		inFrame: true,
		annotated: false,
		reads: 6,
		pct: 12,
		cohortCount: 1,
		...more
	}
}

const rb1 = event({ variant: { name: 'X775_splice', class: 'L', pos: 48465112, distance: 2 } })
const nsd2 = event({
	gene: 'NSD2',
	type: 'a5ss',
	chr: 'chr4',
	start: 1900000,
	stop: 1950000,
	isoform: 'ENST00000508803',
	defaultIsoform: false,
	skippedExons: undefined,
	siteDistance: 1464,
	siteIn: 'intron',
	inFrame: false,
	reads: 1289,
	pct: 93.6,
	cohortCount: 3
})
const nsd2b = { ...nsd2, start: 1900100, siteDistance: 481, siteIn: 'exon' as const, reads: 244, pct: 75 }
const tp53 = event({
	gene: 'TP53',
	chr: 'chr17',
	start: 7670000,
	stop: 7673000,
	skippedExons: [5, 6, 7, 9],
	inFrame: undefined
})

/** after the pending promise callbacks, e.g. those that show the track of a clicked row */
function tick() {
	return new Promise(resolve => setTimeout(resolve, 0))
}

function getHolder() {
	return select(document.body).append('div').style('width', '900px')
}

tape('\n', function (test) {
	test.comment('-***- plots/sampleView.splicing -***-')
	test.end()
})

tape('getEventChange(): exon skipping by exon numbers, alternative splice sites by distance', function (test) {
	test.equal(getEventChange(rb1), 'exon 22 skipping', 'Should name one skipped exon.')
	test.equal(getEventChange(tp53), 'exons 5-7, 9 skipping', 'Should join the exons that follow each other.')
	test.equal(getEventChange(event({ skippedExons: [8, 7] })), 'exons 7-8 skipping', 'Should order the exons by number.')
	test.equal(getEventChange(event({ skippedExons: undefined })), 'exon skipping', 'Should do without exon numbers.')
	test.equal(getEventChange(nsd2), "alt. 5' site 1,464 bp into intron", "Should describe an alternative 5' site.")
	test.equal(
		getEventChange(event({ type: 'a3ss', siteDistance: 12, siteIn: 'exon' })),
		"alt. 3' site 12 bp into exon",
		"Should describe an alternative 3' site in the exon."
	)
	test.equal(
		getEventChange(event({ type: 'a3ss', siteDistance: 12, siteIn: undefined })),
		"alt. 3' site 12 bp away",
		'Should not say where the site is when the file does not tell.'
	)
	test.equal(
		getEventChange(event({ type: 'a3ss', siteDistance: undefined })),
		"alt. 3' site",
		'Should do without the distance.'
	)
	test.end()
})

tape('getEventEffect() and getEventLocus()', function (test) {
	test.equal(getEventEffect(rb1), 'In frame', 'Should say that the event keeps the frame.')
	test.equal(getEventEffect(nsd2), 'Frameshift', 'Should say that the event shifts the frame.')
	test.equal(getEventEffect(tp53), '', 'Should say nothing when the frame is unknown.')
	test.deepEqual(
		getEventLocus(rb1),
		{ chr: 'chr13', start: 48463834 - 411, stop: 48465204 + 411 },
		'Should pad the junction by a fraction of its length on each side.'
	)
	test.deepEqual(
		getEventLocus(event({ start: 100, stop: 300 })),
		{ chr: 'chr13', start: 0, stop: 500 },
		'Should pad a short junction by a least distance, and not start before the chromosome.'
	)
	test.deepEqual(
		getEventLocus(event({ start: 85624, stop: 194135 }), 209709),
		{ chr: 'chr13', start: 85624 - 32553, stop: 209709 },
		'Should end at the end of a chromosome of a given length.'
	)
	test.deepEqual(
		getEventLocus(event({ start: 1000000, stop: 2500000 })),
		{ chr: 'chr13', start: 750000, stop: 2750000 },
		'Should pad a long junction by less, to the most bp that the junction track shows.'
	)
	test.deepEqual(
		getEventLocus(event({ start: 1000000, stop: 3500000 })),
		{ chr: 'chr13', start: 1000000, stop: 3500000 },
		'Should not pad a junction of more bp than that.'
	)
	test.end()
})

tape('getCriteriaText(): the cutoffs of a file, those given', function (test) {
	test.equal(
		getCriteriaText(criteria),
		'At least 5 reads and 10% of the event in the sample; in at most 46 of 922 samples',
		'Should give the cutoffs in the sample and in the cohort.'
	)
	test.equal(
		getCriteriaText({ minReads: 5 }),
		'At least 5 reads in the sample',
		'Should give only the cutoffs of the file.'
	)
	test.equal(getCriteriaText({ maxCohortCount: 3 }), 'In at most 3 samples', 'Should do without the cohort size.')
	test.equal(getCriteriaText({}), '', 'Should be blank for a file without cutoffs.')
	test.equal(getCriteriaText(), '', 'Should be blank without criteria.')
	test.end()
})

tape('getFaceEvents(): the first event of each gene', function (test) {
	const events = [rb1, nsd2, nsd2b, tp53]
	test.deepEqual(getFaceEvents(events), [rb1, nsd2, tp53], 'Should take the first event of each gene, in order.')
	const many = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map(gene => event({ gene }))
	test.deepEqual(
		getFaceEvents(many).map(e => e.gene),
		['A', 'B', 'C', 'D', 'E'],
		'Should take five events at most.'
	)
	test.end()
})

tape('renderSplicingFace(): the first events, a variant badge, a note of the rest', function (test) {
	const holder = getHolder()
	renderSplicingFace(holder, { events: [rb1, nsd2, nsd2b, tp53], criteria })
	const labels = holder.selectAll('[data-testid="sjpp-sampleview-splicing-label"]').nodes() as HTMLElement[]
	test.deepEqual(
		labels.map(n => n.textContent),
		['RB1 exon 22 skipping', "NSD2 alt. 5' site 1,464 bp into intron", 'TP53 exons 5-7, 9 skipping'],
		'Should list the first event of each gene, by gene and change.'
	)
	test.equal(select(labels[0]).select('span').style('font-weight'), '600', 'Should have the gene in bold.')
	const badges = holder.selectAll('[data-testid="sjpp-sampleview-splicing-variant"]').nodes() as HTMLElement[]
	test.equal(badges.length, 1, 'Should mark only the event with a variant.')
	test.equal(
		badges[0].getAttribute('title'),
		'X775_splice, a variant of this sample 2 bp from a splice site of the event',
		'Should name the variant and its distance in the tooltip of the badge.'
	)
	const lines = holder.selectAll('[data-testid="sjpp-sampleview-splicing-face"] > div').nodes() as HTMLElement[]
	test.ok(lines[0].innerText.endsWith('12%'), 'Should end a line with the percentage of the event.')
	test.ok(lines[1].innerText.endsWith('94%'), 'Should round the percentage.')
	test.equal(
		lines[1].getAttribute('title'),
		"NSD2 alt. 5' site 1,464 bp into intron (ENST00000508803)\nFrameshift, 93.6% of the event, 1,289 reads\nin 3 of 922 samples",
		'Should have the isoform, frame, reads and samples of an event in the tooltip of its line.'
	)
	test.ok(
		(lines[0].getAttribute('title') || '').includes('in this sample only, of 922 samples'),
		'Should say when the event is of this sample only.'
	)
	test.equal(
		holder.select('[data-testid="sjpp-sampleview-splicing-more"]').text(),
		'+1 more, click to see all',
		'Should note the events that are not on the face.'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderSplicingFace(): a sample without events, and a sample without a file', function (test) {
	const holder = getHolder()
	renderSplicingFace(holder, { events: [], criteria })
	test.equal(
		holder.select('[data-testid="sjpp-sampleview-splicing-face"]').text(),
		'No notable splice events',
		'Should say that a sample with a file has no events.'
	)
	test.ok(holder.select('[data-testid="sjpp-sampleview-splicing-more"]').empty(), 'Should have no note of more.')
	const blank = getHolder()
	renderSplicingFace(blank, {})
	test.equal(
		(blank.node() as HTMLElement).childNodes.length,
		0,
		'Should leave the face blank for a sample without a file.'
	)
	if (test['_ok']) {
		holder.remove()
		blank.remove()
	}
	test.end()
})

function getTable(holder: any) {
	const table = holder.select('[data-testid="sjpp-sampleview-splicing-rows"]')
	const headers = table
		.selectAll('thead th')
		.nodes()
		.map(n => n.textContent.trim())
		.filter(Boolean)
	const rows = table
		.selectAll('tbody tr')
		.nodes()
		.map(tr =>
			(select(tr).selectAll('td').nodes() as HTMLElement[])
				.map(td => (td.textContent || '').trim())
				// without the hidden cell of the radio button of a row
				.slice(-headers.length)
		)
	return { table, headers, rows }
}

tape('renderSplicingEvents(): the table of the events, with the columns that the events have', async function (test) {
	const holder = getHolder()
	await renderSplicingEvents(holder, { events: [rb1, nsd2, tp53], criteria }, () => {})
	test.ok(
		holder
			.select('[data-testid="sjpp-sampleview-splicing-events"]')
			.text()
			.startsWith(
				'Exon skipping and alternative splice sites of this sample that few other samples have, those of Cancer ' +
					'Gene Census genes first. At least 5 reads and 10% of the event in the sample; in at most 46 of 922 ' +
					'samples. Click a row to see its junctions.'
			),
		'Should say what the events are and how they were chosen.'
	)
	const { headers, rows } = getTable(holder)
	test.deepEqual(
		headers,
		['Gene', 'Event', 'Reading frame', '% in sample', 'Reads', 'Samples', 'Variant', 'Isoform'],
		'Should have the columns of the events, with their frame and variant.'
	)
	test.deepEqual(
		rows,
		[
			['RB1', 'exon 22 skipping', 'In frame', '12%', '6', '1', 'X775_splice', 'ENST00000267163'],
			[
				'NSD2',
				"alt. 5' site 1,464 bp into intron",
				'Frameshift',
				'93.6%',
				'1,289',
				'3',
				'',
				'ENST00000508803 (not the default isoform)'
			],
			['TP53', 'exons 5-7, 9 skipping', '', '12%', '6', '1', '', 'ENST00000267163']
		],
		'Should have a row per event, in the order of the file.'
	)

	const plain = getHolder()
	await renderSplicingEvents(plain, { events: [{ ...tp53 }] }, () => {})
	test.deepEqual(
		getTable(plain).headers,
		['Gene', 'Event', '% in sample', 'Reads', 'Samples', 'Isoform'],
		'Should have no frame or variant column when no event has one.'
	)
	test.ok(
		plain
			.select('[data-testid="sjpp-sampleview-splicing-events"]')
			.text()
			.startsWith('Exon skipping and alternative splice sites of this sample that few other samples have. Click a row'),
		'Should do without the criteria of a file that has none.'
	)
	if (test['_ok']) {
		holder.remove()
		plain.remove()
	}
	test.end()
})

tape('renderSplicingEvents(): the junction track of the first event, then of the row clicked', async function (test) {
	const holder = getHolder()
	const shown: { event: SampleSpliceEvent; holder: any }[] = []
	await renderSplicingEvents(holder, { events: [rb1, nsd2, tp53], criteria }, (browserHolder, e) => {
		shown.push({ event: e, holder: browserHolder })
		// as a child plot of sample view, which stays in the holder until another is shown
		browserHolder.append('div').attr('class', 'sjpp-test-track').text(e.gene)
	})
	test.deepEqual(
		shown.map(s => s.event.gene),
		['RB1'],
		'Should show the junctions of the first event to start with.'
	)
	const browser = holder.select('[data-testid="sjpp-sampleview-splicing-browser"]')
	test.equal(shown[0].holder.node().parentNode, browser.node(), 'Should show them in the browser part of the tile.')
	test.ok(
		(browser.node() as HTMLElement).compareDocumentPosition(getTable(holder).table.node()) &
			Node.DOCUMENT_POSITION_PRECEDING,
		'Should have the table above the browser.'
	)
	test.equal(browser.select('div').text(), 'RB1 exon 22 skipping', 'Should title the browser by the event.')

	const { table } = getTable(holder)
	const trs = table.selectAll('tbody tr').nodes()
	test.equal(trs[0].style.backgroundColor, 'rgb(254, 243, 199)', 'Should highlight the row of the first event.')
	trs[1].click()
	await tick()
	test.deepEqual(
		shown.map(s => s.event.gene),
		['RB1', 'NSD2'],
		'Should show the junctions of the event of a clicked row.'
	)
	test.deepEqual(
		(browser.selectAll('.sjpp-test-track').nodes() as HTMLElement[]).map(n => n.textContent),
		['NSD2'],
		'Should take the track of the row before out of the tile.'
	)
	test.equal(browser.select('div').text(), "NSD2 alt. 5' site 1,464 bp into intron", 'Should retitle the browser.')
	test.equal(trs[1].style.backgroundColor, 'rgb(254, 243, 199)', 'Should highlight the clicked row.')
	test.equal(trs[0].style.backgroundColor, '', 'Should no longer highlight the first row.')
	trs[2].click()
	test.equal(trs[2].style.backgroundColor, 'rgb(254, 243, 199)', 'Should highlight the row clicked next.')
	test.equal(trs[1].style.backgroundColor, 'rgb(245, 245, 245)', 'Should give a striped row its stripe back.')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderSplicingEvents(): the tracks of clicked rows are shown one after another', async function (test) {
	const holder = getHolder()
	const calls: string[] = []
	let running = 0
	let overlapped = false
	let release: (() => void) | undefined
	await renderSplicingEvents(holder, { events: [rb1, nsd2, tp53], criteria }, async (_browserHolder, e) => {
		calls.push(e.gene)
		if (running++) overlapped = true
		// NSD2 stays pending until released, as a track that is being shown
		if (e.gene == 'NSD2') await new Promise<void>(resolve => (release = resolve))
		running--
	})
	const trs = getTable(holder).table.selectAll('tbody tr').nodes()
	trs[1].click()
	await tick()
	trs[2].click()
	trs[0].click()
	await tick()
	test.deepEqual(calls, ['RB1', 'NSD2'], 'Should not show another track while one is being shown.')
	release!()
	await tick()
	test.deepEqual(
		calls,
		['RB1', 'NSD2', 'RB1'],
		'Should then show the track of the row clicked last, and skip that of a row clicked before it.'
	)
	test.notOk(overlapped, 'Should not have shown two tracks at a time.')
	test.equal(
		holder.select('[data-testid="sjpp-sampleview-splicing-browser"] div').text(),
		'RB1 exon 22 skipping',
		'Should title the browser by the row clicked last.'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderSplicingEvents(): a junction track that fails to show is reported in its place', async function (test) {
	const holder = getHolder()
	let release: (() => void) | undefined
	await renderSplicingEvents(holder, { events: [rb1, nsd2], criteria }, async (browserHolder, e) => {
		if (e.gene == 'RB1') throw new Error('no junction data')
		// stays pending until released, as a track that is loading
		await new Promise<void>(resolve => (release = resolve))
		throw 'late failure'
	})
	const errors = () =>
		(holder.selectAll('[data-testid="sjpp-sampleview-splicing-error"]').nodes() as HTMLElement[]).map(
			n => n.textContent
		)
	test.deepEqual(errors(), ['Error: no junction data'], 'Should report the failure under the table.')
	const trs = getTable(holder).table.selectAll('tbody tr').nodes()
	trs[1].click()
	test.deepEqual(errors(), [], 'Should take the error out when another row is clicked.')
	// its track is being shown when the first row is clicked again
	await tick()
	trs[0].click()
	release!()
	await tick()
	test.deepEqual(
		errors(),
		['Error: no junction data'],
		'Should not report the late failure of a row in the place of the row clicked since.'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderNoSplicingEvents(): what was looked for', function (test) {
	const holder = getHolder()
	renderNoSplicingEvents(holder, { events: [], criteria })
	test.equal(
		holder.select('[data-testid="sjpp-sampleview-splicing-none"]').text(),
		'No notable splice events. Looked for: Exon skipping and alternative splice sites of this sample that few ' +
			'other samples have, those of Cancer Gene Census genes first. At least 5 reads and 10% of the event in ' +
			'the sample; in at most 46 of 922 samples.',
		'Should say that there are none, and what was looked for.'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

function getSplicingTool(junction: any = { sampleEvents: true }) {
	return getSampleTools({ queries: { junction } }).find(t => t.key == 'rnaSplicing')!
}

tape(
	'the RNA splicing tile: a sample with events expands to its events and a browser at the event',
	async function (test) {
		const sample = { sampleId: 1, sampleName: 'S1' }
		const mounted: { holder: any; key: string; config: any }[] = []
		// what was done with the child plots of sample view, in order
		const done: string[] = []
		// the plots of the app: the child plots of sample view are among them
		const plots: any[] = []
		const ctx: any = {
			termdbConfig: { queries: { junction: { sampleEvents: true }, snvindel: {} } },
			config: { id: 'sv' },
			app: { getState: () => ({ plots }) },
			// chr4 ends within the region of the event of NSD2
			genome: { chrlookup: { CHR4: { len: 1960000 } } },
			mountChildPlot: async (holder, key, config) => {
				done.push(`mount ${key}`)
				mounted.push({ holder, key, config })
			},
			unmountChildPlots: async (keyPrefix, exceptKey) => void done.push(`unmount ${keyPrefix} but ${exceptKey}`)
		}
		const holder = getHolder()
		await getSplicingTool().renderExpanded(holder, { events: [rb1, nsd2], criteria }, [sample], ctx, sample)
		test.equal(getTable(holder).rows.length, 2, 'Should list the events of the sample.')
		test.equal(mounted.length, 1, 'Should mount one child plot, of the first event.')
		test.equal(
			mounted[0].key,
			'rnaSplicing:S1:chr13:48463423-48465615',
			'Should key the child plot by the sample and the region of the event.'
		)
		test.equal(
			mounted[0].holder.node().parentNode,
			holder.select('[data-testid="sjpp-sampleview-splicing-browser"]').node(),
			'Should mount it under the table.'
		)
		const config = mounted[0].config
		test.equal(config.chartType, 'genomeBrowser', 'Should be a genome browser.')
		test.deepEqual(
			config.geneSearchResult,
			{ chr: 'chr13', start: 48463423, stop: 48465615 },
			'Should start the browser at the event.'
		)
		test.equal(config.blockIsProteinMode, false, 'Should start it in genomic mode.')
		test.deepEqual(
			config.tracks,
			[{ type: 'j2', sampleName: 'S1' }],
			'Should have the junction track of the sample as its track.'
		)
		test.deepEqual(
			config.snvindel,
			{ shown: false, sampleName: 'S1' },
			'Should offer the mutation track of the sample, hidden to start with.'
		)

		// the mutation track was switched on in the browser of the first event, and in that of another sample view
		plots.push(
			{ parentId: 'sv', childKey: mounted[0].key, snvindel: { shown: true } },
			{ parentId: 'other', childKey: 'rnaSplicing:S1:chr1:1-2', snvindel: { shown: true } }
		)
		getTable(holder).table.selectAll('tbody tr').nodes()[1].click()
		await tick()
		test.equal(mounted.length, 2, 'Should mount the child plot of the event of a clicked row.')
		test.equal(
			mounted[1].config.snvindel.shown,
			true,
			'Should keep the mutation track on from the browser of the event shown before.'
		)
		plots.shift()
		getTable(holder).table.selectAll('tbody tr').nodes()[0].click()
		await tick()
		test.equal(
			mounted[2].config.snvindel.shown,
			false,
			'Should not show it for the choice made in the browser of another sample view.'
		)
		mounted.pop()
		done.splice(-2)
		test.equal(mounted[1].key, 'rnaSplicing:S1:chr4:1885000-1960000', 'Should key it by its own region.')
		test.deepEqual(
			mounted[1].config.geneSearchResult,
			{ chr: 'chr4', start: 1885000, stop: 1960000 },
			'Should start it at its event, in a region that ends at the end of the chromosome.'
		)
		test.deepEqual(
			done,
			[
				'unmount rnaSplicing:S1: but rnaSplicing:S1:chr13:48463423-48465615',
				'mount rnaSplicing:S1:chr13:48463423-48465615',
				'unmount rnaSplicing:S1: but rnaSplicing:S1:chr4:1885000-1960000',
				'mount rnaSplicing:S1:chr4:1885000-1960000'
			],
			'Should first remove the child plots of the other events of the sample, so that only one is kept.'
		)
		if (test['_ok']) holder.remove()
		test.end()
	}
)

tape(
	'the RNA splicing tile: a sample without events or without a file expands to the browser of the sample',
	async function (test) {
		const sample = { sampleId: 1, sampleName: 'S1' }
		for (const [name, data, junction] of [
			['a sample without events', { events: [], criteria }, { sampleEvents: true }],
			['a sample without a file', {}, { sampleEvents: true }],
			['a dataset without the files', {}, {}]
		] as [string, any, any][]) {
			const mounted: { holder: any; key: string; config: any }[] = []
			const ctx: any = {
				termdbConfig: { queries: { junction } },
				mountChildPlot: async (holder, key, config) => void mounted.push({ holder, key, config })
			}
			const holder = getHolder()
			await getSplicingTool(junction).renderExpanded(holder, data, [sample], ctx, sample)
			test.equal(mounted.length, 1, `Should mount one child plot for ${name}.`)
			test.equal(mounted[0].key, 'rnaSplicing:S1', `Should key it by the sample for ${name}.`)
			test.equal(mounted[0].holder, holder, `Should mount it in the expanded tile for ${name}.`)
			test.equal(
				mounted[0].config.geneSearchResult,
				undefined,
				`Should start the browser with its gene search for ${name}.`
			)
			test.equal(
				!holder.select('[data-testid="sjpp-sampleview-splicing-none"]').empty(),
				Array.isArray(data.events),
				`Should say that there are no events only for a sample with a file: ${name}.`
			)
			test.ok(
				holder.select('[data-testid="sjpp-sampleview-splicing-rows"]').empty(),
				`Should have no table for ${name}.`
			)
			if (test['_ok']) holder.remove()
		}
		test.end()
	}
)
