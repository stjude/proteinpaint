import { dofetch3 } from '#common/dofetch'
import { renderTable } from '#dom'
import { bplen, dtfusionrna, dtsnvindel, dtsv, mclass } from '#shared/common.js'
import { guessSsmid } from '#shared/mds3tk.js'
import { withSampleTypes } from '#termdb/handlers/junction.customTerm'
import type { TableRow } from '#dom/types/table'
import { rangequery_rglst } from '../mds3/tk'
import { print_mname, printSvPair } from '../mds3/itemtable'

/*
"Compare mutation" of the click menu of a junction, in a track of the samples of a dataset that also has mutations:
do the samples with the junction have an alteration at the locus in view? It lists each sample with the junction, at
its read count, with the alterations of the sample that the dataset has in the regions in view.

Three requests are made, of the samples of the track (tk.filterObj, tk.filter0):
- the read count of the junction by sample: the values of the junction term, as the Details plot of the junction
- the samples with an alteration in the regions in view, each with the ids of its alterations: termdb/mds3 with
  variant2samples, as the sample list of the mutation track (client/mds3)
- the alterations in the regions in view, to describe one by its id, e.g. a mutation by its amino acid change and
  consequence: termdb/mds3 with skewer, as the data of the mutation track
A sample of the first two is the same by its name.
*/

/** the keys of termdbConfig.queries{} of the alterations that a dataset can have */
const alterationQueries = ['snvindel', 'cnv', 'svfusion', 'itd']

/** an alteration of a sample: as the mutation track gets it, or with only what its id tells, see getAlterations() */
type Alteration = {
	dt: number
	chr: string
	/** of a mutation, or an end of a sv or fusion */
	pos?: number
	ref?: string
	alt?: string
	/** of a copy number change or an ITD */
	start?: number
	stop?: number
	value?: number | null
	/** of a mutation, e.g. its amino acid change; absent for one known by its id only. Of a sv or fusion, its partner */
	mname?: string
	/** a key of mclass{}; absent for a mutation, sv or fusion known by its id only */
	class?: string
	/** of a sv or fusion: its two ends, see printSvPair() */
	pairlst?: any[]
}

/** the samples of the three requests */
type Samples = {
	/** k: the name of a sample with the junction, v: its read count */
	sample2readCount: Map<string, number>
	/** k: the name of a sample, v: the ids of its alterations in the regions in view */
	sample2ssmIds: Map<string, string[]>
	/** k: the id of an alteration in the regions in view, v: the alteration */
	ssmId2alteration: Map<string, Alteration>
}

/* adds the button to holder when the track is of the samples of a dataset that has alterations; none for custom
junctions, which are not of a dataset, and for a track of one sample (tk.sampleName), where the alterations of the
sample are those of its mutation track. On a click the table takes the place of the button.
junctionTerm: of the read count of the junction, see makeJunctionTerm() in render.js
getSamples: injectable so that unit tests give the samples of the requests */
export function mayAddCompareMutationButton(
	holder,
	junctionTerm,
	tk,
	block,
	getSamples: (junctionTerm, alterationRequest, tk) => Promise<Samples> = getJunctionAndAlteredSamples
) {
	if (tk.sampleName) return
	if (!alterationQueries.some(query => tk.termdbConfig?.queries?.[query])) return
	holder
		.append('button')
		.attr('type', 'button')
		.attr('data-testid', 'sjpp-junction-comparemutation')
		.text('Compare mutation')
		.on('click', async event => {
			event.currentTarget.remove()
			const div = holder.append('div').style('margin-top', '5px')
			await showAlterationTable(div, junctionTerm, tk, block, getSamples)
		})
}

