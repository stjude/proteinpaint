import type {
	SingleCellLR,
	SingleCellLRSampleData,
	LRFeature,
	LRFeatureType,
	LRGroup,
	LRInteraction,
	LRSampleGroup,
	LRSampleRow
} from '#types'
import { LRFeatureTypes, LRAggregateFeatures } from '#types'
import path from 'path'
import serverconfig from '#src/serverconfig.js'
import { read_file, file_is_readable } from '#src/utils.js'
import { run_python } from '@sjcrh/proteinpaint-python'
import { setQuerySampleTypes } from '#shared/terms.js'
import { getH5samples } from '../utils/h5samples.ts'
import { mayLimitSamples, normalizeSampleId } from '#src/mds3.filter.js'
import { mayMapNonDictionaryData, id2sampleRef } from '#src/termdb.matrix.ts'

/*
ds.queries.singleCell.LR{}: ligand-receptor cell-cell communication of each sample, see the type SingleCellLR.
ds.queries.singleCell.spatialLR{}: a second, separate set of the same form, of the spatial samples; validated by
the same function (key 'spatialLR'), after LR. It has no matrix, and a sample is in one set only.

validateLR() runs on mds3.init(), from validate_query_singleCell(). It
1. validates the settings, the interaction file and the group file, and that every sample of the group file
   is a sample of the dataset and has its result file. Throws on any problem, so that a bad build of the
   files stops the dataset from loading instead of showing wrong plots
2. adds LR.interactions, LR.sample2groups, LR.groupLst
3. adds LR.getSample(), which reads the result file of one sample
4. with matrix files: validates their samples and items, adds LR.matrixInfo, the sample types of the query,
   LR.get(), which gives the values of ligandReceptor terms, and LR.listFeatures(), which lists the features
   between two cell groups that a term can be made of. diffLRRoute.ts tests the rows of a matrix between two
   groups of samples
*/

const featureTypes: ReadonlySet<string> = new Set(LRFeatureTypes)
const aggregateFeatures: ReadonlySet<string> = new Set(LRAggregateFeatures)

/** the values of matrix rows: item -> sample name -> value, null where the matrix has no number */
type MatrixRows = { [item: string]: { [sample: string]: number | null } }
type ReadMatrixRows = (file: string, items: string[]) => Promise<MatrixRows>

/** the sets of ligand-receptor results of queries.singleCell: LR, and spatialLR, the separate set of the spatial
samples */
type LRSetKey = 'LR' | 'spatialLR'

/** separates the parts of a matrix item (source|target|feature), so it cannot be in a name */
export const ITEM_SEPARATOR = '|'
/** the most rows that readHDF5.py reads in a call */
const MAX_ROWS_PER_READ = 1000

/** checks the sample columns of a matrix file: each is a sample of the group file, and none is a meta result.
A meta result has no sample id, so the terms of the matrix would give its values under the id undefined; its
result is a summary without matrix values */
export function checkMatrixSamples(
	featureType: string,
	samples: string[],
	sample2groups: Map<string, unknown>,
	metaIds: Set<string>
): void {
	for (const sample of samples) {
		if (!sample2groups.has(sample))
			throw new Error(`singleCell.LR.matrix.${featureType}: sample ${sample} is not in the group file`)
		if (metaIds.has(sample))
			throw new Error(
				`singleCell.LR.matrix.${featureType}: sample ${sample} is a meta result, which has no matrix values`
			)
	}
}

/** the ids of the meta results of the single-cell data (e.g. the plot of the cells of all samples). A meta result is
not a sample of the dataset; its ligand-receptor result is a summary over the samples */
export function getMetaResultIds(ds: any): Set<string> {
	return new Set<string>(
		(ds.queries?.singleCell?.data?.plots || [])
			.filter((p: any) => p.isMetaResult)
			.map((p: any) => p.sampleId || p.name.replace(/\s/g, '_'))
	)
}

