import { rgb } from 'd3-color'
import { fillbar, renderTable, newSandboxDiv, table2col } from '#dom'
import { mclass, dtsnvindel, dtsv, dtfusionrna, dtcnv, dtitd } from '#shared/common.js'
import { guessSsmid } from '#shared/mds3tk.js'
import { print_snv, printSvPair, cnv2str } from './itemtable'
import { convertUnits } from '#shared/helpers.js'
import { testIdPrefix } from './skewer.render.shapes'
import {
	getSampleNameDisplay,
	getSampleNameLink,
	getSampleNameCell,
	getSampleAliasCell,
	hasSampleAlias,
	formatSampleAliases,
	sampleAliasLabel,
	renderSampleName,
	mayOfferDisco
} from '#plots/sampleView/sampleName.ts'

/*
********************** EXPORTED
init_sampletable()
	using mds.getVariant2samples() to map mlst[] to samples
	always return list of samples, does not return summaries
	mlst can be mixture of data types, doesn't matter

getSamples()
	query the samples of mlst[] without rendering; init_sampletable() = getSamples() + displaySampleTable()

displaySampleTable()
	call this function to render one or multiple samples
	calls make_singleSampleTable() or renderTable()
	the name of a sample is a button to open sample view, a link or text, see #plots/sampleView/sampleName.ts

samples2columnsRows()

********************** INTERNAL
make_singleSampleTable
feedSample2selectCallback


********************** arg{}
.mlst[]
	used for v2s.get() query
.tk
	.mds.termdbConfig.variant2samples.twLst[]
.block
.div
.tid2value={}
 	sample filters by e.g. clicking on a sunburst ring, for tk.mds.getVariant2samples()
.singleSampleDiv
	optional, if just one single sample, can show into this table rather than creating a new one
*/

const cutoff_tableview = 10

export async function init_sampletable(arg) {
	//run getVariant2samples() to map variants to samples
	const wait = arg.div
		.append('div')
		.text('Loading...')
		.style('padding', '10px')
		.style('color', '#8AB1D4')
		.style('font-size', '1.25em')
		.style('font-weight', 'bold')

	try {
		const samples = await getSamples(arg)
		await displaySampleTable(samples, arg)
		wait.remove()
	} catch (e) {
		wait.text('Error: ' + (e.message || e))
		if (e.stack) console.log(e.stack)
	}
}

/*
query the list of samples carrying the variants of arg.mlst[] via getVariant2samples()
also used by the svfusion breakpoint chart of itemtable.js, which limits the samples to the selected
breakpoint before rendering them with displaySampleTable()
*/
export async function getSamples(arg) {
	// may not be used!
	//terms from sunburst ring
	// Note: in ordered to keep term-values related to sunburst immuatable, these term names are
	// stored as 'tid2value_orig' and not removed from tid2Value when filter changed or removed
	arg.tid2value_orig = new Set()
	if (arg.tid2value) Object.keys(arg.tid2value).forEach(arg.tid2value_orig.add, arg.tid2value_orig)

	arg.querytype = arg.tk.mds.termdbConfig.variant2samples.type_samples
	const out = await arg.tk.mds.getVariant2samples(arg)
	return out.samples // list of samples
}

export async function displaySampleTable(samples, args) {
	if (samples.length == 1) {
		return await make_singleSampleTable(samples[0], args)
	}
	const [columns, rows] = await samples2columnsRows(samples, args.tk, args.block)
	const params = { rows, columns, div: args.div, resize: rows.length > 10, dataTestId: testIdPrefix + 'sampletable' }
	//if (args.maxWidth) params.maxWidth = args.maxWidth
	//if (args.maxHeight) params.maxHeight = args.maxHeight

	params.columnButtons = []
	const termdbConfig = args.tk.mds.termdbConfig
	if (mayOfferDisco(getSampleNameDisplay(termdbConfig), termdbConfig)) {
		const colButton = {
			text: 'Disco',
			dataTestId: testIdPrefix + 'sample-table-disco-button',
			callback: async (event, i) => {
				// hide tooltips where disco may have been launched
				args.tk.itemtip.hide() // when clicking dot with occurrence>1
				args.tk.menutip.hide() // when from sample leftlabel
				let thisMutation
				if (samples[i].ssm_id_lst?.[0]) {
					thisMutation = (args.tk.skewer?.rawmlst || args.tk.custom_variants)?.find(
						m => m.ssm_id == samples[i].ssm_id_lst[0]
					)
				}
				await createDiscoInSandbox(args.tk, args.block, samples[i], thisMutation)
			}
		}
		params.columnButtons.push(colButton)
	}

	if (args.tk.allow2selectSamples) {
		// this tk allows to select samples; create new opt to display button

		params.buttons = [
			{
				text: args.tk.allow2selectSamples.buttonText,
				class: args.tk.allow2selectSamples.class,
				callback: sampleIdxLst => {
					// argument is list of array index of selected samples
					feedSample2selectCallback(args.tk, args.block, samples, sampleIdxLst)
					args.tk.itemtip.hide()
					args.tk.menutip.hide()
				}
			}
		]
	}

	return renderTable(params)
}

