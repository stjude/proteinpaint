import { first_genetrack_tolist } from '#common/1stGenetk'
import { asDsTracks } from '../src/block.tk.dsfile.ts'
import { dofetch3 } from '#common/dofetch'
import { gmlst2loci } from '#src/client'

/*
for lack of better name, this script is called "ssgq", after singleSampleGenomeQuantification
later it should also export singleSampleGbtk plotter function

make a plot for the "singleSampleGenomeQuantification" directive, as well as the subsequent block-launching from clicking the image
this function is not made as a vocab api method as it has a lot of dom and interactivity things

termdbConfig = {}
	.queries{}
		.singleSampleGenomeQuantification{ k: {} }
			{ positiveColor, negativeColor, sample_id_key=str, singleSampleGbtk=str }
		.singleSampleGbtk{ k: {} }

dslabel=str
	as on vocab.dslabel

queryKey=str
	a key of singleSampleGenomeQuantification{}

sample={}
	must have value for key of singleSampleGenomeQuantification[queryKey].sample_id_key

holder

genomeObj={}
	client side genome obj

geneName
	optional, if provided,show a genome browser view around the gene under the methylationArrayPlot when its launched
*/
export async function plotSingleSampleGenomeQuantification(
	termdbConfig,
	dslabel,
	queryKey,
	sample,
	holder,
	genomeObj,
	geneName,
	showError = true
) {
	const loadingDiv = holder.append('div').text('Loading...')
	try {
		const data = await getSingleSampleGenomeQuantification(termdbConfig, dslabel, queryKey, sample, genomeObj)
		await renderSingleSampleGenomeQuantification(
			termdbConfig,
			dslabel,
			queryKey,
			sample,
			data,
			holder,
			genomeObj,
			geneName
		)
		// after the render, so that a render error is shown in it
		loadingDiv.remove()
		return true
	} catch (e) {
		if (showError) loadingDiv.text('Error: ' + (e.message || e))
		else loadingDiv.remove()
		return false
	}
}

/** the genome-wide image of a sample, as drawn by renderSingleSampleGenomeQuantification():
{ src, canvasWidth, canvasHeight, xoff, chrLst[] }; throws when the sample has none or on error */
export async function getSingleSampleGenomeQuantification(termdbConfig, dslabel, queryKey, sample, genomeObj) {
	// verify this dataset supports this plot
	if (typeof termdbConfig?.queries?.singleSampleGenomeQuantification != 'object')
		throw 'termdbConfig.queries.singleSampleGenomeQuantification{} missing, cannot plot'
	const q = termdbConfig.queries.singleSampleGenomeQuantification[queryKey]
	if (!q) throw 'invalid queryKey'

	if (typeof sample != 'object') throw 'sample{} not object'
	if (typeof genomeObj != 'object') throw 'genomeObj{} not object'

	const body = {
		genome: genomeObj.name,
		dslabel,
		devicePixelRatio: window.devicePixelRatio > 1 ? window.devicePixelRatio : 1,
		singleSampleGenomeQuantification: { dataType: queryKey, sample: sample[q.sample_id_key] }
	}
	const data = await dofetch3('termdb/mds3', { body })
	if (data.error) throw data.error
	return data
}

