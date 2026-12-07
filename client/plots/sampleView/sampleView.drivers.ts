import { renderTable, escapeHtml } from '#dom'
import { dtsnvindel, dtfusionrna, dtsv, dtitd, dtcnv, dt2label, mclass, isGermlineOrigin } from '#shared/common.js'
import { getVafCounts } from '#shared/vaf.js'
import type { DriverTag, DriverRankInfo, DriverKbSource } from '#types'

/*********************************************************************
 * sampleView driver alterations
 *
 * The driver events of a sample, from the termdb/singleSampleMutation response of a dataset that ranks them by its
 * driver knowledge base (termdbConfig.queries.singleSampleMutation.driverRank): each driver event has .driver, and
 * the driver events are first in mlst[], ranked by the server.
 *
 * A view of the tags must credit the sources of the rules (the Cancer Hotspots data are under the ODbL): the table,
 * which a click on the face expands to, links driverRank.sources and their licenses, and the face names them in its
 * tooltip.
 *********************************************************************/

/** a row of the driver table: a driver event, or the same alteration seen as several events, e.g. an sv by both breakpoints */
export type DriverRow = {
	/** the gene and the change, e.g. KRAS G12D */
	label: string
	/** the gene or genes, e.g. KRAS, BCR::ABL1; '' for an event of no gene, e.g. an sv by its breakpoints */
	gene: string
	/** the change, e.g. G12D, fusion, amplification */
	change: string
	type: string
	tier: 1 | 2
	evidence: string
	sources: string[]
	/** the variant allele fraction of the event, 0-1, of the first of its vafs[] with reads, which a dataset lists
	first, e.g. tumor DNA */
	vaf?: number
	/** the id of that vafs[] entry, e.g. tumor_DNA_WGS */
	vafId?: string
	origin?: 'somatic' | 'germline'
	/** the label of the likely cause of the hypermutation of the sample, e.g. MMR (DriverTag.cause) */
	cause?: string
	/** the number of events of the alteration */
	count: number
}

/** a singleSampleMutation response with driverRank */
export type DriverData = { mlst: any[]; driverRank?: DriverRankInfo }

/** rows on the face of the tile */
const FACE_ROWS = 5

/** the background of a badge, of 4.5:1 contrast or more with its white text: 6.5:1 and 5:1 */
const TIER_COLOR = { 1: '#b91c1c', 2: '#b45309' }
const TIER_TITLE = { 1: 'Tier 1: a known driver alteration', 2: 'Tier 2: a likely driver' }
/** what follows the title of a cause of hypermutation, e.g. 'an alteration of a mismatch repair gene' */
const CAUSE_NOTE = 'a likely cause of the hypermutation'

const CNV_LABEL = { amp: 'amplification', del: 'deletion', deepDel: 'homozygous deletion' }

/** the color of the change of a label, after the gene in bold: 7.6:1 on white */
const CHANGE_COLOR = '#4b5563'

/** the evidence of the best rule that matched, by its kind */
const REASON = {
	snv: 'Known residue change',
	fs: 'Known frameshift',
	inframe: 'Known in-frame indel',
	exon: 'Known exon mutation',
	gene: 'Gene-level evidence',
	fusion: 'Known fusion',
	sv: 'Known rearrangement',
	itd: 'Known tandem duplication',
	amp: 'Focal amplification',
	del: 'Deletion',
	deepDel: 'Homozygous deletion',
	enhancer: 'Gain of a known enhancer'
}