/*
map sampleIdxLst to sample attributes that caller wants to pick
callback requests a set of attributes from the mds3 samples
an attribute may need to convert the value
*/
async function feedSample2selectCallback(tk, block, _samples, sampleIdxLst) {
	const s = [..._samples]
	const samples = sampleIdxLst.map(i => s[i])
	tk.allow2selectSamples.callback({
		samples: await tk.mds.termdb.vocabApi.convertSampleId(samples, tk.allow2selectSamples.attributes),
		source: 'Samples with ' + block2source(block)
	})
}

async function make_singleSampleTable(s, arg) {
	const table = arg.singleSampleDiv || table2col({ holder: arg.div })

	if (s.sample_id) {
		// sample_id is hardcoded
		const [cell1, cell2] = table.addRow()
		cell1.text(arg.tk.mds.termdbConfig?.lollipop?.sample || 'Sample')
		let m // mutation carried by this sample. if found, pass to createDiscoInSandbox for showing aachange on disco sandbox header for showing context
		if (s.ssm_id_lst?.[0]) {
			m = arg.tk.skewer?.rawmlst?.find(i => i.ssm_id == s.ssm_id_lst[0])
		}
		printSampleName(s, arg.tk, cell2, arg.block, m)
		if (s.sample_aliases?.length) {
			const [cell1, cell2] = table.addRow()
			cell1.text(sampleAliasLabel)
			cell2.text(formatSampleAliases(s.sample_aliases))
		}
	}

	/////////////
	// hardcoded logic to represent if this case is open or controlled-access
	if ('caseIsOpenAccess' in s) {
		const [cell1, cell2] = table.addRow()
		cell1.text('Access')
		cell2.text(s.caseIsOpenAccess ? 'Open' : 'Controlled')
	}

	if (arg.tk.mds.termdbConfig.variant2samples.twLst) {
		for (const tw of arg.tk.mds.termdbConfig.variant2samples.twLst) {
			const [cell1, cell2] = table.addRow()
			cell1.text(tw.term.name).style('text-overflow', 'ellipsis')
			cell2.style('text-overflow', 'ellipsis')
			// TODO: use tw.$id to accomodate non-dictionary terms
			if (tw.term.id in s) {
				if (Array.isArray(s[tw.term.id])) {
					cell2.html(value2urlsOrText(s[tw.term.id], tw))
				} else {
					// single value
					const v = twDisplayValueFromSample(s, tw)
					cell2.html(value2urlsOrText(v, tw))
				}
			}
		}
	}

	if (s.ssmid2format) {
		// format data is displayed per ssmid (if there are multiple variants)
		for (const ssmid of s.ssm_id_lst) {
			if (s.ssm_id_lst.length > 1) {
				// there are multiple, need to mark it out
				//const td = table.addRow({spanTwoColumns:true})
				const [td1, td] = table.addRow()
				td.style('padding-top', '20px')
				const m = arg.tk.skewer?.rawmlst?.find(i => i.ssm_id == ssmid)
				if (m) {
					// found m object by id, can make a better display
					if (m.dt == dtsnvindel) {
						print_snv(td, m, arg.tk, arg.block)
					} else if (m.dt == dtsv || m.dt == dtfusionrna) {
						printSvPair(m.pairlst[0], td)
					} else {
						td.text(ssmid)
					}
				} else {
					td.text(ssmid)
				}
			} else {
				// only 1 ssm from this sample obj, no need to mark it out
			}

			for (const formatkey in s.ssmid2format[ssmid]) {
				const value = s.ssmid2format[ssmid][formatkey]
				const [t1, t2] = table.addRow()
				const fobj = arg.tk.mds.termdbConfig.queries?.snvindel?.format?.[formatkey]
				t1.text(fobj?.Description || formatkey)
					.attr('data-testid', testIdPrefix + 'singlemtablerow4formatkey')
					.attr('__key__', formatkey)
				t2.html(printFormat(fobj, value))
			}
		}
	}

	/* quick fix for accessing details of a single case
    if (arg.tk.mds.termdb && arg.tk.mds.termdb.allowCaseDetails) {
        // has one single case
        arg.div.append('div').text('Case details')
    }
    */
}