/** whether the ligand-receptor summary of a meta result is withheld from every request of the dataset.
The summary is made from all samples. A dataset that decides per request which samples may be read
(termdb.canGetSingleSampleData() or getAdditionalFilter()) cannot serve it: there is no single sample to check,
and a request that may read only some samples would get values made from the others too.
Such a dataset does not offer the summary (the plots of a sample) and refuses a request for it (termdb/singleCell/LR) */
export function isLRSummaryWithheld(ds: any, sample: string): boolean {
	return limitsSamplesPerRequest(ds) && getMetaResultIds(ds).has(sample)
}

/** the set of ligand-receptor results that has the sample: queries.singleCell.LR, or the separate set of the spatial
samples; undefined when neither has it */
export function getLRSetOfSample(ds: any, sample: string): SingleCellLR | undefined {
	const q = ds.queries?.singleCell
	return [q?.LR, q?.spatialLR].find((LR: SingleCellLR | undefined) => LR?.sample2groups?.has(sample))
}

/** whether the dataset decides per request which samples may be read */
export function limitsSamplesPerRequest(ds: any): boolean {
	const tdb = ds.cohort?.termdb
	return !!(tdb?.canGetSingleSampleData || tdb?.getAdditionalFilter)
}

/** key: the set to validate */
export async function validateLR(ds: any, key: LRSetKey = 'LR'): Promise<void> {
	const LR: SingleCellLR = ds.queries.singleCell[key]
	if (typeof LR != 'object' || !LR) throw new Error(`singleCell.${key} is not object`)
	for (const k of ['method', 'interactionFile', 'groupFile', 'folder'] as const) {
		if (typeof LR[k] != 'string' || !LR[k]) throw new Error(`singleCell.${key}.${k} must be a non-empty string`)
	}
	if (typeof LR.fileSuffix != 'string') throw new Error(`singleCell.${key}.fileSuffix must be a string`)
	if (LR.groups !== undefined && (typeof LR.groups != 'object' || !LR.groups))
		throw new Error(`singleCell.${key}.groups is not object`)
	// the terms, the matrix getter and the tests between groups of samples read queries.singleCell.LR alone
	if (key != 'LR' && LR.matrix) throw new Error(`singleCell.${key}.matrix is not supported`)

	LR.interactions = parseInteractions(await readTsv(LR.interactionFile, 'interactionFile', key), key)

	const { sample2groups, group2parent } = parseGroups(await readTsv(LR.groupFile, 'groupFile', key), key)
	// a meta result of the single-cell data (e.g. the combined UMAP of all samples) is not a sample of the
	// dataset, and may have a summary over the samples as its result
	const metaIds = getMetaResultIds(ds)
	for (const sample of sample2groups.keys()) {
		if (!metaIds.has(sample) && ds.cohort.termdb.q.sampleName2id(sample) === undefined)
			throw new Error(`singleCell.${key}.groupFile: unknown sample ${sample}`)
		// a result is requested by sample name alone, so a name must be in one set only
		if (key != 'LR' && ds.queries.singleCell.LR?.sample2groups?.has(sample))
			throw new Error(`singleCell.${key}.groupFile: sample ${sample} is also in singleCell.LR`)
		try {
			await file_is_readable(sampleFile(LR, sample))
		} catch (_) {
			throw new Error(`singleCell.${key}: no result file for sample ${sample} at ${LR.folder}`)
		}
	}
	LR.sample2groups = sample2groups
	LR.groupLst = makeGroupLst(group2parent, LR.groups || {}, ds.label, key)

	LR.matrixInfo = {}
	const matrixSampleIds = new Set<number>()
	for (const [featureType, file] of Object.entries(LR.matrix || {})) {
		if (!featureTypes.has(featureType)) throw new Error(`singleCell.LR.matrix: unknown feature type ${featureType}`)
		if (typeof file != 'string' || !file) throw new Error(`singleCell.LR.matrix.${featureType} must be a file path`)
		const fullpath = path.join(serverconfig.tpmasterdir, file)
		try {
			await file_is_readable(fullpath)
		} catch (_) {
			throw new Error(`singleCell.LR.matrix.${featureType}: file is not readable: ${file}`)
		}
		const samples = await getH5samples(fullpath)
		checkMatrixSamples(featureType, samples, sample2groups, metaIds)
		for (const sample of samples) matrixSampleIds.add(ds.cohort.termdb.q.sampleName2id(sample))
		const items = await getH5samples(fullpath, 'item')
		checkMatrixItems(featureType as LRFeatureType, items, group2parent, LR.interactions!)
		LR.matrixInfo[featureType as LRFeatureType] = {
			file: fullpath,
			items: new Set(items),
			samples: new Set(samples)
		}
	}
	if (matrixSampleIds.size) {
		// so that a term can state the sample types its values are on
		setQuerySampleTypes(LR, matrixSampleIds, ds)
		LR.get = makeLRGetter(ds)
		LR.listFeatures = makeLRFeatureLister(LR)
	}

	console.log(
		`${ds.label} singleCell.${key}: ${sample2groups.size} samples, ${LR.groupLst.length} cell groups, ${LR.interactions.size} interactions` +
			Object.entries(LR.matrixInfo)
				.map(([featureType, info]) => `, ${info.items.size} ${featureType} matrix rows`)
				.join('')
	)

	LR.getSample = async (sample: string) => {
		// the sample name is looked up among the names of the group file before it is used in a file path
		const groups = typeof sample == 'string' ? sample2groups.get(sample) : undefined
		if (!groups) return null
		const text = await read_file(sampleFile(LR, sample))
		const result = parseSampleResult(text, groups, LR.interactions!, sample, key)
		// a summary is only for a meta result, and a meta result only has a summary: a p-value is never
		// shown for values that are not of the method, and a sample is never shown without its p-values
		if (!!result.isSummary != metaIds.has(sample))
			throw new Error(
				`singleCell.${key} result of ${sample}: ${
					result.isSummary
						? 'a summary, but not for a meta result'
						: 'a meta result needs the summary columns, not pval'
				}`
			)
		// tells the client which settings the result is to be shown with
		return key == 'LR' ? result : { ...result, resultSet: key }
	}
}