/** the rows of the driver events, in the server's order, one per alteration; the row of an alteration of several
events, e.g. the two records of a translocation, has the first, best ranked one */
export function getDriverRows(data: DriverData): DriverRow[] {
	const names = new Map((data.driverRank?.sources || []).map(s => [s.id, s.label || s.id]))
	const rows: DriverRow[] = []
	const byKey = new Map<string, DriverRow>()
	for (const m of data.mlst || []) {
		const tag: DriverTag | undefined = m?.driver
		if (!tag) continue
		const { gene, change, key } = describeEvent(m, tag)
		const seen = byKey.get(key)
		if (seen) {
			seen.count++
			continue
		}
		const row: DriverRow = {
			label: [gene, change].filter(Boolean).join(' '),
			gene,
			change,
			type: getEventType(m),
			tier: tag.tier,
			evidence: getEvidence(tag),
			sources: tag.sources.map(id => names.get(id) || id),
			count: 1
		}
		const vaf = getVaf(m)
		if (vaf) {
			row.vaf = vaf.vaf
			if (vaf.id) row.vafId = vaf.id
		}
		const origin = m.origin ?? m.vorigin
		if (typeof origin == 'string' && origin) row.origin = isGermlineOrigin(origin) ? 'germline' : 'somatic'
		if (tag.cause) row.cause = tag.cause
		byKey.set(key, row)
		rows.push(row)
	}
	return rows
}

/** the face of the tile: the top driver events, with the sources of their rules */
export function renderDriverFace(face: any, data: DriverData) {
	const rows = getDriverRows(data)
	const div = face.append('div').attr('data-testid', 'sjpp-sampleview-drivers-face').style('padding', '6px 4px 0')
	const sources = data.driverRank?.sources || []
	if (sources.length) div.attr('title', `Driver rules from ${sources.map(s => s.label).join(', ')}`)
	if (!rows.length) {
		div.append('div').style('color', '#6b7280').text('No known driver alterations recognized')
		// a hypermutated sample may have no driver left, as its tier 2 snvindel evidence is not used
		renderHypermutated(div, data, true)
		return
	}
	for (const row of rows.slice(0, FACE_ROWS)) {
		const line = div
			.append('div')
			.style('display', 'flex')
			.style('align-items', 'baseline')
			.style('gap', '6px')
			.style('margin-bottom', '4px')
			.style('white-space', 'nowrap')
			.style('overflow', 'hidden')
			.style('text-overflow', 'ellipsis')
		renderTierBadge(line, row, data)
		line
			.append('span')
			.attr('data-testid', 'sjpp-sampleview-drivers-label')
			.style('overflow', 'hidden')
			.style('text-overflow', 'ellipsis')
			.html(getLabelHtml(row))
	}
	renderHypermutated(div, data, true)
	renderMore(div, rows.slice(FACE_ROWS), data)
}

/** at the bottom of the face, the rows beyond it by their badge, e.g. +3 more (1 MMR, 2 T2), which the table lists:
the causes of hypermutation in the order of the kb, then the tiers */
function renderMore(holder: any, hidden: DriverRow[], data: DriverData) {
	if (!hidden.length) return
	const counts = new Map<string, number>()
	for (const r of hidden) counts.set(getBadge(r), (counts.get(getBadge(r)) || 0) + 1)
	const order = [...getCauses(data).map(c => c.label), 'T1', 'T2']
	// a cause that the kb does not list, after the others
	for (const b of counts.keys()) if (!order.includes(b)) order.splice(order.length - 2, 0, b)
	const byBadge = order.filter(b => counts.has(b)).map(b => `${counts.get(b)} ${b}`)
	holder
		.append('div')
		.attr('data-testid', 'sjpp-sampleview-drivers-more')
		.style('color', '#6b7280')
		.style('font-size', '0.75em')
		.style('margin', '4px 0')
		.text(`+${hidden.length} more (${byBadge.join(', ')}), click to see all`)
}