// get display value for a tw from a sample
function twDisplayValueFromSample(s, tw) {
	if (!(tw.term.id in s)) return ''
	const v = s[tw.term.id]
	if (tw.term.values?.[v]?.label) return tw.term.values[v].label

	const vc = tw.term.valueConversion
	if (vc) return convertUnits(v, vc.fromUnit, vc.toUnit, vc.scaleFactor)

	return v
}

/*
print name of a single sample: a button to open sample view, a link or text
optional mutation from this sample may be provided, for showing along with disco launched from the button clicking to maintain context
*/
function printSampleName(sample, tk, div, block, thisMutation) {
	const display = getSampleNameDisplay(tk.mds.termdbConfig)
	const link = getSampleNameLink(display, sample, sample.sample_id, () => openSampleView(tk, block, sample))
	const name = renderSampleName(div, sample.sample_id, link)
	// class name for testing
	if (link.kind == 'text') name.attr('class', 'pp_mds3_singleSampleNameSpan')

	const extraRow = div.append('div') // row under sample name to show optional info about the sample

	if (tk.allow2selectSamples) {
		// display button for selecting this sample alone
		const t = tk.allow2selectSamples.buttonText
		const btn = extraRow
			.append('button')
			.attr('data-testid', testIdPrefix + 'selectsamplebtn')
			.style('margin-right', '10px')
			.text(t.endsWith('s') ? t.substring(0, t.length - 1) : t)
			.on('click', () => {
				feedSample2selectCallback(tk, block, [sample], [0])
				tk.itemtip.hide()
				tk.menutip.hide()
			})
		if (tk.allow2selectSamples.class) btn.attr('class', tk.allow2selectSamples.class)
	}

	if (mayOfferDisco(display, tk.mds.termdbConfig)) {
		// make disco button
		extraRow
			.append('button')
			.style('margin-right', '10px')
			.text('Disco plot')
			.attr('data-testid', testIdPrefix + 'disc-table-disco-button')
			.on('click', async () => {
				tk.itemtip.hide() // hide tooltip so it won't block
				await createDiscoInSandbox(tk, block, sample, thisMutation)
			})
	}
}

/*
open a sample in sample view
a track of a mass plot is given tk.openSampleView(), to add the plot to that mass app
any other track gets a mass app of its own, without a header, above the block: its sample view plots are added to it
*/
async function openSampleView(tk, block, sample) {
	// hide tooltips where this may have been launched, so they won't block
	tk.itemtip.hide()
	tk.menutip.hide()
	const viewSample = { sampleName: sample.sample_id }
	if (tk.openSampleView) return tk.openSampleView(viewSample)
	try {
		if (!tk.sampleViewApp) tk.sampleViewApp = initSampleViewApp(tk, block)
		const app = await tk.sampleViewApp
		await app.dispatch({ type: 'plot_create', config: { chartType: 'sampleView', sample: viewSample } })
	} catch (e) {
		delete tk.sampleViewApp
		window.alert('Cannot open sample view: ' + (e.message || e))
		if (e.stack) console.log(e.stack)
	}
}

