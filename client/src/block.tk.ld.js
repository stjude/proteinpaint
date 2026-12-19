import { fetchDsTrack } from './block.tk.dsfile.ts'
import { dofetch3 } from '#common/dofetch'
import { legend_newrow } from '#src/block.legend'
import { showLDlegend } from '#plots/regression/regression.results.ts'
import { interpolateRgb } from 'd3-interpolate'

/*
The ld track is one of
- a track of a dataset: tk.dslabel and tk.name, one of termdbConfig.queries.ld.tracks[]. It is requested by
  its name, and the server finds the file.
- a custom track: tk.file
*/

export async function loadTk(tk, block) {
	/*
returns sum of heights of LD panels
*/

	if (tk.uninitiated) {
		makeTk(tk, block)
	}

	block.tkcloakon(tk)

	try {
		const data = await requestTk(tk, block)
		if (data.error) throw data.error

		tk.rglstG.selectAll('*').remove()
		let tkheight = 0

		for (const r of data.rglst) {
			const g = tk.rglstG.append('g') //.attr('transform', 'translate(' + r.xoff + ',0)')

			if (r.rangetoobig) {
				r.text_rangetoobig = g
					.append('text')
					.text(r.rangetoobig)
					.attr('text-anchor', 'middle')
					.attr('dominant-baseline', 'central')
					.attr('x', r.width / 2)
				// set y after row height is decided
				tkheight = Math.max(tkheight, 50)
				continue
			}

			if (r.img) {
				g.append('image').attr('width', r.width).attr('height', r.img.height).attr('xlink:href', r.img.src)
				tkheight = Math.max(tkheight, r.img.height)
				continue
			}
		}

		// row height set
		tk.height_main = tk.toppad + tkheight + tk.bottompad
		block.tkcloakoff(tk, {})
	} catch (e) {
		tk.height_main = 50
		block.tkcloakoff(tk, { error: e.message || e })
	}
	block.block_setheight(tk)

	/*
		for (const r of lddata.rglst) {
			if (r.rangetoobig) {
				r.text_rangetoobig.attr('y', rowheight / 2)
			}
		}
		*/
}

// sends the request of the track, by which kind of track it is
function requestTk(tk, block) {
	const view = {
		rglst: block.tkarg_rglst(tk),
		width: block.width,
		devicePixelRatio: window.devicePixelRatio > 1 ? window.devicePixelRatio : 1
	}
	return tk.dslabel ? requestDsTk(tk, block, view) : requestCustomTk(tk, block, view)
}

// the body gets genome and dslabel, and the request the login of the dataset
function requestDsTk(tk, block, view) {
	return fetchDsTrack(tk, block.genome.name, 'tkld', { method: 'POST', body: { ...view, name: tk.name } })
}

function requestCustomTk(tk, block, view) {
	return dofetch3('tkld', { method: 'POST', body: { ...view, genome: block.genome.name, file: tk.file } })
}

function makeTk(tk, block) {
	delete tk.uninitiated
	// the test ids are for the e2e tests
	tk.tklabel.attr('data-testid', 'sjpp-ldtk-label')
	tk.rglstG = tk.glider.append('g').attr('data-testid', 'sjpp-ldtk-images')

	const [tr, td] = legend_newrow(block, tk.name)
	tk.tr_legend = tr.attr('data-testid', 'sjpp-ldtk-legend') // required by block.js
	tk.legend = {
		div: td.append('div')
	}

	tk.legend.div.html('LD r<sup>2</sup>')
	const scale = interpolateRgb('white', 'red')
	showLDlegend(tk.legend.div, scale)
}