/** the items (row names) of a matrix file, each source|target|feature. Throws on an item that does not
agree with the group and interaction files, so that a term can only name a row that means what it says */
export function checkMatrixItems(
	featureType: LRFeatureType,
	items: string[],
	group2parent: Map<string, string | undefined>,
	interactions: Map<string, LRInteraction>
) {
	const where = `singleCell.LR.matrix.${featureType}`
	const hasSubtypes = new Set([...group2parent.values()].filter(Boolean))
	const pathways = new Set([...interactions.values()].map(i => i.pathway))
	const seen = new Set<string>()
	for (const item of items) {
		if (seen.has(item)) throw new Error(`${where}: duplicate item ${item}`)
		seen.add(item)
		const parts = item.split(ITEM_SEPARATOR)
		if (parts.length != 3 || parts.includes('')) throw new Error(`${where}: item ${item} is not source|target|feature`)
		const [source, target, feature] = parts
		for (const group of [source, target]) {
			if (!group2parent.has(group)) throw new Error(`${where}: ${group} of item ${item} is not a group`)
		}
		// the method was not run on a lineage that has subtypes together with a subtype
		const subtype = [source, target].find(g => group2parent.get(g))
		const split = [source, target].find(g => hasSubtypes.has(g))
		if (subtype && split) throw new Error(`${where}: item ${item} pairs lineage ${split} with subtype ${subtype}`)
		if (featureType == 'interaction' && !interactions.has(feature))
			throw new Error(`${where}: unknown interaction in item ${item}`)
		if (featureType == 'pathway' && !pathways.has(feature)) throw new Error(`${where}: unknown pathway in item ${item}`)
		if (featureType == 'aggregate' && !aggregateFeatures.has(feature))
			throw new Error(`${where}: the feature of item ${item} is not count or weight`)
	}
}

