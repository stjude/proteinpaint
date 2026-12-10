import { Menu } from '#dom'
import { initLegend, updateLegend, getTkName } from './legend'
import { loadTk, groupTestQ } from './tk'
import { renderTk } from './render'
import { getFilterName } from '../mds3/filterName'
import { fillTermWrapper } from '#termsetting'
import { rehydrateFilter } from '../filter/rehydrateFilter'
import { makelabel, setLeftlabelsMaxWidth } from '../mds3/leftlabel'
import { initLocusHeatmapRows, locusHeatmapHeight } from '../src/block.locusHeatmap'
import { filterInit } from '../filter/filter'

/*
as in the mds3 track:
tk.filter0
	read-only filter provided by an embedding portal, not shown
tk.filterObj
	pp filter of samples, e.g. the global and local filters of the mass genome browser joined into one.
	shown as a left label under the junction count label, which the user can click to change it
 */

const labyspace = 5

export async function makeTk(tk, block) {
	// run just once to initiate a track by adding in essential attributes to tk object

	// validate default values
	if ('yscaleUseLog' in tk) {
		if (typeof tk.yscaleUseLog != 'boolean') throw new Error('tk.yscaleUseLog not boolean')
	} else {
		tk.yscaleUseLog = true
	}
	// junctions point down, with the discs at the bottom, see jugDirection() in render.js
	if ('pointDown' in tk && typeof tk.pointDown != 'boolean') throw new Error('tk.pointDown not boolean')
	if (tk.diffSplice) {
		if (typeof tk.diffSplice.request != 'object') throw new Error('tk.diffSplice.request not object')
		if (tk.diffSplice.group != 'control' && tk.diffSplice.group != 'case')
			throw new Error('tk.diffSplice.group not control or case')
		if (tk.custom_data) throw new Error('tk.diffSplice is not for custom junctions')
		// junctions with a lower PSI are not shown, see filterByPsi() in tk.js; 0 shows all
		if (tk.psiCutoff == undefined) tk.psiCutoff = 0
		else if (!Number.isFinite(tk.psiCutoff) || tk.psiCutoff < 0 || tk.psiCutoff > 1)
			throw new Error('tk.psiCutoff not a number from 0 to 1')
		if (tk.yAxis == undefined) tk.yAxis = 'psi'
		else if (tk.yAxis != 'psi' && tk.yAxis != 'medianReadCount') throw new Error('tk.yAxis not psi or medianReadCount')
	}
	if ('sampleName' in tk) {
		// the junctions of one sample, see getParameter() in tk.js
		if (typeof tk.sampleName != 'string' || !tk.sampleName) throw new Error('tk.sampleName not a non-empty string')
		if (tk.custom_data) throw new Error('tk.sampleName is not for custom junctions')
		if (tk.diffSplice) throw new Error('tk.sampleName is not for a track with tk.diffSplice')
	}
	if (tk.hiddentypes) {
		// comma joined type strings to be hidden by default. the property will be assessed by legend and removed
		if (typeof tk.hiddentypes != 'string') throw new Error('tk.hiddentypes not string')
	}
	if (tk.readcountCutoff == undefined) {
		// default cutoff, which can be changed or cancelled (set to 0) in the config menu;
		// not for custom data junctions, which are not filtered by read count
		tk.readcountCutoff = tk.custom_data ? 0 : 5
	} else if (!Number.isInteger(tk.readcountCutoff) || tk.readcountCutoff < 0) {
		throw new Error('tk.readcountCutoff is not non-negative integer')
	}

	// make color gradients
	{
		const pale = '#FFFEAB'
		const dark = '#F7F69E'
		const id1 = Math.random().toString()
		const id2 = Math.random().toString()
		const id3 = Math.random().toString()
		const defs = tk.gleft.append('defs')
		const left = defs.append('linearGradient').attr('id', id1)
		left.append('stop').attr('offset', 0).attr('stop-color', dark)
		left.append('stop').attr('offset', 1).attr('stop-color', 'white')
		const mid = defs.append('linearGradient').attr('id', id2)
		mid.append('stop').attr('offset', 0).attr('stop-color', pale)
		mid.append('stop').attr('offset', 0.5).attr('stop-color', 'white')
		mid.append('stop').attr('offset', 1).attr('stop-color', pale)
		const right = defs.append('linearGradient').attr('id', id3)
		right.append('stop').attr('offset', 0).attr('stop-color', 'white')
		right.append('stop').attr('offset', 1).attr('stop-color', dark)

		tk.gradient4spanBackground = {
			left: { id: id1, gradient: left },
			mid: { id: id2, gradient: mid },
			right: { id: id3, gradient: right }
		}
	}

	tk.leftlabels = {
		// all labels are rendered here, except track label
		g: tk.gleft.append('g').attr('transform', 'translate(0,17)'),
		doms: {},
		// keys: label name, value: label dom
		// to avoid having to delete all labels upon tk rendering
		laby: 0, // cumulative height, 0 for no labels
		xoff: 0,
		maxwidth: 0 // set default 0 in case track runs into err, can still render tk
	}
	tk.leftlabels.doms.jug = makelabel(tk, block, 0)

	{
		const g = tk.glider.append('g')
		/* rows from top to bottom: the heatmap of samples by junction, see renderHeatmap(), drawn by the shared
		locus heatmap renderer, which sets up its rows; then the junctions */
		tk.rows = {
			jug: {
				height: 0, // total height of the jug section
				g: g.append('g'),
				axis: g.append('g'),
				yAxisKey: undefined // key of the junction attribute for y axis, set in renderTk()
			}
		}
		initLocusHeatmapRows(tk)
	}
	setH(tk, 'axisheight', 200)
	setH(tk, 'legheight', 50)
	setH(tk, 'neckheight', 50)

	tk._finish = loadTk_finish_closure(tk, block)

	tk.hovertip = new Menu() // show contents here on hovering an item and avoid reusing itemtip
	tk.itemtip = new Menu() // show contents on clicking an item
	tk.menutip = new Menu({ padding: '' }) // to show menu options without margin

	tk.load = _load(tk, block) // shorthand

	if (!tk.custom_data) await initTermdb(tk, block)

	if (tk.filterObj) {
		if (tk.custom_data) throw new Error('tk.filterObj is not supported for custom junctions')
		await Promise.all(rehydrateFilter(tk.filterObj, tk.vocabApi))
		makeSampleFilterLabel(tk, block)
	}
	if (tk.diffSplice) makePsiErrorLabel(tk, block)

	tk.tklabel.text(getTkName(tk) || tk.name)

	tk.clear = () => {
		// called in loadTk, when uninitialized is true
		tk.rows.jug.g.selectAll('*').remove()
	}

	// config
	tk.config_handle = block.maketkconfighandle(tk).on('click', () => {
		configPanel(tk, block)
	})

	mayTestGroups(tk)
	initLegend(tk, block)
}

