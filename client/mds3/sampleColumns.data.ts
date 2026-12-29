import { dofetch3 } from '#common/dofetch'
import { getColors } from '#shared/common.js'
import { getDefaultSampleTypes } from '#shared/terms.js'
import { fillTermWrapper } from '#termsetting'
import type { SampleRow } from './sampleRows.data'
import { getSampleColumns, copyTw, type AutoGeneColumn, type SampleColumn, type TermColumn } from './sampleColumns'

/*
values of tk.sampleColumns[], see sampleColumns.ts

the columns are requested apart from the alterations of the rows (sampleRows.data.ts), and joined to the rows by sample id.
an error is shown in the column and does not affect the rows. responses are cached by dofetch3(), and panning over the same
gene does not request its expression again

********************** EXPORTED
loadSampleColumns()
rankGenes()
sortRowsByColumn()
*/

/** by sample id. a sample without a value is not in the map */
export type ColumnContent =
	| { kind: 'bars'; values: Map<string, number>; unit: string }
	/** order: of the category or bin among all of the term */
	| { kind: 'cells'; values: Map<string, { label: string; color: string; order: number }> }
	/** instead of values, such as an error */
	| { kind: 'message'; message: string }

export type LoadedColumn =
	/** genes: those in the view range that can be chosen for this column */
	| { kind: 'autoGene'; column: AutoGeneColumn; genes: string[]; label: string; content: ColumnContent }
	/** tw: that of the column, and filled */
	| { kind: 'term'; column: TermColumn; tw: any; label: string; content: ColumnContent }

/** an isoform from the gene track */
type GeneModel = { chr: string; name?: string; start: number; stop: number; coding?: number[][] }
type Region = { chr: string; start: number; stop: number }

const maxGeneRangeMb = 5
// genes to try, when the first ones have no expression data
const maxGeneTries = 3
const autoGeneLabel = 'Gene expression'

export async function loadSampleColumns(tk, block): Promise<LoadedColumn[]> {
	return Promise.all(getSampleColumns(tk).map(column => loadColumn(column, tk, block)))
}

/* names of genes in the order to choose from: a gene with a coding isoform, then by the bp that is in the regions */
export function rankGenes(models: GeneModel[], regions: Region[]): string[] {
	const genes = new Map<string, { isCoding: boolean; bp: number }>()
	for (const m of models) {
		if (!m.name) continue
		const bp = regions.reduce(
			(sum, r) => sum + (r.chr == m.chr ? Math.max(0, Math.min(r.stop, m.stop) - Math.max(r.start, m.start)) : 0),
			0
		)
		if (!bp) continue
		const gene = genes.get(m.name)
		const isCoding = !!m.coding?.length
		genes.set(m.name, { isCoding: isCoding || !!gene?.isCoding, bp: Math.max(bp, gene?.bp || 0) })
	}
	return [...genes]
		.sort(
			([nameA, a], [nameB, b]) => Number(b.isCoding) - Number(a.isCoding) || b.bp - a.bp || nameA.localeCompare(nameB)
		)
		.map(([name]) => name)
}

/* returns the rows in the order of the column to sort by, if any. samples without a value are the last. those of the same
value, such as a category, stay in the order that they are given */
export function sortRowsByColumn(rows: SampleRow[], columns: LoadedColumn[]): SampleRow[] {
	const sorted = columns.find(c => c.column.sort)
	if (!sorted) return rows
	const { content } = sorted
	if (content.kind == 'message') return rows
	const getValue = ({ sampleId }: SampleRow) =>
		content.kind == 'bars' ? content.values.get(sampleId) : content.values.get(sampleId)?.order
	const sign = sorted.column.sort == 'descending' ? -1 : 1
	return [...rows].sort((rowA, rowB) => {
		const a = getValue(rowA)
		const b = getValue(rowB)
		if (a === undefined || b === undefined) return Number(a === undefined) - Number(b === undefined)
		return sign * (a - b)
	})
}

function loadColumn(column: SampleColumn, tk, block): Promise<LoadedColumn> {
	return column.kind == 'autoGene' ? loadAutoGene(column, tk, block) : loadTerm(column, tk)
}

async function loadAutoGene(column: AutoGeneColumn, tk, block): Promise<LoadedColumn> {
	const loaded = { kind: 'autoGene' as const, column, genes: [] as string[], label: autoGeneLabel }
	try {
		loaded.genes = await getGenesInView(block)
		if (!loaded.genes.length) return { ...loaded, content: { kind: 'message', message: 'No gene in view' } }
		const isChosen = loaded.genes.includes(column.gene!)
		const genes = isChosen ? [column.gene!] : loaded.genes.slice(0, maxGeneTries)
		for (const gene of genes) {
			const tw: any = { term: { type: 'geneExpression', gene }, q: { mode: 'continuous' } }
			await fillTermWrapper(tw, tk.mds.termdb.vocabApi)
			const content = await getContent(tw, tk)
			if (hasValues(content)) return { ...loaded, label: tw.term.name, content }
		}
		const label = isChosen ? column.gene! : autoGeneLabel
		return { ...loaded, label, content: { kind: 'message', message: 'No expression data' } }
	} catch (e) {
		return { ...loaded, content: getErrorContent(e) }
	}
}

