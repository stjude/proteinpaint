import tape from 'tape'
import { select } from 'd3-selection'
import { dtsnvindel, dtfusionrna, dtsv, dtitd, dtcnv } from '#shared/common.js'
import { getDriverRows, renderDriverFace, renderDriverTable } from '../sampleView.drivers.ts'
import { getSampleTools } from '../sampleView.tiles.ts'

/*
Tests:
	getDriverRows(): labels by dt, evidence, type, sources, VAF, origin, one row per alteration
	getDriverRows(): an enhancer gain by cnv and by sv
	getDriverRows(): a likely cause of hypermutation, by snvindel and by cnv
	getDriverRows(): one row per alteration, by the genes of a fusion or sv and the segment of a cnv
	getDriverRows(): germline origin codes, VAF of a totalCount and of string counts
	renderDriverFace(): top events, a note of the rest, no sources but in the tooltip, hypermutated note
	renderDriverFace(): the note of the drivers beyond the face, by MMR, T1 and T2, at the bottom
	the label of a driver: the gene in bold and the change in gray, on the face and in the table, as text
	renderDriverFace() and renderDriverTable() of a sample without driver events
	renderDriverFace() of a hypermutated sample without driver events, and without a cause of the kb
	a hypermutated sample with an MMR alteration: MMR badge on the face, note in smaller text on the face and table
	a cause other than MMR: POL, a label of a dataset as text, a label that the kb does not list, a kb of no causes
	renderDriverTable(): the color of tier 2, of enough contrast
	renderDriverTable(): rows, VAF and origin columns, credit links, hypermutated note
	renderDriverTable(): the VAF of the first field with reads, named when the sample has several fields
	getSampleTools(): the drivers tool only for a dataset that ranks drivers
*/

const sources = [
	{
		id: 'hotspots',
		label: 'Cancer Hotspots',
		license: 'ODbL-1.0',
		licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
		url: 'https://www.cancerhotspots.org'
	},
	{ id: 'civic', label: 'CIViC', license: 'CC0-1.0', url: 'https://civicdb.org' }
]

/** the causes of hypermutation of the kb, as the response of a hypermutated sample lists them */
const causes = [
	{ label: 'MMR', title: 'an alteration of a mismatch repair gene' },
	{ label: 'POL', title: 'a mutation of the proofreading domain of POLE or POLD1' },
	{ label: 'MBD4', title: 'a loss of MBD4, a DNA glycosylase of base excision repair' }
]
const hypermutated = (snvindelCount: number) => ({ snvindelCount, threshold: 500, causes })

function tag(tier: 1 | 2, reason: string, ruleIds: string[], genes: string[] = []) {
	return { tier, reason, genes, ruleIds, sources: [...new Set(ruleIds.map(id => id.split(':')[0]))] }
}

/** a singleSampleMutation response with driver tags, in the order of the server */
function getData(more = {}) {
	return {
		mlst: [
			{
				dt: dtsnvindel,
				gene: 'KRAS',
				mname: 'G12D',
				class: 'M',
				vafs: [{ altCount: 30, refCount: 70 }],
				driver: tag(1, 'snv', ['hotspots:KRAS:G12', 'civic:6'], ['KRAS'])
			},
			{ dt: dtfusionrna, geneA: 'BCR', geneB: 'ABL1', driver: tag(1, 'fusion', ['civic:feature:1'], ['BCR', 'ABL1']) },
			{ dt: dtitd, chr: 'chr13', start: 28034091, stop: 28034132, driver: tag(1, 'itd', ['civic:55'], ['FLT3']) },
			{ dt: dtcnv, chr: 'chr2', start: 1, stop: 2, value: 2, driver: tag(1, 'amp', ['civic:8'], ['MYCN']) },
			{
				dt: dtsnvindel,
				gene: 'TP53',
				mname: 'X126_splice',
				class: false,
				origin: 'germline',
				driver: tag(1, 'snv', ['hotspots:TP53:X126'], ['TP53'])
			},
			{ dt: dtsv, chrA: 'chr11', posA: 1, chrB: 'chr9', posB: 2, driver: tag(2, 'fusion', ['civic:2'], ['KMT2A']) },
			{ dt: dtsv, chrA: 'chr9', posA: 2, chrB: 'chr11', posB: 1, driver: tag(2, 'fusion', ['civic:2'], ['KMT2A']) },
			{ dt: dtsnvindel, gene: 'NPM1', mname: 'S254Lfs*22', class: 'F', driver: tag(2, 'gene', ['civic:5'], ['NPM1']) },
			{ dt: dtsnvindel, gene: 'ABC', mname: 'R1H', class: 'M' }
		],
		driverRank: { kbVersion: 'v1', sources },
		...more
	}
}