function setH(tk, prop, v) {
	// custom value is defined at tk.prop. it's moved to tk.rows.jug.prop
	const customv = tk[prop]
	if (customv != undefined) {
		if (!Number.isFinite(customv) || customv <= 0) throw new Error('invalid tk.' + prop)
		tk.rows.jug[prop] = customv
		delete tk[prop]
		return
	}
	tk.rows.jug[prop] = v // no custom value. use default
}

function loadTk_finish_closure(tk, block) {
	// call this when tk finish rendering
	return data => {
		// update legend name in case filter has changed
		// tk.legend{} is missing if tk is not initiated (wrong ds name)
		// the dataset's name is followed by the filter; a track with a name of its own is told by that
		const name = getTkName(tk)
		tk.legend?.headTd.text(
			name == tk.dslabel && tk.filterObj && !tk.custom_data ? name + ' - ' + getFilterName(tk.filterObj) : name
		)
		tk.leftlabels.doms.filterObj?.text(getFilterName(tk.filterObj))
		tk.leftlabels.doms.psiError?.attr('display', tk.psiError ? '' : 'none')

		if (data) {
			// centralized place on indicating if tk has error or simply no data
			// only do this when server return data is present. data may not be supplied e.g when switching skewer mode

			if (data.error) {
				// has error e.g. server snafu. set skewer height to show error msg later
				tk.rows.jug.height = 40
			} else {
				// no error. detect if has data or not
				if (data.junctions?.length == 0) {
					tk.rows.jug.g.selectAll('*').remove()
					tk.rows.jug.axis.selectAll('*').remove()
					tk.rows.jug.g.transition().attr('transform', 'translate(0,0)')
					tk.rows.jug.g
						.append('text')
						.text('No splice junctions')
						.attr('y', 25)
						.attr('x', block.width / 2)
						.attr('text-anchor', 'middle')
						.attr('dominant-baseline', 'center')
					tk.rows.jug.height = 40
				}
				if (data.alert) {
					console.log('TODO print this alert in tk', data.alert)
				}
			}
		}

		// derive tk height
		// the left labels are next to the junctions, and need room when there are none, e.g. "No splice junctions"
		tk.height_main =
			locusHeatmapHeight(tk) + Math.max(tk.rows.jug.height, tk.leftlabels.laby + 20) + tk.toppad + tk.bottompad

		if (data) {
			updateLegend(data, tk, block)
		}

		// measure tk label and left labels, as the tk name may be long
		setLeftlabelsMaxWidth(tk)
		;(tk.leftLabelMaxwidth = Math.max(tk.leftlabels.maxwidth + tk.leftlabels.xoff, tk.rows.heatmap.leftWidth)),
			block.tkcloakoff(tk, { error: data ? data.error : null })
		block.block_setheight()
		block.setllabel()

		tk.callbackOnRender?.(tk, block) // run if present
	}
}