/** draws the genome-wide image of getSingleSampleGenomeQuantification() into holder, with clicking a
chromosomal position to launch the singleSampleGbtk block when the dataset has it */
export async function renderSingleSampleGenomeQuantification(
	termdbConfig,
	dslabel,
	queryKey,
	sample,
	data,
	holder,
	genomeObj,
	geneName
) {
	const q = termdbConfig.queries.singleSampleGenomeQuantification[queryKey]
	// optional query, if present, will enable clicking on genome-wide img to launch block
	const q2 = termdbConfig.queries.singleSampleGbtk?.[q.singleSampleGbtk]

	// description
	holder
		.append('div')
		.attr('data-testid', 'sjpp_ssgq_sandbox')
		.text(q.description || queryKey)
	if (q2) {
		holder
			.append('div')
			.attr('data-testid', 'sjpp_ssgq_intro_text')
			.text(`Click a chromosomal position to zoom in and view ${q2.description || q.singleSampleGbtk}`)
	}

	const img = holder
		.append('img')
		.attr('data-testid', 'sjpp_ssgq_img')
		.attr('width', data.canvasWidth)
		.attr('height', data.canvasHeight)
		.attr('src', data.src)

	if (!q2) return // singleSampleGbtk is not enabled

	// !!

	let bb // so as to only load block once, later clicks all update existing block
	let errorDiv // of the last try to load the block, when it failed
	if (geneName) {
		const geneData = await dofetch3('genelookup', {
			body: { genome: genomeObj.name, input: geneName, deep: 1 }
		})
		if (geneData.error) throw geneData.error
		if (geneData.gmlst && geneData.gmlst.length) {
			const locs = gmlst2loci(geneData.gmlst)
			const chr = locs[0].chr
			const start = Math.max(0, locs[0].start - (locs[0].stop - locs[0].start))
			const chrLen = data.chrLst.filter(c => c.chr == chr)[0].chrLen
			const stop = Math.min(chrLen, locs[0].stop + (locs[0].stop - locs[0].start))

			await loadBlock(chr, start, stop)
		}
	}

	img.on('click', async event => {
		const x = event.offsetX - data.xoff

		let chr, chrLen, position

		for (const c of data.chrLst) {
			if (c.xStart <= x && c.xStop >= x) {
				chr = c.chr
				chrLen = c.chrLen
				position = Math.ceil((c.chrLen / (c.xStop - c.xStart)) * (x - c.xStart))
				break
			}
		}
		if (!chr) return

		const start = Math.max(0, position - 500000),
			stop = Math.min(position + 500000, chrLen)

		if (bb) {
			// block already loaded, jump
			bb.jump_1basedcoordinate({ chr, start, stop })
			return
		}

		await loadBlock(chr, start, stop)
	})

	// block is not present yet. load block; an error is shown under the image, which can still be clicked
	async function loadBlock(chr, start, stop) {
		errorDiv?.remove()
		errorDiv = undefined
		try {
			bb = await plotSingleSampleGbtk(dslabel, sample, holder, genomeObj, q, q2, chr, start, stop)
		} catch (e) {
			errorDiv = holder.append('div').text('Error: ' + (e.message || e))
		}
	}
}

async function plotSingleSampleGbtk(dslabel, sample, holder, genomeObj, q, q2, chr, start, stop) {
	const body = {
		genome: genomeObj.name,
		dslabel,
		singleSampleGbtk: { dataType: q.singleSampleGbtk, sample: sample[q2.sample_id_key] }
	}
	const d2 = await dofetch3('termdb/mds3', { body })
	if (d2.error) throw d2.error
	// d2={path:str}
	if (!d2.path) return // no file
	// has bedgraph file, load block
	const tklst = getSingleSampleGbtkTracks(dslabel, sample, genomeObj, q, q2, d2.path)

	const bb = new (await import('#src/block')).Block({
		genome: genomeObj,
		holder: holder.append('div'),
		nobox: true,
		tklst,
		chr,
		start,
		stop
	})
	return bb
}

/** the tracks of the block of plotSingleSampleGbtk(): the track of the file of the sample, which is a file of the
dataset, and the gene track of the genome

path: of the file of the sample, as termdb/mds3 returns it for singleSampleGbtk */
export function getSingleSampleGbtkTracks(dslabel, sample, genomeObj, q, q2, path) {
	const tklst = asDsTracks(
		[
			{
				type: 'bigwig',
				name: sample[q2.sample_id_key],
				file: path,
				height: 100,
				scale: { min: q2.min, max: q2.max },
				pcolor: q.positiveColor,
				ncolor: q.negativeColor
			}
		],
		dslabel
	)
	first_genetrack_tolist(genomeObj, tklst)
	return tklst
}