function getHolder() {
	return select(document.body).append('div').style('width', '230px')
}

tape('\n', test => {
	test.comment('-***- plots/sampleView/drivers -***-')
	test.end()
})

tape('getDriverRows()', test => {
	const rows = getDriverRows(getData())
	test.deepEqual(
		rows.map(r => r.label),
		[
			'KRAS G12D',
			'BCR::ABL1 fusion',
			'FLT3 ITD',
			'MYCN amplification',
			'TP53 X126_splice',
			'KMT2A rearrangement',
			'NPM1 S254Lfs*22'
		],
		'Should label the driver events by dt, in the order of the server, leaving out the non-driver'
	)
	test.equal(rows[5].count, 2, 'Should show an sv seen by both breakpoints as one row of 2 events')
	test.equal(rows[0].evidence, 'Hotspot', 'Should give a Cancer Hotspots residue as a hotspot')
	test.equal(rows[6].evidence, 'Gene-level evidence', 'Should give the evidence of a gene-level rule')
	test.equal(rows[0].type, 'Missense', 'Should give the class of an snvindel')
	test.equal(rows[4].type, 'Splice', 'Should give a splice event of class false as splice')
	test.equal(rows[1].type, 'Fusion RNA', 'Should give the dt of another event')
	test.deepEqual(rows[0].sources, ['Cancer Hotspots', 'CIViC'], 'Should name the sources of the matched rules')
	test.equal(rows[0].vaf, 0.3, 'Should give the VAF')
	test.equal(rows[4].origin, 'germline', 'Should give the germline origin')
	test.equal(rows[1].vaf, undefined, 'Should give no VAF for an event without read counts')
	test.end()
})

tape('getDriverRows() of enhancer gains', test => {
	const enhancer = { ...tag(2, 'enhancer', ['curated:MYC-N-Me'], ['MYC']), locus: 'N-Me' }
	const rows = getDriverRows({
		mlst: [
			{ dt: dtcnv, chr: 'chr8', start: 129148100, stop: 129203799, value: 2.593, driver: enhancer },
			{ dt: dtsv, chrA: 'chr8', posA: 129157775, chrB: 'chr8', posB: 129187288, svtype: 'DUP', driver: enhancer }
		],
		driverRank: { kbVersion: 'v1', sources: [] }
	})
	test.deepEqual(
		rows.map(r => r.label),
		['MYC enhancer (N-Me) gain', 'MYC enhancer (N-Me) duplication'],
		'Should label a cnv and an sv over the locus by the gene that it activates'
	)
	test.equal(rows[0].evidence, 'Gain of a known enhancer', 'Should give the evidence of an enhancer rule')
	test.end()
})

tape('getDriverRows() of a likely cause of hypermutation', test => {
	const cause = { ...tag(1, 'gene', ['curated:PMS2-trunc'], ['PMS2']), cause: 'MMR' }
	const rows = getDriverRows({
		mlst: [
			{ dt: dtsnvindel, gene: 'PMS2', mname: 'E109Gfs*30', class: 'F', driver: cause },
			{ dt: dtcnv, chr: 'chr7', start: 5900000, stop: 6100000, value: -2, driver: { ...cause, reason: 'deepDel' } }
		],
		driverRank: { kbVersion: 'v1', sources: [], hypermutated: hypermutated(1060) }
	})
	test.deepEqual(
		rows.map(r => r.label),
		['PMS2 E109Gfs*30', 'PMS2 homozygous deletion'],
		'Should label the events by dt, as for another rule'
	)
	test.deepEqual(
		rows.map(r => r.evidence),
		['Likely cause of hypermutation', 'Likely cause of hypermutation'],
		'Should give a rule of a hypermutated sample as a likely cause of the hypermutation'
	)
	test.end()
})