function makeSampleFilterLabel(tk, block) {
	// the label is under the junction count label; its text is updated in tk._finish()
	const y = labyspace + block.labelfontsize
	tk.leftlabels.doms.filterObj = makelabel(tk, block, y)
		.attr('data-testid', 'sjpp-j2-leftlabel-samplefilter')
		.text(getFilterName(tk.filterObj))
		.on('click', event => {
			tk.menutip.clear().showunder(event.target)
			filterInit({
				holder: tk.menutip.d.append('div').style('margin', '10px'),
				vocabApi: tk.vocabApi,
				callback: f => {
					tk.filterObj = f
					tk.load()
				}
			}).main(tk.filterObj)
		})
	tk.leftlabels.laby = y + labyspace + block.labelfontsize
}

/* Of a track with tk.diffSplice, under the labels above: shown when the PSI of the junctions in view could not be
read, see getTkData() in tk.js. The junctions are then drawn without a PSI; a click shows why, see tk.psiError */
function makePsiErrorLabel(tk, block) {
	const y = tk.leftlabels.laby || labyspace + block.labelfontsize
	tk.leftlabels.doms.psiError = makelabel(tk, block, y)
		.attr('data-testid', 'sjpp-j2-leftlabel-psierror')
		.attr('fill', '#b00')
		.attr('display', 'none')
		.text('PSI unavailable')
		.on('click', event => {
			tk.menutip.clear().showunder(event.target)
			tk.menutip.d
				.append('div')
				.style('margin', '10px')
				.style('max-width', '400px')
				.text(`The PSI of the junctions could not be read: ${tk.psiError}`)
		})
	tk.leftlabels.laby = y + labyspace + block.labelfontsize
}