/** the matrix item (row name) that a ligandReceptor term names. Throws when the term is not valid, or names
a row that the matrix of its feature type does not have. A row is absent when the value is 0 or missing in
every sample; it is not read as 0, because 0 and missing cannot be told apart without the row */
export function termMatrixItem(term: any, LR: SingleCellLR): { file: string; item: string } {
	if (!term || typeof term != 'object') throw new Error('ligandReceptor term is not an object')
	for (const k of ['source', 'target', 'feature', 'featureType']) {
		if (typeof term[k] != 'string' || !term[k]) throw new Error(`ligandReceptor term.${k} must be a non-empty string`)
	}
	// the feature type is from the request: only an own key of matrixInfo names a matrix
	const info = Object.hasOwn(LR.matrixInfo || {}, term.featureType) ? LR.matrixInfo![term.featureType] : undefined
	if (!info) throw new Error(`no ligand-receptor data of feature type ${term.featureType}`)
	const item = [term.source, term.target, term.feature].join(ITEM_SEPARATOR)
	if (!info.items.has(item)) throw new Error(`no ligand-receptor data for ${item}`)
	return { file: info.file, item }
}

/** rows of a matrix file, read by readHDF5.py. It takes up to MAX_ROWS_PER_READ items in a call */
async function readMatrixRows(file: string, items: string[]): Promise<MatrixRows> {
	const result = JSON.parse(await run_python('readHDF5.py', JSON.stringify({ hdf5_file: file, query: items })))
	const rows: MatrixRows = Object.create(null)
	for (const item of items) {
		const samples = result.query_output?.[item]?.samples
		if (!samples) throw new Error(`no row for ${item} in ${file}`)
		rows[item] = samples
	}
	return rows
}

/** LR.listFeatures(): the features of a feature type that the matrix has between two cell groups, each with
the number of samples in which both groups were analysed and the number in which it is significant, those
significant in the most samples first. Empty when the matrix has no row for the pair. The samples are all
those of the matrix.
readRows: reads the matrix file; a test replaces it */
export function makeLRFeatureLister(LR: SingleCellLR, readRows: ReadMatrixRows = readMatrixRows) {
	return async (featureType: LRFeatureType, source: string, target: string): Promise<LRFeature[]> => {
		// the feature type is from the request: only an own key of matrixInfo names a matrix
		const info = Object.hasOwn(LR.matrixInfo || {}, featureType) ? LR.matrixInfo![featureType] : undefined
		if (!info) throw new Error(`no ligand-receptor data of feature type ${featureType}`)
		const items = [...info.items].filter(item => {
			const [s, t] = item.split(ITEM_SEPARATOR)
			return s == source && t == target
		})
		const features: LRFeature[] = []
		for (let i = 0; i < items.length; i += MAX_ROWS_PER_READ) {
			const chunk = items.slice(i, i + MAX_ROWS_PER_READ)
			const rows = await readRows(info.file, chunk)
			for (const item of chunk) {
				const feature = item.split(ITEM_SEPARATOR)[2]
				// a value is absent or not a number where either group was not analysed in the sample
				const values = Object.values(rows[item]).filter(v => Number.isFinite(v)) as number[]
				const interaction = featureType == 'interaction' ? LR.interactions!.get(feature) : undefined
				features.push({
					feature,
					...(interaction ? { name: interaction.name, pathway: interaction.pathway } : {}),
					samples: values.length,
					detected: values.filter(v => v > 0).length
				})
			}
		}
		return features.sort((a, b) => b.detected - a.detected || a.feature.localeCompare(b.feature))
	}
}