/** the expanded tile: a table of all the driver events */
export function renderDriverTable(holder: any, data: DriverData) {
	const rows = getDriverRows(data)
	const div = holder.append('div').attr('data-testid', 'sjpp-sampleview-drivers-table').style('padding', '5px')
	renderHypermutated(div, data, false)
	if (!rows.length) {
		div
			.append('div')
			.style('color', '#6b7280')
			.text('No known driver alterations were recognized among the events of this sample.')
		return
	}
	const hasVaf = rows.some(r => r.vaf != undefined)
	// with several VAF fields in the sample, e.g. of tumor DNA and RNA, a value names its field
	const labelVafId = getVafIds(data.mlst).size > 1
	// the origin column only tells apart a germline driver; a column of all somatic says nothing
	const hasOrigin = rows.some(r => r.origin == 'germline')
	const columns: any[] = [
		{ label: 'Alteration' },
		{ label: 'Type' },
		{
			label: 'Tier',
			tooltip:
				`${TIER_TITLE[1]}. ${TIER_TITLE[2]}.` +
				[...new Set(rows.map(r => r.cause).filter(Boolean))]
					.map(label => ` ${label}: ${getCauseTitle(label!, data)}.`)
					.join('')
		},
		{ label: 'Evidence' },
		{ label: 'Sources' }
	]
	if (hasVaf)
		columns.push({
			label: 'VAF',
			align: 'right',
			tooltip: 'Variant allele fraction, of the first VAF field of the event with reads'
		})
	if (hasOrigin) columns.push({ label: 'Origin' })
	const tableRows = rows.map(r => {
		const cells: any[] = [
			{ html: getLabelHtml(r) + (r.count > 1 ? ` (${r.count} events)` : '') },
			{ value: r.type },
			{ html: `<span style="white-space:nowrap">${getTableBadgesHtml(r, data)}</span>` },
			{ value: r.evidence },
			{ value: r.sources.join(', ') }
		]
		if (hasVaf) cells.push(getVafCell(r, labelVafId))
		if (hasOrigin) cells.push({ value: r.origin || '' })
		return cells
	})
	renderTable({
		div: div.append('div'),
		columns,
		rows: tableRows,
		showLines: false,
		striped: true,
		maxHeight: '60vh',
		dataTestId: 'sjpp-sampleview-drivers-rows'
	})
	renderAttribution(div, data.driverRank?.sources || [])
}

/** the label of a driver event, and the identity of its alteration, by which the events of one alteration share a
row: the gene and change of an snvindel; the two genes of a fusion or an sv, in either order, as of the two
records of a translocation; the breakpoints of an sv of an unknown partner; the segment of a cnv or an itd */
function describeEvent(m: any, tag: DriverTag): { gene: string; change: string; key: string } {
	const genes = tag.genes || []
	// a cnv or sv over an enhancer, e.g. 1.4 Mb from MYC, by the gene that it activates
	if (tag.reason == 'enhancer') {
		const locus = tag.locus ? ` (${tag.locus})` : ''
		const change = `enhancer${locus} ${m.dt == dtsv ? 'duplication' : 'gain'}`
		return { gene: genes.join(', '), change, key: m.dt == dtsv ? breakpointsKey(m) : segmentKey(m) }
	}
	switch (m.dt) {
		case dtsnvindel:
			return { gene: m.gene, change: m.mname, key: `${m.dt}\t${m.gene} ${m.mname}` }
		case dtfusionrna: {
			const pair = [geneName(m.geneA) || genes[0] || '?', geneName(m.geneB) || genes[1] || '?']
			return { gene: pair.join('::'), change: 'fusion', key: pairKey(m.dt, pair) }
		}
		case dtsv: {
			const pair = getSvGenes(m, genes)
			if (pair) return { gene: pair.join('::'), change: 'rearrangement', key: pairKey(m.dt, pair) }
			if (genes.length) return { gene: genes.join('::'), change: 'rearrangement', key: breakpointsKey(m) }
			const where = `${m.chrA}:${m.posA}::${m.chrB}:${m.posB}`
			return { gene: '', change: `${where} rearrangement`, key: breakpointsKey(m) }
		}
		case dtitd:
			return genes.length
				? { gene: genes.join(', '), change: 'ITD', key: segmentKey(m) }
				: { gene: '', change: `${m.chr} ITD`, key: segmentKey(m) }
		case dtcnv:
			return {
				gene: genes.join(', '),
				change: CNV_LABEL[tag.reason] || 'copy number change',
				key: segmentKey(m)
			}
		default: {
			const gene = genes.join(', ')
			const change = gene ? '' : String(dt2label[m.dt] || m.dt)
			return { gene, change, key: `${m.dt}\t${gene || change}` }
		}
	}
}

/** the label of a row, with the gene in bold and the change in gray, e.g. KRAS G12D, so that they are told apart */
function getLabelHtml(row: DriverRow): string {
	const gene = row.gene ? `<span style="font-weight:600">${escapeHtml(row.gene)}</span>` : ''
	const space = row.gene && row.change ? ' ' : ''
	const change = row.change ? `<span style="color:${CHANGE_COLOR}">${escapeHtml(row.change)}</span>` : ''
	return gene + space + change
}

