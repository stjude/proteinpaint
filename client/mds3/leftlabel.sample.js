import { makelabel } from './leftlabel'
import { fillbar, make_one_checkbox, renderTable, violinRenderer } from '#dom'
import { displaySampleTable } from './sampletable'
import { filterInit, getNormalRoot } from '../filter/filter'
import { getFilterName } from './filterName'
import { testIdPrefix } from './skewer.render.shapes'
import { canShowSampleRows, isBySample } from './sampleRows'
import { addColumnOptions } from './sampleColumns'
import { addDivideByPill } from './sampleGroups'
import { renderCategoryFace, renderDensityFace } from './leftlabel.sample.faces'
import { makeTileGrid, makeTileCard, makeAsyncCard, TilePlaceholder } from '../plots/tileCard'

// of the menu of the samples label. px, of the content of a tile
const tileSize = { width: 184, height: 190 }
// the faces are made for a width of 230
const faceZoom = 0.8
// that of makeTileGrid()
const tileGap = 14
const listButtonHeight = 30

/*
makeSampleLabel()
	makes the "# samples" sub label on the left.
	click label to show a menu of tiles: a summary of each term about samples that have mutation data in the view range,
	followed by a tile to show one row per sample, and a button to list these samples

makeSampleFilterLabel()
createSubTk()
*/

export function makeSampleLabel(data, tk, block, laby) {
	if (!tk.leftlabels.doms.samples) {
		// "Samples" label is missing. create
		tk.leftlabels.doms.samples = makelabel(tk, block, laby)
	}

	if (data.sampleTotalNumber) {
		// current data has samples, activate label
		tk.leftlabels.doms.samples
			.attr('class', 'sja_clbtext2')
			.style('opacity', 1)
			.text(`${data.sampleTotalNumber} sample${data.sampleTotalNumber > 1 ? 's' : ''}`)
			.attr('data-testid', testIdPrefix + 'samples-label')
			.on('click', event => {
				tk.menutip.clear().showunder(event.target)
				const terms = getSummaryTerms(tk)
				const grid = makeMenuGrid(tk, terms.length + 1)
				addSummaryTiles(grid, terms, tk, block)
				// these two take the space of one tile
				const last = grid
					.append('div')
					.style('display', 'flex')
					.style('flex-direction', 'column')
					.style('gap', tileGap + 'px')
				mayAddSampleRowsTile(last, tk)
				addListSamplesButton(last, data, tk, block)
				// TODO new button "Customize variables", launch tree in submit_lst mode to update tk.mds.termdbConfig.variant2samples.twLst
			})
	} else if (isBySample(tk)) {
		// no sample in view. the menu is still needed to leave this mode
		tk.leftlabels.doms.samples
			.attr('class', 'sja_clbtext2')
			.style('opacity', 1)
			.text('No samples')
			.attr('data-testid', testIdPrefix + 'samples-label')
			.on('click', event => {
				tk.menutip.clear().showunder(event.target)
				mayAddSampleRowsTile(makeMenuGrid(tk, 1), tk)
			})
	} else {
		// current data has no sample, disable label
		tk.leftlabels.doms.samples.text('No samples').attr('class', '').style('opacity', 0.5).on('click', null)
	}
}

export function makeSampleFilterLabel(data, tk, block, laby) {
	// track has a modifiable sample filter. add a new label to access the filter UI
	if (!tk.leftlabels.doms.filterObj) {
		tk.leftlabels.doms.filterObj = makelabel(tk, block, laby)
		tk.leftlabels.doms.filterObj.attr('data-testid', testIdPrefix + 'leftlabel-samplefilter')
	}

	tk.leftlabels.doms.filterObj.text(getFilterName(tk.filterObj)).on('click', async event => {
		tk.menutip.clear().showunder(event.target)

		// display filter UI

		const arg = {
			holder: tk.menutip.d.append('div').style('margin', '10px'),
			vocabApi: tk.mds.termdb.vocabApi,
			callback: f => {
				tk.filterObj = f
				tk.load()
			}
		}
		mayAddGetCategoryArgs(arg, block)
		filterInit(arg).main(tk.filterObj)
	})
}

function mayAddGetCategoryArgs(arg, block) {
	if (block.usegm) {
		/////////////////////////////////////
		//
		// GDC specific logic
		// in gene mode, supply the current gene name as a new parameter
		// for the vocabApi getCategories() query, so it can pull the number of mutated samples for a term
		// this parameter is used by some sneaky gdc-specific logic in termdb.matrix.js getData()
		// should not impact non-gdc datasets
		//
		/////////////////////////////////////
		arg.getCategoriesArguments = { currentGeneNames: [block.usegm.name] }
		// TODO {name: block.usegm.name, isoform, q:{allowedDt}}
	} else {
		/////////////////////////////////////
		//
		// GDC specific logic
		// in genomic mode, pass rglst for pulling cases mutated in this region, handled in the same way as currentGeneNames
		//
		/////////////////////////////////////
		arg.getCategoriesArguments = { rglst: structuredClone(block.rglst) }
	}
}

