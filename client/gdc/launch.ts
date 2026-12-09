/* launch from runpp() call. GDC react wrappers in the GFF repo use this method, to launch apps in gdc portal
on matching with a flag, imports corresponding plot script, and returns api object to runpp()
when no flags are matched, returns undefined

note that this launch method has been adopted by non-gdc ds, for launching some plots in non-gdc portals
*/
export async function mayLaunchGdcPlotFromRunpp(arg, app) {
	if (arg.geneSearch4GDCmds3) {
		const _ = await import('./lollipop.js')
		return await _.init(arg, app.holder0, app.genomes)
	}
	if (arg.launchIdc) {
		const _ = await import('./idcviewer/IDCViewer.ts')
		return await _.init(arg, app.holder0)
	}
	if (arg.launchGdcGb) {
		const _ = await import('./gb.ts')
		return await _.init(arg, app.holder0, app.genomes)
	}
	if (arg.launchGdcMatrix) {
		const _ = await import('./oncomatrix.js')
		return await _.init(arg, app.holder0, app.genomes)
	}
	if (arg.launchGdcHierCluster) {
		const _ = await import('./geneExpClustering.js')
		return await _.init(arg, app.holder0, app.genomes)
	}
	if (arg.launchGdcMaf) {
		const _ = await import('./maf.js')
		return await _.gdcMAFui(arg, app.holder0)
	}
	if (arg.launchGdcGrin2) {
		const _ = await import('./grin2.ts')
		return await _.gdcGRIN2ui(arg, app.holder0, app.genomes)
	}
	if (arg.launchGdcScRNAseq) {
		const _ = await import('./singlecell.ts')
		return await _.init(arg, app.holder0, app.genomes)
	}
	if (arg.launchGdcScApp) {
		const _ = await import('./sc.ts')
		return await _.init(arg, app.holder0, app.genomes)
	}
	if (arg.launchGdcCorrelation) {
		const _ = await import('./correlation.ts')
		return await _.init(arg, app.holder0, app.genomes)
	}
	if (arg.launchGdcScatter) {
		const _ = await import('./scatter.ts')
		return await _.init(arg, app.holder0, app.genomes)
	}
	if (arg.launchGdcDE) {
		const _ = await import('./DE.ts')
		return await _.init(arg, app.holder0, app.genomes)
	}
	if (arg.launchGdcDM) {
		const _ = await import('./DM.ts')
		return await _.init(arg, app.holder0, app.genomes)
	}
	if (arg.gdcbamslice) {
		const _ = await import('./bam.js')
		arg.gdcbamslice.filter0 = arg.filter0
		return await _.bamsliceui(arg.gdcbamslice, app.holder0, app.genomes)
	}
}

/* launch from url param; this is for local testing and not used in gdc portal
returns true for a match
*/
export async function mayLaunchGdcPlotFromUrlparam(urlp, arg) {
	if (urlp.has('gdcbamslice')) {
		// for local testing, not used in gdc portal
		const _ = await import('./bam.js')
		_.bamsliceui(
			{
				debugmode: arg.debugmode,
				stream2download: urlp.has('stream2download') // for testing only, launch the app in "download mode", will not visualize
			} as any,
			arg.holder,
			arg.genomes
		)
		return true
	}
	if (urlp.has('gdcmaf')) {
		// for local testing, not used in gdc portal
		const _ = await import('./maf.js')
		const p: any = {
			debugmode: arg.debugmode
		}
		if (urlp.has('filter0')) p.filter0 = urlp.get('filter0')
		_.gdcMAFui(p, arg.holder)
		return true
	}
	if (urlp.has('gdcidc')) {
		const _ = await import('./idcviewer/IDCViewer.ts')
		const p: any = {
			filter0: urlp.get('filter0')
		}
		return await _.init(p, arg.holder)
	}
	if (urlp.has('gdcgrin2')) {
		// for local testing, not used in gdc portal
		const _ = await import('./grin2.ts')
		const p: any = {
			debugmode: arg.debugmode
		}
		if (urlp.has('filter0')) p.filter0 = urlp.get('filter0')
		_.gdcGRIN2ui(p, arg.holder, arg.genomes)
		return true
	}
	if (urlp.has('gdccorrelation')) {
		// for local testing, not used in gdc portal
		const _ = await import('./correlation.ts')
		const p: any = {
			debugmode: arg.debugmode
		}
		if (urlp.has('filter0')) p.filter0 = urlp.get('filter0')
		_.init(p, arg.holder, arg.genomes)
		return true
	}
	if (urlp.has('gdcgeneexpclustering')) {
		/* for local testing, not used in gdc portal. urlmap() lower-cases the keys, so the url can spell them as
		?gdcGeneExpClustering=1&maxGenes=5&filter0={...}
		same launch as runpp({launchGdcHierCluster:true}): the top variably expressed genes of the filter0
		cohort, up to maxGenes, are loaded and clustered
		a non-gdc ds that has adopted this launcher adds &dslabel=MMRF, and &genome= when not hg38
		&showEditUI=1 first shows the gene set edit ui, to select the genes before clustering */
		const _ = await import('./geneExpClustering.js')
		const p: any = {
			debug: arg.debugmode,
			// init() looks up .sja_root_holder inside its arg.holder; here arg.holder is the root holder itself
			holder: arg.holder.node().parentNode
		}
		if (urlp.has('genome')) p.genome = urlp.get('genome')
		if (urlp.has('dslabel')) p.dslabel = urlp.get('dslabel')
		if (urlp.has('filter0')) p.filter0 = urlp.get('filter0')
		if (urlp.has('maxgenes')) p.settings = { hierCluster: { maxGenes: urlp.get('maxgenes') } }
		if (urlp.has('showeditui')) p.opts = { geneset: { showEditUI: true } }
		await _.init(p, arg.holder, arg.genomes)
		return true
	}
}