/** the two genes of an sv: those of its rule, e.g. IGH::MYC of breakpoints in IGHV3-53 and PVT1; else those that the
event names, e.g. ETV6::PDGFRA of a match to *::PDGFRA, whose tag names PDGFRA only; null for an sv of one gene */
function getSvGenes(m: any, genes: string[]): string[] | null {
	if (genes.length >= 2) return genes.slice(0, 2)
	const a = geneName(m.geneA)
	const b = geneName(m.geneB)
	return a && b ? [a, b] : null
}

/** a gene name of an event, without the strand of the gene that some datasets add to an sv breakpoint, e.g. ETV6(+) */
function geneName(v: unknown): string {
	return typeof v == 'string' ? v.replace(/\([+-]\)$/, '').trim() : ''
}

function pairKey(dt: number, pair: string[]): string {
	return `${dt}\t${[...pair].sort().join('\t')}`
}

function breakpointsKey(m: any): string {
	return `${m.dt}\t${[`${m.chrA}:${m.posA}`, `${m.chrB}:${m.posB}`].sort().join('\t')}`
}

function segmentKey(m: any): string {
	return `${m.dt}\t${m.chr}:${m.start}-${m.stop}`
}

function getEventType(m: any): string {
	if (m.dt == dtsnvindel) {
		const label = mclass[m.class]?.label
		// e.g. MISSENSE as Missense; a splice event of some datasets has class false
		if (label) return label.charAt(0) + label.slice(1).toLowerCase()
		return typeof m.mname == 'string' && m.mname.endsWith('_splice') ? 'Splice' : dt2label[dtsnvindel]
	}
	return dt2label[m.dt] || String(m.dt)
}

function getEvidence(tag: DriverTag): string {
	// e.g. a truncating mutation of a mismatch repair gene, by a rule that counts only in a hypermutated sample
	if (tag.cause) return 'Likely cause of hypermutation'
	// an snv rule of Cancer Hotspots is a recurrently mutated residue
	if (tag.reason == 'snv' && tag.ruleIds[0]?.startsWith('hotspots:')) return 'Hotspot'
	if (tag.reason == 'inframe' && tag.ruleIds[0]?.startsWith('hotspots:')) return 'In-frame indel hotspot'
	return REASON[tag.reason] || tag.reason
}

/** the VAF of the first of the vafs[] of an event with reads; a dataset lists the primary one first, e.g. tumor DNA
before tumor RNA and germline DNA */
function getVaf(m: any): { vaf: number; id?: string } | undefined {
	for (const v of Array.isArray(m.vafs) ? m.vafs : []) {
		// {altCount, refCount} or {altCount, totalCount}, of integers or integer strings
		const c = getVafCounts(v)
		if (!c) continue
		return { vaf: c.altCount / c.totalCount, id: typeof v.id == 'string' && v.id ? v.id : undefined }
	}
}

/** the ids of the VAF fields of the events of a sample */
function getVafIds(mlst: any[]): Set<string> {
	const ids = new Set<string>()
	for (const m of mlst || []) {
		for (const v of Array.isArray(m?.vafs) ? m.vafs : []) if (typeof v?.id == 'string' && v.id) ids.add(v.id)
	}
	return ids
}

function getVafCell(r: DriverRow, labelVafId: boolean) {
	if (r.vaf == undefined) return { value: '' }
	const pct = `${Math.round(r.vaf * 100)}%`
	if (!labelVafId || !r.vafId) return { value: pct }
	return {
		html:
			`${pct} <span data-testid="sjpp-sampleview-drivers-vafid" style="font-size:0.75em;color:#6b7280">` +
			`${escapeHtml(r.vafId)}</span>`
	}
}

/** the badge of a row on the face: the label of its cause of hypermutation, e.g. MMR, else its tier, e.g. T1 */
function renderTierBadge(holder: any, row: DriverRow, data: DriverData) {
	const title = row.cause ? `${TIER_TITLE[row.tier]}, ${getCauseTitle(row.cause, data)}` : TIER_TITLE[row.tier]
	holder
		.append('span')
		.style('flex', 'none')
		.html(getBadgeHtml(getBadge(row), row.tier, title))
}