/* count: number of tiles. the menu fits its content, so the grid needs a width to have more than one column */
function makeMenuGrid(tk, count) {
	const tileWidth = tileSize.width + 26, // with padding and border
		gap = tileGap,
		maxColumns = 4
	const available = document.documentElement.clientWidth - tk.menutip.dnode.getBoundingClientRect().left - 40
	const columns = Math.max(1, Math.min(count, maxColumns, Math.floor((available + gap) / (tileWidth + gap))))
	const holder = tk.menutip.d
		.append('div')
		.style('margin', '10px')
		.style('width', columns * (tileWidth + gap) - gap + 'px')
	return makeTileGrid(holder, tileSize).style('margin-top', '0px')
}

/* tile to switch to one row per sample. while the rows are showing, it has the options of the rows */
function mayAddSampleRowsTile(holder, tk) {
	if (!canShowSampleRows(tk)) return
	const bySample = isBySample(tk)
	const face = makeTileCard(holder, {
		title: 'One row per sample',
		uniform: true,
		size: { width: tileSize.width, height: tileSize.height - listButtonHeight - tileGap }
	})
		.attr('data-testid', testIdPrefix + 'samplerows-tile')
		.style('zoom', faceZoom)
	make_one_checkbox({
		holder: face,
		labeltext: 'Enable',
		checked: bySample,
		divstyle: { margin: '6px 0px', 'font-size': '.9em' },
		testid: testIdPrefix + 'samplerows-checkbox',
		callback: async checked => {
			tk.mode = checked ? 'bySample' : 'byDatatype'
			tk.menutip.hide()
			await tk.load()
		}
	})
	// the rows are missing when these failed to load
	if (bySample && tk.sampleRows) {
		addDivideByPill(face, tk)
		addColumnOptions(face, tk)
		return
	}
	face
		.append('div')
		.style('font-size', '.9em')
		.style('color', '#6b7280')
		.text('See the mutations of each sample in a row, next to its values such as gene expression.')
}

function getSummaryTerms(tk) {
	return (tk.mds.termdbConfig.variant2samples.twLst || []).filter(tw => tw.term)
}

/* a tile for each term, that expands to the summary to create a subtrack from. all are of one request */
function addSummaryTiles(grid, terms, tk, block) {
	if (!terms.length) return
	// not a grid item itself, so that the grid lays out the tiles in it
	const div = grid.append('div').style('display', 'contents')
	const summaries = loadSummaries(tk, div)
	for (const { term } of terms) {
		makeAsyncCard(div, {
			title: term.name,
			size: tileSize,
			data: summaries.then(lst => getSummaryOrPlaceholder(lst, term)),
			renderFace: (face, d) => {
				face.style('zoom', faceZoom)
				if (d.numbycategory) renderCategoryFace(face, term, d.numbycategory)
				else renderDensityFace(face, term, d.density_data)
			},
			renderExpanded: (holder, d) => {
				if (d.numbycategory) {
					addHint(holder, 'Click a category to create new track.')
					showSummary4oneTerm(term.id, holder, d.numbycategory, tk, block)
					return
				}
				addHint(holder, 'Select a range to create new track.')
				return showDensity4oneTerm(term.id, holder, d, tk, block)
			}
		}).attr('data-testid', testIdPrefix + 'samplesummarytile-' + term.id.replace(/\s/g, '-'))
	}
}

/* array of {termid, numbycategory} or {termid, density_data} */
async function loadSummaries(tk, div) {
	const { summary } = await tk.mds.getSamples({ isSummary: true })
	tk.leftlabels.__samples_data = summary // for testing
	// tests wait for this to know that the summaries are loaded
	div.attr('data-testid', testIdPrefix + 'samplesummarydiv')
	return summary
}

function getSummaryOrPlaceholder(summaries, term) {
	const d = summaries.find(i => i.termid == term.id)
	if (d?.numbycategory?.length) return d
	if (Number.isFinite(d?.density_data?.min) && Number.isFinite(d.density_data.max)) return d
	return new TilePlaceholder('No data')
}

function addHint(holder, text) {
	holder.append('div').text(text).style('margin-bottom', '10px').style('font-size', '.8em').style('opacity', 0.5)
}