/** LR.get(): the values of ligandReceptor terms by sample, under the contract of the other getters of
numeric non-dictionary terms (e.g. pseudobulk.get()): term2sample2value is keyed by tw.$id.
A sample has no value for a term when either cell group was not analysed in it, and 0 when both were and
the feature was not significant.
readRows: reads the matrix file; a test replaces it */
export function makeLRGetter(ds: any, readRows: ReadMatrixRows = readMatrixRows) {
	const LR: SingleCellLR = ds.queries.singleCell.LR
	return async (param: { terms: any[]; filter?: any; filter0?: any; sampleMapping?: any; sampleTypes?: any }) => {
		if (!Array.isArray(param.terms)) throw new Error('.terms[] not array')
		// the items of each matrix file, so that a file is read once
		const file2items = new Map<string, Set<string>>()
		const twItems = param.terms.map(tw => {
			const { file, item } = termMatrixItem(tw.term, LR)
			if (!file2items.has(file)) file2items.set(file, new Set())
			file2items.get(file)!.add(item)
			return { tw, file, item }
		})
		const file2rows = new Map<string, MatrixRows>()
		for (const [file, items] of file2items) file2rows.set(file, await readRows(file, [...items]))

		const limitSamples = await mayLimitSamples(param, null, ds)
		const term2sample2value = new Map()
		const bySampleId = Object.create(null)
		for (const { tw, file, item } of twItems) {
			// null prototype: keyed by sample ids
			const s2v = Object.create(null)
			for (const [sampleName, value] of Object.entries(file2rows.get(file)![item])) {
				if (!Number.isFinite(value)) continue // either group was not analysed in the sample
				// validateLR() has checked that every sample of a matrix is a sample of the dataset
				const sampleId = ds.cohort.termdb.q.sampleName2id(sampleName)
				if (tw.term.sampleTypes?.length && !tw.term.sampleTypes.includes(ds.sampleId2Type.get(sampleId))) continue
				s2v[sampleId] = value
			}
			const mappedValues = await mayMapNonDictionaryData(tw, { ...param, ds }, s2v)
			const filteredValues = Object.create(null)
			for (const [sid, value] of Object.entries(mappedValues)) {
				if (limitSamples && !limitSamples.has(normalizeSampleId(sid))) continue
				filteredValues[sid] = value
				const ref = id2sampleRef(sid, ds)
				if (ref) bySampleId[sid] = ref
			}
			if (Object.keys(filteredValues).length) term2sample2value.set(tw.$id, filteredValues)
		}
		return { term2sample2value, byTermId: {}, bySampleId }
	}
}

function sampleFile(LR: SingleCellLR, sample: string): string {
	return path.join(serverconfig.tpmasterdir, LR.folder, sample + LR.fileSuffix)
}

/** a tsv file under tpmasterdir as the column names and the rows, each an object by column name.
name: the setting that names the file, and key: the set that it is of, for the messages */
async function readTsv(
	file: string,
	name: string,
	key: LRSetKey
): Promise<{ header: string[]; rows: { [col: string]: string }[] }> {
	let text: string
	try {
		text = await read_file(path.join(serverconfig.tpmasterdir, file))
	} catch (_) {
		throw new Error(`singleCell.${key}.${name}: file is not readable: ${file}`)
	}
	return parseTsv(text, `singleCell.${key}.${name}`)
}

/** where: what the text is, for the messages */
export function parseTsv(text: string, where: string): { header: string[]; rows: { [col: string]: string }[] } {
	const lines = text.split('\n')
	const header = lines[0].replace(/\r$/, '').split('\t')
	const rows: { [col: string]: string }[] = []
	for (let i = 1; i < lines.length; i++) {
		const line = lines[i].replace(/\r$/, '')
		if (!line) continue
		const fields = line.split('\t')
		if (fields.length != header.length)
			throw new Error(`${where}: line ${i + 1} has ${fields.length} fields, the header has ${header.length}`)
		// null prototype: column names come from a file
		const row = Object.create(null)
		for (let j = 0; j < header.length; j++) row[header[j]] = fields[j]
		rows.push(row)
	}
	return { header, rows }
}

function requireColumns(header: string[], columns: string[], where: string) {
	for (const c of columns) if (!header.includes(c)) throw new Error(`${where}: no column "${c}" in the header`)
}