async function initSampleViewApp(tk, block) {
	const { appInit } = await import('#mass/app')
	return await appInit({
		genome: block.genome,
		holder: (tk.newChartHolder || block.holder0).insert('div', ':first-child'),
		state: {
			vocab: { genome: block.genome.name, dslabel: tk.dslabel },
			nav: { header_mode: 'hidden' },
			plots: []
		}
	})
}

async function createDiscoInSandbox(tk, block, sample, thisMutation) {
	// create ad-hoc sandbox; if newChartHolder is present, plot into it
	const sandbox = newSandboxDiv(tk.newChartHolder || block.holder0)
	sandbox.app_div.attr('data-testid', testIdPrefix + 'sandbox-Disco')
	const headerTexts = [sample.sample_id] // for sandbox header
	if (thisMutation) {
		// mutation of this sample is provided (tooltip currently shows info about this mutation)
		// as tooltip is hidden, display this in disco header to inform context
		headerTexts.push(', with ')
		if (block.usegm) {
			headerTexts.push(block.usegm.name)
		} else {
			headerTexts.push(thisMutation.isoform) // todo convert to gene symbol
		}
		headerTexts.push(' ' + thisMutation.mname)
	}
	sandbox.header.text(headerTexts.join(''))
	try {
		;(await import('#plots/plot.disco.js')).default(
			tk.mds.termdbConfig,
			tk.mds.label,
			sample,
			sandbox.body,
			block.genome,
			{
				downloadImgName: headerTexts.join('') + ' Disco' // file name of svg downloaded from disco
			}
		)
	} catch (e) {
		sandbox.body.append('div').text('Error: ' + (e.message || e))
		if (e.stack) console.log(e.stack)
	}
}

/***********************************************
 converts list of samples into inputs for renderTable()

 samples with multiple variants must have been grouped to the same sample obj

 block: to open sample view from the name of a sample; not needed when the rows are not rendered

 */