/** the badges of a row in the table: the tier, and the label of its cause of hypermutation after it, e.g. T1 MMR */
function getTableBadgesHtml(row: DriverRow, data: DriverData): string {
	const tier = getBadgeHtml(`T${row.tier}`, row.tier, TIER_TITLE[row.tier])
	if (!row.cause) return tier
	return `${tier} ${getBadgeHtml(row.cause, row.tier, `${row.cause}: ${getCauseTitle(row.cause, data)}`)}`
}

/** a badge of white text on the color of the tier; the text and the title may be of the kb of a dataset */
function getBadgeHtml(text: string, tier: 1 | 2, title: string): string {
	return (
		`<span data-testid="sjpp-sampleview-drivers-badge" title="${escapeHtml(title)}" style="font-size:0.75em;` +
		`color:white;background:${TIER_COLOR[tier]};border-radius:3px;padding:0 4px">${escapeHtml(text)}</span>`
	)
}

/** the text of the badge of a row on the face: the label of its cause of hypermutation, e.g. MMR, else its tier */
function getBadge(row: DriverRow): string {
	return row.cause || `T${row.tier}`
}

/** the causes of hypermutation of the kb, by the response of a hypermutated sample */
function getCauses(data: DriverData): { label: string; title: string }[] {
	return data.driverRank?.hypermutated?.causes || []
}

/** what the label of a cause of hypermutation stands for, e.g. 'an alteration of a mismatch repair gene, a likely
cause of the hypermutation' */
function getCauseTitle(label: string, data: DriverData): string {
	const title = getCauses(data).find(c => c.label == label)?.title
	return title ? `${title}, ${CAUSE_NOTE}` : CAUSE_NOTE
}

/** notes a hypermutated sample: a potential hypermutator when a driver event is a likely cause (DriverTag.cause),
else that none of the causes of the kb is seen, e.g. 7371 mutations without MMR, POL or MBD4 alteration */
function renderHypermutated(holder: any, data: DriverData, compact: boolean) {
	const h = data.driverRank?.hypermutated
	if (!h) return
	const hasCause = (data.mlst || []).some(m => m?.driver?.cause)
	const labels = getCauses(data).map(c => c.label)
	holder
		.append('div')
		.attr('data-testid', 'sjpp-sampleview-drivers-hypermutated')
		.attr('title', `Above ${h.threshold} SNV/indels, the tier 2 evidence of SNV/indels is not used`)
		.style('color', '#92400e')
		.style('font-size', compact ? '0.75em' : '0.85em')
		.style('margin', '4px 0')
		.text(
			hasCause
				? `Potential hypermutator (${h.snvindelCount} mutations)`
				: labels.length
				? `${h.snvindelCount} mutations without ${joinOr(labels)} alteration`
				: `${h.snvindelCount} mutations`
		)
}

/** credits the sources of the rules that tagged the events: their names on a face, which a click expands, and
 * links to them and their licenses in the table */
function renderAttribution(holder: any, sources: DriverKbSource[]) {
	if (!sources.length) return
	const div = holder
		.append('div')
		.attr('data-testid', 'sjpp-sampleview-drivers-sources')
		.style('color', '#6b7280')
		.style('font-size', '0.85em')
		.style('margin-top', '6px')
	div.append('span').text('Driver rules from ')
	sources.forEach((s, i) => {
		if (i) div.append('span').text(', ')
		appendLink(div, s.label, s.url)
		if (!s.license) return
		div.append('span').text(' (')
		appendLink(div, s.license, s.licenseUrl)
		div.append('span').text(')')
	})
}

function appendLink(holder: any, text: string, url?: string) {
	if (url) holder.append('a').attr('href', url).attr('target', '_blank').text(text)
	else holder.append('span').text(text)
}

/** e.g. MMR, POL or MBD4 */
function joinOr(list: string[]): string {
	return list.length > 1 ? `${list.slice(0, -1).join(', ')} or ${list[list.length - 1]}` : list.join('')
}