/** key: the set that the file is of, for the messages */
export function parseInteractions(tsv: { header: string[]; rows: { [col: string]: string }[] }, key: LRSetKey = 'LR') {
	const where = `singleCell.${key}.interactionFile`
	requireColumns(tsv.header, ['interaction', 'name', 'ligandGenes', 'receptorGenes', 'pathway'], where)
	const interactions = new Map<string, LRInteraction>()
	const genes = (s: string) => (s ? s.split(',') : [])
	for (const r of tsv.rows) {
		const id = r.interaction
		if (!id) throw new Error(`${where}: blank interaction id`)
		if (interactions.has(id)) throw new Error(`${where}: duplicate interaction ${id}`)
		if (id.includes(ITEM_SEPARATOR) || r.pathway.includes(ITEM_SEPARATOR))
			throw new Error(`${where}: "${ITEM_SEPARATOR}" in the interaction id or pathway of ${id}`)
		interactions.set(id, {
			name: r.name || id,
			ligandGenes: genes(r.ligandGenes),
			receptorGenes: genes(r.receptorGenes),
			pathway: r.pathway,
			...(r.annotation ? { annotation: r.annotation } : {}),
			...(r.evidence ? { evidence: r.evidence } : {})
		})
	}
	if (!interactions.size) throw new Error(`${where}: no interactions`)
	return interactions
}

/** the groups of each sample, and the parent of each group (undefined for a lineage-level group).
key: the set that the file is of, for the messages */
export function parseGroups(tsv: { header: string[]; rows: { [col: string]: string }[] }, key: LRSetKey = 'LR') {
	const where = `singleCell.${key}.groupFile`
	requireColumns(tsv.header, ['sample', 'group', 'parent', 'cells'], where)
	const sample2groups = new Map<string, LRSampleGroup[]>()
	const group2parent = new Map<string, string | undefined>()
	for (const r of tsv.rows) {
		const { sample, group } = r
		if (!sample || !group) throw new Error(`${where}: blank sample or group`)
		if (group.includes(ITEM_SEPARATOR)) throw new Error(`${where}: "${ITEM_SEPARATOR}" in group name ${group}`)
		const cells = Number(r.cells)
		if (!Number.isInteger(cells) || cells <= 0)
			throw new Error(`${where}: cells of ${group} in ${sample} is not a positive integer`)
		const parent = r.parent || undefined
		if (parent == group) throw new Error(`${where}: group ${group} is its own parent`)
		if (group2parent.has(group) && group2parent.get(group) != parent)
			throw new Error(`${where}: group ${group} has different parents in different samples`)
		group2parent.set(group, parent)
		let groups = sample2groups.get(sample)
		if (!groups) sample2groups.set(sample, (groups = []))
		if (groups.some(g => g.name == group)) throw new Error(`${where}: group ${group} is listed twice for ${sample}`)
		groups.push({ name: group, ...(parent ? { parent } : {}), cells })
	}
	if (!sample2groups.size) throw new Error(`${where}: no samples`)
	// two levels only: a parent is a lineage-level group, and is analysed in the samples that have its subtypes
	for (const [group, parent] of group2parent) {
		if (!parent) continue
		if (!group2parent.has(parent)) throw new Error(`${where}: parent ${parent} of ${group} is not a group`)
		if (group2parent.get(parent)) throw new Error(`${where}: parent ${parent} of ${group} has a parent itself`)
	}
	for (const [sample, groups] of sample2groups) {
		const names = new Set(groups.map(g => g.name))
		for (const g of groups) {
			if (g.parent && !names.has(g.parent))
				throw new Error(`${where}: ${sample} has ${g.name} but not its parent ${g.parent}`)
		}
	}
	return { sample2groups, group2parent }
}