async function initTermdb(tk, block) {
	if (!tk.dslabel) {
		// later support custom vocab
		throw new Error('tk.dslabel missing')
	}
	if (!tk.vocabApi) {
		const arg = {
			vocab: {
				genome: block.genome.name,
				dslabel: tk.dslabel
			}
		}
		const _ = await import('#termdb/vocabulary')
		tk.vocabApi = _.vocabInit(arg)

		if (!tk.vocabApi.app) {
			// see notes in mds3/makeTk
			tk.vocabApi.app = { opts: { genome: block.genome } }
		}
	}
	if (!tk.termdbConfig) {
		tk.termdbConfig = await tk.vocabApi.getTermdbConfig()
	}
	if (!tk.termdbConfig.queries?.junction) throw new Error('queries.junction missing')
}

function _load(tk, block) {
	return async () => {
		return await loadTk(tk, block)
	}
}

function configPanel(tk, block) {
	block.showtkconfigtip(tk)
	const holder = tk.tkconfigtip.d

	// read count cutoff, not for custom data junctions, as the server applies it
	if (!tk.custom_data) {
		const row = holder.append('div').style('margin-bottom', '15px')
		row.append('span').html('Read count cutoff&nbsp;')
		row
			.append('input')
			.property('value', tk.readcountCutoff || 0)
			.attr('type', 'number')
			.style('width', '50px')
			.on('keyup', event => {
				if (event.code != 'Enter' && event.code != 'NumpadEnter') return
				let v = Number(event.target.value)
				if (!v || v < 0) {
					// set to zero to cancel
					v = 0
				}
				if (v == 0) {
					if (tk.readcountCutoff) {
						// cutoff has been set, cancel and refetch data
						tk.readcountCutoff = 0
						loadTk(tk, block, true)
					} else {
						// cutoff has not been set, do nothing
					}
					return
				}
				// set cutoff
				if (tk.readcountCutoff) {
					// cutoff has been set
					if (tk.readcountCutoff == v) {
						// same as current cutoff, do nothing
					} else {
						// set new cutoff
						tk.readcountCutoff = v
						loadTk(tk, block, true)
					}
				} else {
					// cutoff has not been set
					tk.readcountCutoff = v
					loadTk(tk, block, true)
				}
			})
		row
			.append('div')
			.style('font-size', '.7em')
			.style('color', '#858585')
			.text(
				tk.sampleName
					? 'Junctions with read count lower than cutoff will not be shown.'
					: 'For a junction, samples with read count lower than cutoff will not be shown.'
			)
	}

	// PSI cutoff of a track with PSI
	if (tk.diffSplice) {
		const row = holder.append('div').style('margin-bottom', '15px')
		row.append('span').html('PSI cutoff&nbsp;')
		row
			.append('input')
			.property('value', tk.psiCutoff)
			.attr('type', 'number')
			.attr('min', 0)
			.attr('max', 1)
			.attr('step', 0.05)
			.style('width', '50px')
			.on('keyup', event => {
				if (event.code != 'Enter' && event.code != 'NumpadEnter') return
				// an invalid value cancels the cutoff, as for the read count cutoff
				const v = Number(event.target.value)
				const cutoff = Number.isFinite(v) && v > 0 ? Math.min(v, 1) : 0
				event.target.value = cutoff
				if (cutoff == tk.psiCutoff) return
				tk.psiCutoff = cutoff
				loadTk(tk, block)
			})
		row
			.append('div')
			.style('font-size', '.7em')
			.style('color', '#858585')
			.text('Junctions with PSI lower than cutoff will not be shown. A junction without PSI counts as 0.')
	}

	// heatmap of samples by the most frequent junctions; the read counts by sample are from the server
	if (!tk.custom_data && !tk.sampleName) {
		const row = holder.append('div').style('margin-bottom', '15px')
		const id = Math.random()
		row
			.append('input')
			.attr('type', 'checkbox')
			.style('margin-right', '10px')
			.attr('id', id)
			.property('checked', !!tk.sampleHeatmap)
			.on('change', () => {
				tk.sampleHeatmap = !tk.sampleHeatmap
				tk.tkconfigtip.hide()
				loadTk(tk, block)
			})
		row.append('label').text('Heatmap of samples by the most frequent junctions').attr('for', id)
	}

	// height
	{
		const k = tk.rows.jug
		const row = holder.append('div').style('margin-bottom', '15px')
		row.append('span').text('Track height')
		row
			.append('button')
			.html('&nbsp;&nbsp;+&nbsp;&nbsp;')
			.style('margin-left', '10px')
			.on('click', () => {
				k.axisheight += 30
				k.legheight = k.axisheight / 4
				renderTk(null, tk, block)
				block.block_setheight()
			})
		row
			.append('button')
			.html('&nbsp;&nbsp;-&nbsp;&nbsp;')
			.style('margin-left', '5px')
			.on('click', () => {
				if (k.axisheight <= 90) return
				k.axisheight -= 30
				k.legheight = k.axisheight / 4
				renderTk(null, tk, block)
				block.block_setheight()
			})
	}

	// y of the junctions of a track with PSI: their PSI or median read count
	if (tk.diffSplice) {
		const row = holder.append('div').style('margin-bottom', '15px')
		row.append('span').text('Y axis').style('margin-right', '10px')
		const name = Math.random().toString()
		for (const [value, label] of [
			['psi', 'PSI'],
			['medianReadCount', 'Median read count']
		]) {
			const id = Math.random().toString()
			row
				.append('input')
				.attr('type', 'radio')
				.attr('name', name)
				.attr('id', id)
				.property('checked', tk.yAxis == value)
				.on('change', () => {
					tk.yAxis = value
					tk.tkconfigtip.hide()
					// reloaded, so that the y axis and the y of every junction are set anew
					loadTk(tk, block)
				})
			row.append('label').attr('for', id).style('margin-right', '10px').text(label)
		}
	}

	// log scale of read count
	if (tk.rows.jug.yAxisKey == 'medianReadCount') {
		const row = holder.append('div').style('margin-bottom', '1px')
		const id = Math.random()
		const input = row
			.append('input')
			.attr('type', 'checkbox')
			.style('margin-right', '10px')
			.attr('id', id)
			.on('change', () => {
				tk.yscaleUseLog = !tk.yscaleUseLog
				renderTk(null, tk, block)
			})
		if (tk.yscaleUseLog) {
			input.property('checked', 1)
		}
		row.append('label').text('Use log10 for Y scale read count').attr('for', id)
	}
}

