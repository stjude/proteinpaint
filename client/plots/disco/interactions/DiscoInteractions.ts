import { getNormalRoot } from '#filter'
import { first_genetrack_tolist } from '#common/1stGenetk'

/** bases shown on each side of a breakend, in the block launched at it */
const breakendFlank = 10000

export class DiscoInteractions {
	discoApp: any

	downloadClickListener: (d: any) => void
	geneClickListener: (gene: string, mnames: Array<string>) => void
	breakendClickListener: (chr: string, position: number) => void
	colorScaleNumericInputsCallback: (obj: {
		cutoffMode: string
		min?: number
		max?: number
		percentile?: number
	}) => void
	onMutationWaterfallColorChange: (color: string) => void

	constructor(discoApp: any) {
		// note: discoApp will be set when discoApp.state{} is created
		this.discoApp = discoApp

		this.downloadClickListener = (svg: any) => {
			const downloadImgName = this.discoApp.state.settings.downloadImgName || 'disco.plot'
			const a = document.createElement('a')
			document.body.appendChild(a)

			a.addEventListener(
				'click',
				() => {
					// must use arrow function but not "function()", so this.downloadImgName is accessible
					const serializer = new XMLSerializer()
					const svg_blob = new Blob([serializer.serializeToString(svg)], {
						type: 'image/svg+xml'
					})
					a.download = downloadImgName + '.svg'
					a.href = URL.createObjectURL(svg_blob)
					document.body.removeChild(a)
				},
				false
			)
			a.click()
		}

		this.geneClickListener = async (gene: string, mnames: Array<string>) => {
			const { filter, filter0 } = this.discoApp.app.getState().termfilter
			const arg = {
				holder: this.discoApp.app.opts.holder,
				genome: this.discoApp.app.opts.state.args.genome,
				nobox: true,
				query: gene,
				tklst: [
					{
						type: 'mds3',
						dslabel: this.discoApp.app.opts.state.vocab.dslabel,
						hlaachange: mnames.join(','),
						filter0,
						filterObj: getNormalRoot(filter) // must not pass filter as frozen. pass unfrozen, normalized copy so mds3 code will work
					}
				]
			}
			const _ = await import('#src/block.init')
			await _.default(arg)
		}

		/** shows the mutations of the sample of the plot around a breakend of a sv/fusion: a block with the mutation
		 * track of the dataset, of that sample only (tk.sampleName of client/mds3), under the plot as that of a gene.
		 * The cohort filter is not applied, as the plot is of the sample with or without it */
		this.breakendClickListener = async (chr: string, position: number) => {
			const { genome, sampleName } = this.discoApp.app.opts.state.args
			// an unknown chromosome is reported by the block
			const chrLen = genome.chrlookup[chr.toUpperCase()]?.len ?? Infinity
			const tklst: any[] = []
			first_genetrack_tolist(genome, tklst)
			tklst.push({
				type: 'mds3',
				dslabel: this.discoApp.app.opts.state.vocab.dslabel,
				// a name of digits is a number when the plot is launched from a url parameter
				sampleName: String(sampleName)
			})
			const { Block } = await import('#src/block')
			new Block({
				holder: this.discoApp.app.opts.holder,
				genome,
				nobox: true,
				chr,
				start: Math.max(0, position - breakendFlank),
				stop: Math.min(chrLen, position + breakendFlank),
				tklst
			})
		}

		/** Corresponds to the numericInputs callback in dom/ColorScale.ts
		 * Used for CNV legend items only. */
		this.colorScaleNumericInputsCallback = async (obj: {
			cutoffMode: string
			min?: number
			max?: number
			percentile?: number
		}) => {
			const callAppDispatch = (settings: Record<string, any>) => {
				this.discoApp.app.dispatch({
					type: 'plot_edit',
					id: this.discoApp.id,
					config: { settings: { Disco: Object.assign({ cnvCutoffMode: obj.cutoffMode }, settings) } }
				})
			}
			if (obj.cutoffMode == 'auto') {
				if (obj.min == null || obj.max == null)
					throw new Error('Color scale must return min and max if cutoffMode "auto"')
				callAppDispatch({
					cnvCapping: this.discoApp.state.settings.cnv.capping,
					cnvPercentile: this.discoApp.state.settings.cnv.percentile
				})
			} else if (obj.cutoffMode == 'fixed') {
				if (obj.min == null || obj.max == null)
					throw new Error('Color scale must return min and max if cutoffMode "fixed"')
				const diffValue = obj.max !== this.discoApp.state.settings.cnv.capping ? obj.max : Math.abs(obj.min)
				callAppDispatch({
					cnvCapping: diffValue
				})
			} else if (obj.cutoffMode == 'percentile') callAppDispatch({ cnvPercentile: obj.percentile })
			else throw new Error('Unknown cutoff mode returned from dom/ColorScale')
		}

		this.onMutationWaterfallColorChange = (color: string) => {
			this.discoApp.app.dispatch({
				type: 'plot_edit',
				id: this.discoApp.id,
				config: { settings: { Disco: { mutationWaterfallColor: color } } }
			})
		}
	}
}