tape('getDriverRows() by alteration', test => {
	const kmt2a = tag(2, 'fusion', ['civic:2'], ['KMT2A'])
	const sv = (geneA: string, geneB: string, driver: any) => ({ dt: dtsv, geneA, geneB, driver })
	const cnv = (start: number, stop: number) => ({
		dt: dtcnv,
		chr: 'chr9',
		start,
		stop,
		value: -2,
		driver: tag(1, 'deepDel', ['curated:2'], ['CDKN2A'])
	})
	const rows = getDriverRows({
		mlst: [
			sv('ETV6(+)', 'PDGFRA(-)', tag(2, 'fusion', ['civic:3'], ['PDGFRA'])),
			sv('KMT2A(+)', 'MLLT3(-)', kmt2a),
			sv('KMT2A(+)', 'AFF1(-)', kmt2a),
			sv('MLLT3(-)', 'KMT2A(+)', kmt2a),
			sv('IGHV3-53(-)', 'PVT1(+)', tag(1, 'sv', ['curated:3'], ['IGH', 'MYC'])),
			{ dt: dtfusionrna, geneA: 'IGH@', geneB: 'CRLF2', driver: tag(1, 'fusion', ['civic:10'], ['IGH', 'CRLF2']) },
			{ dt: dtfusionrna, geneA: 'CRLF2', geneB: 'IGH@', driver: tag(1, 'fusion', ['civic:10'], ['CRLF2', 'IGH']) },
			cnv(21900000, 22100000),
			cnv(21900000, 22100000),
			cnv(21950000, 22000000)
		],
		driverRank: { kbVersion: 'v1', sources: [] }
	})
	test.deepEqual(
		rows.map(r => `${r.label} x${r.count}`),
		[
			'ETV6::PDGFRA rearrangement x1',
			'KMT2A::MLLT3 rearrangement x2',
			'KMT2A::AFF1 rearrangement x1',
			'IGH::MYC rearrangement x1',
			'IGH@::CRLF2 fusion x2',
			'CDKN2A homozygous deletion x2',
			'CDKN2A homozygous deletion x1'
		],
		'Should label an sv by its genes and keep apart the alterations of a gene, merging the records of one alteration'
	)
	test.end()
})

tape('getDriverRows() of origin codes and VAF formats', test => {
	const driver = tag(1, 'snv', ['hotspots:KRAS:G12'], ['KRAS'])
	const rows = getDriverRows({
		mlst: [
			{ dt: dtsnvindel, gene: 'KRAS', mname: 'G12D', class: 'M', vorigin: 'GP', driver },
			{ dt: dtsnvindel, gene: 'KRAS', mname: 'G12V', class: 'M', origin: 'S', driver },
			{ dt: dtsnvindel, gene: 'KRAS', mname: 'G12C', class: 'M', vafs: [{ altCount: 25, totalCount: 100 }], driver },
			{ dt: dtsnvindel, gene: 'KRAS', mname: 'G12A', class: 'M', vafs: [{ altCount: '25', refCount: '75' }], driver }
		],
		driverRank: { kbVersion: 'v1', sources: [] }
	})
	test.equal(rows[0].origin, 'germline', 'Should give the germline origin of the code GP')
	test.equal(rows[1].origin, 'somatic', 'Should give the somatic origin of the code S')
	test.equal(rows[2].vaf, 0.25, 'Should give the VAF of an altCount and a totalCount')
	test.equal(rows[3].vaf, 0.25, 'Should give the VAF of string counts')
	test.end()
})