/* tk.groupTw, a samplelst tw of two groups, the first the reference: the server tests each junction's share of each
sample's reads of the junctions of its gene between them (testJunctionGroups() in server/src/j2/validate.ts), and the
junctions are drawn as custom junctions with groups are, see tk.deltaPsiGroups: at the difference of the groups' mean
shares, colored by the group with the larger share where q < 0.05. Not for custom junctions, which bring their own,
or for the junctions of one sample (tk.sampleName). */
const groupColors = ['#1b9e77', '#d95f02']
function mayTestGroups(tk) {
	if (!tk.groupTw || tk.custom_data || tk.sampleName) return
	const groups = (tk.groupTw.q?.groups || []).filter(g => g.in !== false)
	if (groups.length != 2) throw new Error('tk.groupTw must have two groups')
	const [control, _case] = groups.map((g, i) => ({
		name: g.name,
		color: tk.groupTw.term?.values?.[g.name]?.color || groupColors[i]
	}))
	tk.deltaPsiGroups = {
		control,
		case: _case,
		label: "Share of gene's junction reads",
		// the q below which a junction is colored, for the legend
		q: groupTestQ,
		noneLabel: `q ≥ ${groupTestQ} or not tested`,
		// pale, as a group may be gray too, e.g. a reference
		noneColor: '#e4e4e4'
	}
}