/*
show categories and #case for one term
click a category to launch subtrack
numbycategory = []
	each element is array of length 3 representing one category, from a categorical term
	[0] = category name
	[1] = number of cases mutated in current gene
	[2] = total number of cases from this category
*/
function showSummary4oneTerm(termid, div, numbycategory, tk, block) {
	const tw = tk.mds.termdbConfig.variant2samples.twLst.find(i => i.term.id == termid)
	if (!tw) throw 'showSummary4oneTerm(): tw not found from variant2samples.twLst'

	const rows = []
	for (const [category_key, count, total] of numbycategory) {
		// in future tw may be in groupsetting mode
		const sk = category_key.replace(/\s/g, '-') // safe key to avoid space
		const row = Object.assign(
			[
				{ value: tw.term.values?.[category_key]?.label || category_key },
				{ html: total == undefined ? '' : fillbar(null, { f: count / total, v1: count, v2: total }) },
				{
					html: `<span data-testid="${testIdPrefix}samsumcatmutcount-${sk}">${count}</span>
						${
							total
								? ` <span style="font-size:.8em">/ <span data-testid="${testIdPrefix}samsumcattotalcount-${sk}">${total}</span></span>`
								: ''
						}`
				}
			],
			{
				testId: `${testIdPrefix}samsumcatrow-${sk}`
			}
		)
		rows.push(row)
	}
	renderTable({
		div,
		rows,
		columns: [
			{
				nowrap: true // to force all category values to show in one line without wrap. otherwise they wrap and column width appears fixed
			},
			{},
			{}
		],
		showHeader: false,
		singleMode: true,
		noRadioBtn: true,
		noButtonCallback: i => {
			clickCategory(numbycategory[i][0])
		}
	})

	async function clickCategory(category) {
		// for a selected category, launch subtrack
		tk.menutip.clear()

		const term = await tk.mds.termdb.vocabApi.getterm(termid)

		if (!term.values || Object.keys(term.values).length == 0) {
			/////////////////////////////////////
			//
			// GDC specific logic:
			// a gdc term will have blank .values{}, fill in term.values{} so filter/tvs won't break
			//
			/////////////////////////////////////
			term.values = {}
			for (const c of numbycategory) {
				term.values[c[0]] = { label: c[0], samplecount: c[1] }
			}
		}

		const tvs = {
			type: 'tvs',
			tvs: { term, values: [{ key: category }] }
		}
		createSubTk(tk, block, tvs)
	}
}

function getNewFilter(tk, tvs) {
	if (tk.filterObj) {
		// merge new tvs to current filter
		return getNormalRoot({
			type: 'tvslst',
			join: 'and',
			in: true,
			lst: [tk.filterObj, tvs]
		})
	}
	// create new filter
	return {
		type: 'tvslst',
		in: true,
		join: '',
		lst: [tvs]
	}
}

// will be nice if the data computing and rendering can both be replaced by violin
async function showDensity4oneTerm(termid, div, data, tk, block) {
	const term = await tk.mds.termdb.vocabApi.getterm(termid)
	const callback = async range => {
		// a range is selected
		tk.menutip.clear()
		const tvs = {
			type: 'tvs',
			tvs: { term, ranges: [{ start: range.range_start, stop: range.range_end }] }
		}
		createSubTk(tk, block, tvs)
	}
	div.attr('data-testid', testIdPrefix + 'subtk-violin')
	const vr = new violinRenderer({
		holder: div,
		rd: data.density_data,
		width: 400,
		height: 100,
		radius: 8,
		callback,
		scaleFactor: term.valueConversion ? term.valueConversion.scaleFactor : 1
	})
	vr.render()
}

function createSubTk(tk, block, tvs) {
	const tk2 = block.block_addtk_template(tk.duplicateTk(getNewFilter(tk, tvs)))
	tk2.subtk = true
	tk2.g.attr('class', testIdPrefix + 'subtk')
	block.tk_load(tk2)
}

function addListSamplesButton(holder, data, tk, block) {
	holder
		.append('div')
		.text(`List ${data.sampleTotalNumber} sample${data.sampleTotalNumber > 1 ? 's' : ''}`)
		.attr('class', 'sja_menuoption')
		.attr('data-testid', testIdPrefix + 'list-samples-option')
		.attr('tabindex', 0)
		.style('box-sizing', 'border-box')
		.style('height', listButtonHeight + 'px')
		.style('margin', '0px')
		.style('font-size', '.9em')
		.style('text-align', 'center')
		.style('border', '1px solid #e5e7eb')
		.style('border-radius', '8px')
		.on('click', async () => {
			tk.menutip.clear()
			const wait = tk.menutip.d.append('div').text('Loading...').style('margin', '15px')
			try {
				const { samples } = await tk.mds.getSamples()
				await displaySampleTable(samples, {
					div: tk.menutip.d,
					tk,
					block
				})
				wait.remove()
			} catch (e) {
				wait.text(e.message || e)
				console.log(e)
			}
		})
}