tape('renderDriverFace()', test => {
	const holder = getHolder()
	renderDriverFace(holder, getData())
	const lines = holder.selectAll('[data-testid="sjpp-sampleview-drivers-face"] > div').nodes() as HTMLElement[]
	test.equal(lines[0].textContent, 'T1KRAS G12D', 'Should list the top driver with its tier')
	test.equal(lines.length, 6, 'Should have the first 5 drivers and a note')
	test.equal(
		lines[5].textContent,
		'+2 more (2 T2), click to see all',
		'Should note the drivers beyond the first 5 by their badge'
	)
	test.equal(
		holder.select('[data-testid="sjpp-sampleview-drivers-sources"]').size(),
		0,
		'Should not show the sources on the face'
	)
	test.equal(
		holder.select('[data-testid="sjpp-sampleview-drivers-face"]').attr('title'),
		'Driver rules from Cancer Hotspots, CIViC',
		'Should name the sources in the tooltip of the face'
	)
	test.equal(
		holder.select('[data-testid="sjpp-sampleview-drivers-hypermutated"]').size(),
		0,
		'Should not note a hypermutated sample'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderDriverFace(): the note of the drivers beyond the face', test => {
	const t1 = (gene: string) => ({ dt: dtsnvindel, gene, mname: 'R1H', class: 'M', driver: tag(1, 'snv', ['civic:1']) })
	const mmr = { ...tag(1, 'gene', ['curated:PMS2-trunc'], ['PMS2']), cause: 'MMR' }
	const data = {
		mlst: [
			...['A', 'B', 'C', 'D', 'E', 'F'].map(t1),
			{ dt: dtsnvindel, gene: 'PMS2', mname: 'E109Gfs*30', class: 'F', driver: mmr },
			{ dt: dtsnvindel, gene: 'NPM1', mname: 'S254Lfs*22', class: 'F', driver: tag(2, 'gene', ['civic:5']) }
		],
		driverRank: { kbVersion: 'v1', sources: [], hypermutated: hypermutated(1060) }
	}
	const holder = getHolder()
	renderDriverFace(holder, data)
	const face = holder.select('[data-testid="sjpp-sampleview-drivers-face"]').node() as HTMLElement
	const more = holder.select('[data-testid="sjpp-sampleview-drivers-more"]').node() as HTMLElement
	test.equal(
		more?.textContent,
		'+3 more (1 MMR, 1 T1, 1 T2), click to see all',
		'Should count the drivers beyond the face by MMR, T1 and T2'
	)
	test.equal(face.lastElementChild, more, 'Should put the note at the bottom of the face, below the hypermutated note')
	test.equal(face.title, '', 'Should have no tooltip of sources without sources')
	const less = getHolder()
	renderDriverFace(less, { ...data, mlst: data.mlst.slice(0, 5) })
	test.equal(less.select('[data-testid="sjpp-sampleview-drivers-more"]').size(), 0, 'Should have no note of 5 drivers')
	if (test['_ok']) {
		holder.remove()
		less.remove()
	}
	test.end()
})

tape('the label of a driver: the gene apart from the change', test => {
	const data = getData()
	data.mlst.push({
		dt: dtsnvindel,
		gene: 'TP53',
		mname: '<img src=x>',
		class: 'M',
		driver: tag(1, 'snv', ['civic:1'], ['TP53'])
	})
	const holder = getHolder()
	renderDriverFace(holder, data)
	const table = getHolder().style('width', '900px')
	renderDriverTable(table, data)
	const parts = (label: Element) =>
		[...label.children].map(s => {
			const style = getComputedStyle(s)
			return s == label.lastElementChild
				? `${s.textContent} ${style.fontWeight} ${style.color}`
				: `${s.textContent} ${style.fontWeight}`
		})
	const faceLabel = holder.select('[data-testid="sjpp-sampleview-drivers-label"]').node() as HTMLElement
	test.deepEqual(
		parts(faceLabel),
		['KRAS 600', 'G12D 400 rgb(75, 85, 99)'],
		'Should show the gene in bold and the change in gray on the face'
	)
	test.equal(faceLabel.textContent, 'KRAS G12D', 'Should space the gene and the change')
	const cells = table.selectAll('[data-testid="sjpp-sampleview-drivers-rows"] tbody tr').nodes() as HTMLElement[]
	const alteration = (tr: HTMLElement) =>
		[...tr.querySelectorAll('td')].find(td => td.querySelector('span[style*="font-weight"]'))!
	test.deepEqual(
		parts(alteration(cells[0])),
		['KRAS 600', 'G12D 400 rgb(75, 85, 99)'],
		'Should show the gene in bold and the change in gray in the table'
	)
	const fusion = alteration(cells[1])
	test.equal(fusion.textContent, 'BCR::ABL1 fusion', 'Should show a fusion by its genes and change')
	const escaped = alteration(cells[cells.length - 1])
	test.equal(escaped.textContent, 'TP53 <img src=x>', 'Should show the change as text')
	test.equal(escaped.querySelector('img'), null, 'Should not render the change as html')
	if (test['_ok']) {
		holder.remove()
		table.remove()
	}
	test.end()
})

tape('a sample without driver events', test => {
	const holder = getHolder()
	const data = {
		mlst: [{ dt: dtsnvindel, gene: 'ABC', mname: 'R1H', class: 'M' }],
		driverRank: { kbVersion: 'v1', sources: [] }
	}
	renderDriverFace(holder, data)
	test.equal(holder.text(), 'No known driver alterations recognized', 'Should say so on the face')
	renderDriverTable(holder, data)
	test.equal(
		holder.select('[data-testid="sjpp-sampleview-drivers-table"]').text(),
		'No known driver alterations were recognized among the events of this sample.',
		'Should say so in the table'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('renderDriverFace() of a hypermutated sample without drivers', test => {
	const holder = getHolder()
	renderDriverFace(holder, {
		mlst: [{ dt: dtsnvindel, gene: 'ABC', mname: 'R1H', class: 'M' }],
		driverRank: { kbVersion: 'v1', sources: [], hypermutated: hypermutated(812) }
	})
	test.ok(holder.text().startsWith('No known driver alterations recognized'), 'Should say so')
	const note = holder.selectAll('[data-testid="sjpp-sampleview-drivers-hypermutated"]')
	test.equal(note.size(), 1, 'Should note the hypermutated sample')
	test.equal(
		note.text(),
		'812 mutations without MMR, POL or MBD4 alteration',
		'Should say that no driver event is an MMR alteration'
	)
	test.equal(
		note.attr('title'),
		'Above 500 SNV/indels, the tier 2 evidence of SNV/indels is not used',
		'Should give the threshold and the tier 2 rule in the tooltip'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('the note of a hypermutated sample with a likely cause', test => {
	const cause = { ...tag(1, 'gene', ['curated:PMS2-trunc'], ['PMS2']), cause: 'MMR' }
	const data = {
		mlst: [
			{ dt: dtsnvindel, gene: 'PTPN11', mname: 'Q510L', class: 'M', driver: tag(1, 'snv', ['hotspots:PTPN11:Q510']) },
			{ dt: dtsnvindel, gene: 'PMS2', mname: 'E109Gfs*30', class: 'F', driver: cause }
		],
		driverRank: { kbVersion: 'v1', sources: [], hypermutated: hypermutated(1060) }
	}
	const holder = getHolder()
	renderDriverFace(holder, data)
	const badges = holder.selectAll('[data-testid="sjpp-sampleview-drivers-badge"]').nodes() as HTMLElement[]
	test.deepEqual(
		badges.map(n => n.textContent),
		['T1', 'MMR'],
		'Should show MMR left of the gene of a likely cause, and the tier left of another driver'
	)
	test.equal(
		badges[1].title,
		'Tier 1: a known driver alteration, an alteration of a mismatch repair gene, a likely cause of the hypermutation',
		'Should say what MMR means in the tooltip of the badge'
	)
	test.deepEqual(
		badges.map(n => getComputedStyle(n).fontWeight),
		['400', '400'],
		'Should not show the badges of the face in bold'
	)
	test.equal(getDriverRows(data)[1].cause, 'MMR', 'Should give the cause of the row')
	const table = getHolder().style('width', '900px')
	renderDriverTable(table, data)
	const trBadges = (table.selectAll('tbody tr').nodes() as HTMLElement[]).map(tr => [
		...tr.querySelectorAll<HTMLElement>('[data-testid="sjpp-sampleview-drivers-badge"]')
	])
	test.deepEqual(
		trBadges.map(list => list.map(b => b.textContent)),
		[['T1'], ['T1', 'MMR']],
		'Should show the tier and MMR of a likely cause in the table'
	)
	const [t1, mmr] = trBadges[1]
	test.equal(
		getComputedStyle(mmr).backgroundColor,
		getComputedStyle(t1).backgroundColor,
		'Should show MMR in the color of its tier'
	)
	test.equal(
		(mmr as HTMLElement).title,
		'MMR: an alteration of a mismatch repair gene, a likely cause of the hypermutation',
		'Should say what MMR means in the tooltip of the badge in the table'
	)
	const tierTh = (table.selectAll('thead th').nodes() as HTMLElement[]).find(th => th.textContent?.trim() == 'Tier')
	test.ok(
		tierTh?.title.endsWith(' MMR: an alteration of a mismatch repair gene, a likely cause of the hypermutation.'),
		'Should explain MMR in the tooltip of the tier column'
	)
	for (const [where, h] of [
		['face', holder],
		['table', table]
	] as [string, any][]) {
		const note = h.select('[data-testid="sjpp-sampleview-drivers-hypermutated"]')
		test.equal(
			note.text(),
			'Potential hypermutator (1060 mutations)',
			`Should note a potential hypermutator on the ${where}`
		)
		const size = (n: Element) => parseFloat(getComputedStyle(n).fontSize)
		test.ok(size(note.node()) < size(h.node()), `Should show the note in smaller text on the ${where}`)
	}
	if (test['_ok']) {
		holder.remove()
		table.remove()
	}
	test.end()
})

tape('a cause of hypermutation other than MMR', test => {
	const pol = { ...tag(1, 'snv', ['hotspots:POLE:P286'], ['POLE']), cause: 'POL' }
	const data = {
		mlst: [{ dt: dtsnvindel, gene: 'POLE', mname: 'P286R', class: 'M', driver: pol }],
		driverRank: { kbVersion: 'v1', sources: [], hypermutated: hypermutated(9000) }
	}
	const holder = getHolder()
	renderDriverFace(holder, data)
	const badge = holder.select('[data-testid="sjpp-sampleview-drivers-badge"]').node() as HTMLElement
	test.equal(badge.textContent, 'POL', 'Should show the label of the cause, POL, not MMR')
	test.equal(
		badge.title,
		'Tier 1: a known driver alteration, a mutation of the proofreading domain of POLE or POLD1, a likely cause of the hypermutation',
		'Should give the title of the cause in the tooltip'
	)
	test.equal(
		holder.select('[data-testid="sjpp-sampleview-drivers-hypermutated"]').text(),
		'Potential hypermutator (9000 mutations)',
		'Should note a potential hypermutator'
	)
	const table = getHolder().style('width', '900px')
	renderDriverTable(table, data)
	test.deepEqual(
		(table.selectAll('tbody [data-testid="sjpp-sampleview-drivers-badge"]').nodes() as HTMLElement[]).map(
			b => b.textContent
		),
		['T1', 'POL'],
		'Should show the tier and POL in the table'
	)

	// a label of a dataset, whose title is text, and a label that the kb does not list, after the others
	const t1 = (gene: string) => ({ dt: dtsnvindel, gene, mname: 'R1H', class: 'M', driver: tag(1, 'snv', ['civic:1']) })
	const ofCause = (gene: string, cause: string) => ({ ...t1(gene), driver: { ...tag(1, 'gene', ['ds:1']), cause } })
	const ds = {
		mlst: [ofCause('A', 'DS1'), ...['B', 'C', 'D', 'E', 'F'].map(t1), ofCause('G', 'XYZ'), ofCause('H', 'DS1')],
		driverRank: {
			kbVersion: 'v1',
			sources: [],
			hypermutated: { snvindelCount: 600, threshold: 500, causes: [{ label: 'DS1', title: 'a <b>cause</b>' }] }
		}
	}
	const dsHolder = getHolder()
	renderDriverFace(dsHolder, ds)
	const dsBadge = dsHolder.select('[data-testid="sjpp-sampleview-drivers-badge"]').node() as HTMLElement
	test.equal(dsBadge.textContent, 'DS1', 'Should show the label of a cause of a dataset')
	test.ok(dsBadge.title.includes('a <b>cause</b>'), 'Should give the title as text')
	test.equal(dsBadge.querySelector('b'), null, 'Should not render the title as html')
	test.equal(
		dsHolder.select('[data-testid="sjpp-sampleview-drivers-more"]').text(),
		'+3 more (1 DS1, 1 XYZ, 1 T1), click to see all',
		'Should count the causes of the kb, then a cause that it does not list, then the tiers'
	)

	const none = getHolder()
	renderDriverFace(none, {
		mlst: [t1('A')],
		driverRank: { kbVersion: 'v1', sources: [], hypermutated: { snvindelCount: 600, threshold: 500, causes: [] } }
	})
	test.equal(
		none.select('[data-testid="sjpp-sampleview-drivers-hypermutated"]').text(),
		'600 mutations',
		'Should give the count only, of a kb of no causes'
	)
	if (test['_ok']) for (const h of [holder, table, dsHolder, none]) h.remove()
	test.end()
})

tape('renderDriverTable()', test => {
	const holder = getHolder().style('width', '900px')
	const data = getData({
		driverRank: { kbVersion: 'v1', sources, hypermutated: hypermutated(812) }
	})
	renderDriverTable(holder, data)
	const table = holder.select('[data-testid="sjpp-sampleview-drivers-rows"]')
	const headers = table
		.selectAll('thead th')
		.nodes()
		.map((th: any) => th.textContent.trim())
		.filter(Boolean)
	test.ok(
		['Alteration', 'Type', 'Tier', 'Evidence', 'Sources', 'VAF', 'Origin'].every(h => headers.includes(h)),
		'Should have the columns, with VAF and origin when an event has them'
	)
	test.equal(table.selectAll('tbody tr').size(), 7, 'Should have a row per alteration')
	test.ok(table.text().includes('KMT2A rearrangement (2 events)'), 'Should count the events of an alteration')
	const badges = table.selectAll('[data-testid="sjpp-sampleview-drivers-badge"]').nodes() as HTMLElement[]
	test.deepEqual(
		badges.map(b => b.textContent),
		['T1', 'T1', 'T1', 'T1', 'T1', 'T2', 'T2'],
		'Should show the tier of each row as on the face'
	)
	test.equal(
		getComputedStyle(badges[5]).backgroundColor,
		'rgb(180, 83, 9)',
		'Should show tier 2 on an orange of 4.5:1 contrast or more with the white text'
	)
	test.equal(getComputedStyle(badges[5]).color, 'rgb(255, 255, 255)', 'Should have white text')
	test.equal(getComputedStyle(badges[5]).fontWeight, '400', 'Should not show a badge in bold')
	const tierTh = (table.selectAll('thead th').nodes() as HTMLElement[]).find(th => th.textContent?.trim() == 'Tier')
	test.equal(
		tierTh?.title,
		'Tier 1: a known driver alteration. Tier 2: a likely driver.',
		'Should not explain MMR in the tooltip of the tier column without an MMR row'
	)
	const links = holder
		.selectAll('[data-testid="sjpp-sampleview-drivers-sources"] a')
		.nodes()
		.map((a: any) => a.href)
	test.deepEqual(
		links,
		['https://www.cancerhotspots.org/', 'https://opendatacommons.org/licenses/odbl/1-0/', 'https://civicdb.org/'],
		'Should link to the sources, and to the license of a source with a license url'
	)
	test.equal(
		holder.select('[data-testid="sjpp-sampleview-drivers-hypermutated"]').text(),
		'812 mutations without MMR, POL or MBD4 alteration',
		'Should note a hypermutated sample'
	)

	const somatic = getData()
	somatic.mlst = somatic.mlst.map((m: any) => ({ ...m, origin: 'somatic' }))
	const holder2 = getHolder().style('width', '900px')
	renderDriverTable(holder2, somatic)
	const headers2 = holder2
		.selectAll('thead th')
		.nodes()
		.map((th: any) => th.textContent.trim())
	test.notOk(headers2.includes('Origin'), 'Should leave out the origin column when every driver is somatic')
	if (test['_ok']) {
		holder.remove()
		holder2.remove()
	}
	test.end()
})

tape('renderDriverTable() of VAF fields', test => {
	const vafs = [
		{ id: 'tumor_DNA_WGS', altCount: 0, refCount: 0 },
		{ id: 'tumor_DNA_WES', altCount: 69, refCount: 185 },
		{ id: 'germline_DNA_WES', altCount: 60, refCount: 60 }
	]
	const driver = tag(1, 'snv', ['hotspots:KRAS:G12'], ['KRAS'])
	const data = {
		mlst: [
			{ dt: dtsnvindel, gene: 'KRAS', mname: 'G12D', class: 'M', vafs, driver },
			{ dt: dtsnvindel, gene: 'ABC', mname: 'R1H', class: 'M', vafs: [{ id: 'tumor_RNA', altCount: 1, refCount: 1 }] }
		],
		driverRank: { kbVersion: 'v1', sources }
	}
	const rows = getDriverRows(data)
	test.equal(rows[0].vafId, 'tumor_DNA_WES', 'Should take the first VAF field with reads, not the highest')
	test.equal(rows[0].vaf, 69 / 254, 'Should give the VAF of that field')

	const holder = getHolder().style('width', '900px')
	renderDriverTable(holder, data)
	// null-safe, as a test that throws stops the run of the browser specs without a failure
	const names = holder.selectAll('[data-testid="sjpp-sampleview-drivers-vafid"]').nodes() as HTMLElement[]
	test.deepEqual(
		names.map(n => n.textContent),
		['tumor_DNA_WES'],
		'Should name the VAF field, as the sample has several'
	)
	test.equal(names[0]?.parentElement?.textContent, '27% tumor_DNA_WES', 'Should show the VAF with it')

	const one = { ...data, mlst: [{ ...data.mlst[0], vafs: [{ id: 'tumor_DNA_WGS', altCount: 1, refCount: 3 }] }] }
	const holder2 = getHolder().style('width', '900px')
	renderDriverTable(holder2, one)
	test.equal(
		holder2.select('[data-testid="sjpp-sampleview-drivers-vafid"]').size(),
		0,
		'Should not name the VAF field of a sample with one field'
	)
	test.ok(holder2.select('[data-testid="sjpp-sampleview-drivers-rows"]').text().includes('25%'), 'Should show its VAF')
	if (test['_ok']) {
		holder.remove()
		holder2.remove()
	}
	test.end()
})

tape('getSampleTools()', test => {
	const keys = (singleSampleMutation: any) => getSampleTools({ queries: { singleSampleMutation } }).map(t => t.key)
	test.deepEqual(
		keys({ sample_id_key: 'sample_id', driverRank: true }),
		['disco', 'drivers'],
		'Should have the drivers tool after disco for a dataset that ranks drivers'
	)
	test.deepEqual(keys({ sample_id_key: 'sample_id' }), ['disco'], 'Should have no drivers tool otherwise')
	test.end()
})