export async function samples2columnsRows(samples, tk, block) {
	// detect if these columns appear in the samples
	const has_alias = hasSampleAlias(samples, i => i.sample_aliases),
		has_caseAccess = samples.some(i => 'caseIsOpenAccess' in i),
		has_ssm = samples.some(i => i.ssm_id) || samples.some(i => i.ssm_id_lst),
		has_format = samples.some(i => i.ssmid2format) && tk.mds.termdbConfig.queries?.snvindel?.format
	const displayedFormatKeySet = new Set() // set of format keys for display, to skip keys not in display

	// to be returned by this function, as inputs for renderTable
	const columns = [{ label: tk.mds.termdbConfig?.lollipop?.sample || 'Sample' }],
		rows = [] // each row is an array of same length as columns

	///////////////// fill in columns[]
	if (has_alias) {
		columns.push({ label: sampleAliasLabel })
	}

	if (has_caseAccess) {
		columns.push({ label: 'Access' })
	}

	if (tk.mds.termdbConfig.variant2samples.twLst) {
		for (const tw of tk.mds.termdbConfig.variant2samples.twLst) {
			const cell = { label: tw.term.name }
			columns.push(cell)
		}
	}

	if (has_ssm) {
		columns.push({
			label: 'Mutations',
			isSsm: true // flag for text file downloader to do detect and do special treatment on this field
		})
	}

	if (has_format) {
		for (const s of samples) {
			if (!s.ssmid2format) continue
			for (const sm in s.ssmid2format) {
				for (const k in s.ssmid2format[sm]) displayedFormatKeySet.add(k)
			}
		}

		for (const f in tk.mds.termdbConfig.queries?.snvindel?.format) {
			if (!displayedFormatKeySet.has(f)) continue
			const fobj = tk.mds.termdbConfig.queries?.snvindel?.format[f]
			columns.push({
				label: fobj.Description || f
			})
		}
	}

	// done making columns[]

	///////////////// fill in rows[]

	const display = getSampleNameDisplay(tk.mds.termdbConfig)

	for (const sample of samples) {
		// create one row[] for each sample
		// elements are by the same order as columns[]
		const link = getSampleNameLink(display, sample, sample.sample_id, () => openSampleView(tk, block, sample))
		const row = [getSampleNameCell(sample.sample_id, link)]

		if (has_alias) {
			row.push(getSampleAliasCell(sample.sample_aliases))
		}

		// generate list of ssm
		// so as to show per-ssm data in consistent order
		let ssm_id_lst = sample.ssm_id_lst
		if (!ssm_id_lst && sample.ssm_id) ssm_id_lst = [sample.ssm_id]

		if (has_caseAccess) {
			// has_caseAccess is true when ANY sample carries the flag, so a sample lacking it must
			// render blank rather than fall through to 'Controlled' and misreport an open-access case.
			// matches the single-sample view above, which tests `'caseIsOpenAccess' in s`
			row.push({
				value: 'caseIsOpenAccess' in sample ? (sample.caseIsOpenAccess ? 'Open' : 'Controlled') : ''
			})
		}

		if (tk.mds.termdbConfig.variant2samples.twLst) {
			for (const tw of tk.mds.termdbConfig.variant2samples.twLst) {
				const v = twDisplayValueFromSample(sample, tw)
				const v2 = value2urlsOrText(v, tw)
				if (tw.baseURL || tw.pmidOrDoi) {
					row.push({ html: v2 })
				} else {
					row.push({ value: v })
				}
			}
		}

		if (has_ssm) {
			if (ssm_id_lst) {
				const htmls = []

				let pairArrayIdx = 0 // see below

				for (const ssm_id of ssm_id_lst) {
					const m = findMbyId(ssm_id, tk)
					const oneHtml = []
					if (m) {
						// found m data point
						let showClass
						if (m.dt == dtsnvindel) {
							oneHtml.push(m.mname)
							showClass = true
						} else if (m.dt == dtsv || m.dt == dtfusionrna) {
							/* when m has multiple samples, m.pairlst cannot be used to print breakpoint of 
							one of its sample in the multi-sample table
							because m.pairlst only has one breakend equal to the sample's actual event
							where the other breakend from the sample is missing from m.pairlst
							thus has to use sample._pairArray. 
							*/
							const p = sample._pairArray?.[pairArrayIdx]?.[0]
							/* incrementing array index is to account for when a sample contains both non-sv item and sv, 
							in such case, _pairArray[] is shorter than ssm_id_lst[]
							*/
							pairArrayIdx++
							if (p) {
								oneHtml.push(
									// print 1-based position, as printSvPair() does for the same breakpoints
									`${p.a.name || ''} ${p.a.chr}:${p.a.pos + 1} ${p.a.strand == '+' ? 'forward' : 'reverse'} > ${
										p.b.name || ''
									} ${p.b.chr}:${p.b.pos + 1} ${p.b.strand == '+' ? 'forward' : 'reverse'}`
								)
								showClass = true
							} else {
								oneHtml.push('ERR: unidentified sv/fusion')
							}
						} else if (m.dt == dtcnv) {
							const v = cnv2str(m, tk)
							oneHtml.push(v.value + ' ' + v.pos)
							showClass = Number.isFinite(m.value) // display class when using numeric value
						} else if (m.dt == dtitd) {
							const v = cnv2str(m, tk)
							oneHtml.push(v.value + ' ' + v.pos)
						} else {
							throw new Error('unknown dt')
						}

						if (showClass) {
							oneHtml.push(
								`<span style="color:${rgb(mclass[m.class].color).darker()};font-size:0.8em;">${
									mclass[m.class].label
								}</span>`
							)
						}

						htmls.push(`<span style="white-space:nowrap">${oneHtml.join(' ')}</span>`)
					} else {
						// m datapoint not found on client
						htmls.push(ssm_id + '?')
					}
				}
				row.push({ html: htmls.join('<br>') })
			} else {
				// sample has no ssm, shouldn't happen
				row.push({ value: '' })
			}
		}

		if (has_format) {
			if (!ssm_id_lst) throw 'ssm_id_lst missing, cannot show format'
			for (const fkey in tk.mds.termdbConfig.queries?.snvindel?.format) {
				if (!displayedFormatKeySet.has(fkey)) continue
				if (!sample.ssmid2format) {
					// sample does not have format values, return blank cell for each format field
					row.push({ value: '' })
					continue
				}
				const fobj = tk.mds.termdbConfig.queries?.snvindel?.format[fkey]
				const htmls = []
				for (const ssmid of ssm_id_lst) {
					const value = sample.ssmid2format?.[ssmid]?.[fkey]
					if (value == undefined) {
						// in multi-sample table, when a sample has multiple ssms, both ssm names & format fields are shown as multiple rows. for a missing format value like this, must insert space to ensure the format field rows are aligned with ssm name rows
						htmls.push('&nbsp;')
					} else {
						htmls.push(printFormat(fobj, value))
					}
				}
				row.push({ html: `<span style="white-space:nowrap">${htmls.join('<br>')}</span>` }) // whitespace-nowrap prevents rows from misaligning
			}
		}

		rows.push(row)
	}
	return [columns, rows]
}
// TODO: Apply same html escaping to other places (e.g. baseURL)
function escapeHtml(s) {
	return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

/*
v can be:
	a singular value
		if build url, return url
		else, return value as-is
	an array of values
		if build url, return urls built for each value, joined by <br>
		else, return array elements joined by <br>
*/
export function value2urlsOrText(v, tw) {
	if (tw.baseURL) {
		if (Array.isArray(v)) return v.map(i => `<a href=${tw.baseURL + i} target=_blank>${i}</a>`).join('<br>')
		return `<a href=${tw.baseURL + v} target=_blank>${v}</a>`
	}
	if (tw.pmidOrDoi) {
		const h = []
		for (const i of Array.isArray(v) ? v : [v]) {
			if (Number.isFinite(i)) {
				// numeric value -> pmid
				h.push(`<a href=https://pubmed.ncbi.nlm.nih.gov/${i} target=_blank>${i}</a>`)
			} else if (typeof i === 'string') {
				if (i.startsWith('doi: ')) {
					// preserve the visual "/" separators inside a DOI but URL-encode each segment
					const safeDoi = i.slice(5).split('/').map(encodeURIComponent).join('/')
					h.push(`<a href=https://doi.org/${safeDoi} target=_blank>${escapeHtml(i)}</a>`)
				} else if (/^\d+$/.test(i)) {
					// numeric string -> pmid (regex guarantees i is safe to interpolate)
					h.push(`<a href=https://pubmed.ncbi.nlm.nih.gov/${i} target=_blank>${i}</a>`)
				} else {
					// not a citation (e.g. "unpublished") -- render as plain text, escaped
					h.push(escapeHtml(i))
				}
			}
			// other types (null, undefined, object) are skipped
		}
		return h.join('<br>')
	}
	if (Array.isArray(v)) return v.join('<br>')
	return v
}

export function findMbyId(str, tk) {
	const lst = tk.skewer?.rawmlst || tk.custom_variants
	if (lst) {
		const m = lst.find(i => i.ssm_id == str)
		if (m) return m
	}
	if (tk.cnv) {
		if (tk.cnv.cnvLst) {
			// not in density mode. if str is id for cnv, then it should match from cnvLst[]
			const m = tk.cnv.cnvLst.find(i => i.ssm_id == str)
			if (m) return m
		} else {
			// cnvLst missing, cnv is in density mode. if the str is cnv id, it won't match. to avoid showing a dry string, try to guess if it is cnv
			const m = guessSsmid(str)
			if (m.dt == dtcnv) {
				return {
					dt: dtcnv,
					chr: m.l[0],
					start: m.l[1],
					stop: m.l[2],
					class: m.l[3],
					value: m.l[4]
				}
			}
		}
	}
	return null
}

function printFormat(fobj, value) {
	if (fobj && value && fobj.Number == 'R' && fobj.Type == 'Integer') {
		const lst = value.split(',').map(Number)
		if (lst.length == 2) {
			const [ref, alt] = lst // [0] is ref read count, [1] is alt
			if (ref >= 0 && alt >= 0 && ref + alt > 0) {
				// the two numbers are valid allelic read count
				return `${fillbar(null, { f: alt / (alt + ref) })} <span style="font-size:.8em">${alt}/${alt + ref}</span>`
			}
		}
	}
	// any other case, simply return raw value without parsing
	return value
}

export function block2source(b) {
	if (b.gmmode == 'genomic') {
		const r = b.rglst[0]
		return 'mutations from ' + r.chr + ':' + r.start + '-' + r.stop
	}
	if (b.usegm) return 'mutations in ' + b.usegm.name
	return 'mutations'
}