/** every group for the client: the lineage-level groups, then the subtypes by lineage. Groups named in the
ds settings come first, in that order, so that a dataset sets the order in which groups are shown; the others
follow by name */
export function makeGroupLst(
	group2parent: Map<string, string | undefined>,
	settings: { [group: string]: { label?: string; color?: string } },
	dslabel = '',
	key: LRSetKey = 'LR'
): LRGroup[] {
	for (const name of Object.keys(settings)) {
		// the files may be rebuilt without a group, e.g. on a subset of samples
		if (!group2parent.has(name))
			console.log(`${dslabel} singleCell.${key}.groups: ${name} is not a group of the group file`)
	}
	const rank = new Map(Object.keys(settings).map((name, i) => [name, i]))
	const byRankThenName = (a: string, b: string) =>
		(rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity) || a.localeCompare(b)
	const lineages = [...group2parent.keys()].filter(g => !group2parent.get(g)).sort(byRankThenName)
	const lineageRank = new Map(lineages.map((name, i) => [name, i]))
	const subtypes = [...group2parent.keys()]
		.filter(g => group2parent.get(g))
		.sort(
			(a, b) => lineageRank.get(group2parent.get(a)!)! - lineageRank.get(group2parent.get(b)!)! || byRankThenName(a, b)
		)
	return [...lineages, ...subtypes].map(name => {
		const parent = group2parent.get(name)
		const s = Object.hasOwn(settings, name) ? settings[name] : undefined
		return {
			name,
			...(parent ? { parent } : {}),
			...(s?.label ? { label: s.label } : {}),
			...(s?.color ? { color: s.color } : {})
		}
	})
}

/** the result file of a sample. Throws when the file does not agree with the group and interaction files.
A file with the columns samples and samplesAnalysed in place of pval is a summary over the samples of the
cohort (see SingleCellLR.folder): its rows have no p-value, and the result has isSummary */
export function parseSampleResult(
	text: string,
	groups: LRSampleGroup[],
	interactions: Map<string, LRInteraction>,
	sample: string,
	key: LRSetKey = 'LR'
): SingleCellLRSampleData {
	const where = `singleCell.${key} result of ${sample}`
	const tsv = parseTsv(text, where)
	const isSummary = tsv.header.includes('samples') || tsv.header.includes('samplesAnalysed')
	if (isSummary && tsv.header.includes('pval')) throw new Error(`${where}: a summary must not have a pval column`)
	requireColumns(
		tsv.header,
		['source', 'target', 'interaction', 'prob', ...(isSummary ? ['samples', 'samplesAnalysed'] : ['pval'])],
		where
	)
	const groupNames = new Set(groups.map(g => g.name))
	const rows: LRSampleRow[] = []
	// null prototype: keyed by interaction ids from a file
	const used: { [interaction: string]: LRInteraction } = Object.create(null)
	for (const r of tsv.rows) {
		if (!groupNames.has(r.source) || !groupNames.has(r.target))
			throw new Error(`${where}: ${r.source} or ${r.target} is not a group of the sample`)
		const interaction = interactions.get(r.interaction)
		if (!interaction) throw new Error(`${where}: unknown interaction ${r.interaction}`)
		const prob = Number(r.prob)
		if (!(prob > 0) || !Number.isFinite(prob)) throw new Error(`${where}: prob is not a positive number`)
		used[r.interaction] = interaction
		const row: LRSampleRow = { source: r.source, target: r.target, interaction: r.interaction, prob }
		if (isSummary) {
			const samples = Number(r.samples)
			const samplesAnalysed = Number(r.samplesAnalysed)
			if (!Number.isInteger(samples) || !Number.isInteger(samplesAnalysed) || samples < 1 || samples > samplesAnalysed)
				throw new Error(`${where}: samples and samplesAnalysed must be integers with 1 <= samples <= samplesAnalysed`)
			row.samples = samples
			row.samplesAnalysed = samplesAnalysed
		} else {
			const pval = Number(r.pval)
			if (r.pval === '' || !(pval >= 0 && pval <= 1)) throw new Error(`${where}: pval is not between 0 and 1`)
			row.pval = pval
		}
		rows.push(row)
	}
	return { groups, rows, interactions: used, ...(isSummary ? { isSummary: true as const } : {}) }
}