async function showAlterationTable(div, junctionTerm, tk, block, getSamples) {
	const wait = div.append('div').text('Loading...')
	try {
		const alterationRequest = getAlterationRequest(tk, block)
		const sampleRows = makeSampleRows(await getSamples(junctionTerm, alterationRequest, tk))
		wait.remove()
		div
			.append('div')
			.attr('data-testid', 'sjpp-junction-comparemutation-summary')
			.style('margin-bottom', '5px')
			.text(getSummary(sampleRows, alterationRequest))
		if (!sampleRows.length) return
		renderTable({
			div: div.append('div'),
			columns: [
				{ label: 'Sample', sortable: true },
				{ label: 'Read count', sortable: true },
				{ label: 'Alteration', sortable: true }
			],
			rows: sampleRows.map(r => r.row),
			header: { allowSort: true },
			download: { fileName: `${junctionTerm.name} alterations.tsv` },
			dataTestId: 'sjpp-junction-comparemutation-table',
			// the cell of the alterations has their text, as the table downloads and sorts it: shown one per line
			afterRender: () => {
				for (const r of sampleRows) fillAlterationCell(r.row[2].__td, r.alterations)
			}
		})
	} catch (e: any) {
		wait.attr('data-testid', 'sjpp-junction-comparemutation-error').text(`Error: ${e.message || e}`)
		console.error(e)
	}
}

/** what the two requests of alterations share: the regions in view and the samples of the track. Both are by region,
also in the view of a gene, where the mutation track requests by isoform. The copy number changes are those that the
mutation track of the dataset shows by default: within the dataset's cutoffs */
export function getAlterationRequest(tk, block) {
	const regions: any = {}
	rangequery_rglst(tk, block, regions)
	const par: any = { genome: block.genome.name, dslabel: tk.dslabel, rglst: regions.rglst }
	if (tk.filter0) par.filter0 = tk.filter0
	if (tk.filterObj?.lst?.length) par.filterObj = tk.filterObj
	const cnv = tk.termdbConfig.queries.cnv
	for (const k of ['cnvMaxLength', 'cnvGainCutoff', 'cnvLossCutoff']) if (cnv?.[k]) par[k] = cnv[k]
	return par
}

async function getJunctionAndAlteredSamples(junctionTerm, alterationRequest, tk): Promise<Samples> {
	const [sample2readCount, sample2ssmIds, ssmId2alteration] = await Promise.all([
		getSample2readCount(junctionTerm, tk),
		getSample2ssmIds(alterationRequest, tk),
		getSsmId2alteration(alterationRequest, tk)
	])
	return { sample2readCount, sample2ssmIds, ssmId2alteration }
}

/** of the samples of the track, at the read count cutoff of the track, as the samples that the track counts for the
junction */
async function getSample2readCount(junctionTerm, tk): Promise<Map<string, number>> {
	const tw = {
		$id: 'readCount',
		term: tk.sampleTypes ? withSampleTypes(junctionTerm, tk) : junctionTerm,
		q: { mode: 'continuous', readcountCutoff: tk.readcountCutoff }
	}
	const data = await tk.vocabApi.getAnnotatedSampleData({ terms: [tw], filter: tk.filterObj, filter0: tk.filter0 })
	// none for a user who must sign in to see the data of samples
	if (!data) throw new Error(tk.vocabApi.tokenVerificationMessage || 'no access to the data of samples')
	const sample2readCount = new Map<string, number>()
	for (const s of data.lst) sample2readCount.set(String(s._ref_.label), s[tw.$id].value)
	return sample2readCount
}

async function getSample2ssmIds(alterationRequest, tk): Promise<Map<string, string[]>> {
	const data = await fetchMds3({ ...alterationRequest, variant2samples: 1, get: 'samples' }, tk)
	if (!Array.isArray(data.variant2samples?.samples)) throw new Error('variant2samples.samples[] is not an array')
	return new Map(data.variant2samples.samples.map(s => [String(s.sample_id), s.ssm_id_lst]))
}

async function getSsmId2alteration(alterationRequest, tk): Promise<Map<string, Alteration>> {
	const data = await fetchMds3({ ...alterationRequest, forTrack: 1, skewer: 1 }, tk)
	if (!Array.isArray(data.skewer)) throw new Error('skewer[] is not an array')
	// copy number changes and ITDs are apart from the rest
	return new Map([...data.skewer, ...(data.cnv?.cnvs || [])].map(m => [m.ssm_id, m]))
}

async function fetchMds3(body, tk) {
	const headers = { 'Content-Type': 'application/json', Accept: 'application/json' }
	if (tk.token) headers['X-Auth-Token'] = tk.token
	const data = await dofetch3('termdb/mds3', { body, headers })
	if (data.error) throw new Error(data.error)
	return data
}