async function loadTerm(column: TermColumn, tk): Promise<LoadedColumn> {
	const tw: any = copyTw(column.tw)
	const label = () => tw.term?.name || column.tw.id || 'Unknown variable'
	try {
		await fillTermWrapper(tw, tk.mds.termdb.vocabApi)
		const content = await getContent(tw, tk)
		if (hasValues(content)) return { kind: 'term', column, tw, label: label(), content }
		return { kind: 'term', column, tw, label: label(), content: { kind: 'message', message: 'No data' } }
	} catch (e) {
		return { kind: 'term', column, tw, label: label(), content: getErrorContent(e) }
	}
}

async function getGenesInView(block): Promise<string[]> {
	if (block.usegm && block.gmmode != 'genomic') return block.usegm.name ? [block.usegm.name] : []
	const track = block.genome.tracks?.find(t => t.__isgene)
	if (!track) throw 'No gene track'
	const regions: Region[] = block.tkarg_rglst().map(({ chr, start, stop }) => ({ chr, start, stop }))
	if (regions.reduce((sum, r) => sum + r.stop - r.start, 0) > maxGeneRangeMb * 1000000) {
		throw `Zoom in to under ${maxGeneRangeMb} Mb`
	}
	const data = await dofetch3('tkbedj', {
		method: 'POST',
		body: JSON.stringify({ genome: block.genome.name, file: track.file, getdata: true, rglst: regions })
	})
	if (data.error) throw data.error
	return rankGenes(data.items || [], regions)
}

/* tw: filled */
async function getContent(tw, tk): Promise<ColumnContent> {
	const opts: any = { terms: [tw], filter: tk.filterObj, filter0: tk.filter0 }
	const sampleTypes = getRowSampleTypes(tk)
	if (sampleTypes.length) Object.assign(opts, { sampleTypes, sampleMapping: 'toSampleTypes' })
	const data = await tk.mds.termdb.vocabApi.getAnnotatedSampleData(opts)
	if (!data) throw 'Sign in to show values'
	const annotations: [string, any][] = Object.values<any>(data.samples).flatMap(s =>
		s[tw.$id] ? [[String(s.sample), s[tw.$id]] as [string, any]] : []
	)
	return tw.q.mode == 'continuous'
		? getBars(annotations, tw)
		: getCells(annotations, tw, data.refs.byTermId[tw.$id]?.bins)
}

/* sample types of the rows: a geneVariant term is by default of the leaf sample types. without this, a term with data of
other sample types, such as of patients, would return ids that are not those of the rows */
function getRowSampleTypes(tk): number[] {
	const config = tk.mds.termdbConfig
	return config.hasSampleAncestry ? getDefaultSampleTypes({ cohort: { termdb: config } }) : []
}

function getBars(annotations: [string, any][], tw): ColumnContent {
	const values = new Map<string, number>()
	for (const [id, { key, value }] of annotations) {
		if (tw.term.values?.[key]?.uncomputable) continue
		if (Number.isFinite(value)) values.set(id, value)
	}
	return { kind: 'bars', values, unit: tw.term.unit || '' }
}

/* bins[]: of a numeric term */
function getCells(annotations: [string, any][], tw, bins: any[] = []): ColumnContent {
	const values = new Map<string, { label: string; color: string; order: number }>()
	const groups: any[] = getGroups(tw)
	const keys = getOrderedKeys(annotations, tw, groups, bins)
	const colorScale = getColors(keys.length).domain(keys)
	for (const [id, { key }] of annotations) {
		if (key === undefined) continue // such as mutations of a geneVariant term without groups
		const value = tw.term.values?.[key]
		const color =
			groups.find(g => g.name == key)?.color ||
			bins.find(b => b.name == key || b.label == key)?.color ||
			value?.color ||
			colorScale(String(key))
		values.set(id, { label: value?.label || String(key), color, order: keys.indexOf(String(key)) })
	}
	return { kind: 'cells', values }
}

/* keys of all categories, in the order of the groups, bins or categories of the term. a category that the term does not have
is after these */
function getOrderedKeys(annotations: [string, any][], tw, groups: any[], bins: any[]): string[] {
	const categories = Object.entries<any>(tw.term.values || {})
		.sort(([, a], [, b]) => (a.order ?? Infinity) - (b.order ?? Infinity) || 0)
		.map(([key]) => key)
	const others = annotations.map(([, a]) => String(a.key)).sort()
	return [...new Set([...groups.map(g => g.name), ...bins.map(b => b.name ?? b.label), ...categories, ...others])]
}

/* a sample has the name of its group as key, when the term is divided into groups */
function getGroups({ term, q }): any[] {
	if (q.type == 'custom-groupset') return q.customset?.groups || []
	if (q.type == 'predefined-groupset') return term.groupsetting?.lst?.[q.predefined_groupset_idx]?.groups || []
	return []
}

function hasValues(content: ColumnContent): boolean {
	return content.kind != 'message' && content.values.size > 0
}

function getErrorContent(e: any): ColumnContent {
	if (e.stack) console.log(e.stack)
	return { kind: 'message', message: String(e.message || e) }
}