/** a row per sample with the junction: its name, read count, and the text of its alterations, with the alterations
to show in the cell, see fillAlterationCell(). The samples with an alteration are first, and of each, those with
more reads */
export function makeSampleRows(samples: Samples): { row: TableRow; alterations: Alteration[] }[] {
	const sampleRows = [...samples.sample2readCount].map(([sample, readCount]) => {
		const alterations = getAlterations(samples.sample2ssmIds.get(sample) || [], samples.ssmId2alteration)
		const row: TableRow = [
			{ value: sample },
			{ value: readCount },
			{ value: alterations.map(getAlterationText).join('; ') }
		]
		return { row, readCount, alterations }
	})
	sampleRows.sort(
		(a, b) => Math.sign(b.alterations.length) - Math.sign(a.alterations.length) || b.readCount - a.readCount
	)
	return sampleRows.map(({ row, alterations }) => ({ row, alterations }))
}

/** the alterations of the ids of a sample. One that the request of the alterations did not return, as the server
returns up to a number of mutations of a region, is known by what its id tells: without the name and consequence
of a mutation, and the two ends of a sv or fusion */
function getAlterations(ssmIds: string[], ssmId2alteration: Map<string, Alteration>): Alteration[] {
	return ssmIds.map(id => {
		const alteration = ssmId2alteration.get(id)
		if (alteration) return alteration
		const { dt, l } = guessSsmid(id)
		if (dt == dtsnvindel) return { dt, chr: l[0], pos: l[1], ref: l[2], alt: l[3] }
		if (dt == dtsv || dt == dtfusionrna) return { dt, chr: l[1], pos: l[2], mname: l[5] }
		return { dt, chr: l[0], start: l[1], stop: l[2], class: l[3], value: l[4] }
	})
}

/** as fillAlterationCell() shows it */
function getAlterationText(m: Alteration): string {
	// the consequence in upper case, as print_mname() shows it
	if (m.dt == dtsnvindel) return m.mname ? `${m.mname} ${mclass[m.class!].label.toUpperCase()}` : getSnvindelPosition(m)
	if (m.dt == dtsv || m.dt == dtfusionrna) return m.class ? `${mclass[m.class].label} ${m.mname}` : m.mname!
	return getSegmentText(m)
}

/** shows the alterations of a sample in the cell, one per line: a mutation by its name and consequence, as the first
row of the click menu of a mutation of the mutation track; a sv or fusion by its two ends, as its sample table */
function fillAlterationCell(td, alterations: Alteration[]) {
	td.selectAll('*').remove()
	td.text('')
	for (const m of alterations) {
		const div = td.append('div').style('white-space', 'nowrap')
		if (m.dt == dtsnvindel) {
			if (m.mname) print_mname(div, m)
			else div.text(getSnvindelPosition(m))
		} else if (m.dt == dtsv || m.dt == dtfusionrna) {
			if (m.pairlst) {
				div.append('span').text(mclass[m.class!].label).style('font-size', '.8em').style('margin-right', '5px')
				printSvPair(m.pairlst[0], div)
			} else {
				div.text(getAlterationText(m))
			}
		} else {
			div.text(getSegmentText(m))
		}
	}
}

function getSnvindelPosition(m: Alteration): string {
	return `${m.chr}:${m.pos! + 1} ${m.ref}>${m.alt}`
}

/** a copy number change or an ITD: a segment, with a value when the dataset has one */
function getSegmentText(m: Alteration): string {
	return `${mclass[m.class!].label}${Number.isFinite(m.value) ? ` ${m.value}` : ''} (${bplen(m.stop! - m.start!)})`
}

function getSummary(sampleRows: { alterations: Alteration[] }[], alterationRequest): string {
	if (!sampleRows.length) return 'No sample has this junction.'
	const locus = alterationRequest.rglst.map(r => `${r.chr}:${r.start + 1}-${r.stop}`).join(', ')
	const n = sampleRows.length
	const altered = sampleRows.filter(r => r.alterations.length).length
	const cnvLimit = alterationRequest.cnvMaxLength
		? ` Copy number changes of ${bplen(alterationRequest.cnvMaxLength)} or longer are not listed.`
		: ''
	return (
		`${n} sample${n > 1 ? 's have' : ' has'} this junction; ` +
		`${altered} of them ${altered == 1 ? 'has' : 'have'} an alteration in ${locus}.${cnvLimit}`
	)
}
