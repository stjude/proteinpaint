/** The dataset's links between the methylation of a region and the expression of a nearby gene
 * (ds.queries.dnaMethylation.expressionLinks), drawn along the genome */
export type MethylationLinksRequest = {
	genome: string
	dslabel: string
	/** px of the plot area, and of a dot's radius, which pads the image on every side */
	plotWidth: number
	plotHeight: number
	pngDotRadius: number
	devicePixelRatio?: number
	/** The cohort. With either one, and when the dataset has the values behind its links (expressionLinks.valuesFile),
	 * each link is tested again in the samples that pass, and those that hold are drawn with their values there. */
	filter?: any
	filter0?: any
	/** What to draw. 'known', the default: the dataset's links, tested again in the cohort when there is one. 'scan':
	 * the links of `layer` that a new scan of the genome finds in the cohort's samples, or in all samples without a
	 * cohort (needs expressionLinks.scan). 'subset': the links that a few samples carry, which a new scan finds in
	 * the cohort's samples, or in all samples without a cohort; a dataset without expressionLinks.scan gives those
	 * of expressionLinks.subsetFile instead, as they are. Not with groups. */
	mode?: 'known' | 'scan' | 'subset'
	/** Only the links of one direction, by the sign of their correlation: of the known links, or of those that a scan
	 * looks for. Absent: both. */
	direction?: 'negative' | 'positive'
	/** Color the links by where their region lies for its gene, when they say so (genePart). Absent: by direction,
	 * and those of one direction by whether their region is on a regulatory element. Not with groups or a subset. */
	colorBy?: 'genePart'
	/** Draw only the links whose region lies at this place for its gene, a genePart of the links, after they are
	 * tested or scanned as without it. A place that none of the links has is ignored. Not with a subset. */
	genePart?: string
	/** a key of expressionLinks.scan.layers: what a region's methylation is linked to. Absent: the first layer */
	layer?: string
	/** Two groups of samples, each by a filter of its own, which is used whole (not joined to `filter`). The genome is
	 * scanned in the samples of both, and each link also gets the difference between the groups. */
	groups?: { name: string; filter?: any; filter0?: any }[]
}

/** One link. The dataset's file has one row per link under a header line, tab-separated, with the columns
 * chr, start, stop, gene, rho, delta_beta, score, n_cpg and optionally ccre (1 or 0), distance and gene_part. A file
 * of links that a few samples carry also has subset_samples, meth_diff and feature_diff, and optionally
 * subset_sample_names. */
export type MethylationLink = {
	chr: string
	/** the region, 0-based */
	start: number
	stop: number
	gene: string
	/** Correlation of the region's methylation with the gene's expression across samples. Its sign is the link's
	 * direction: negative, the more methylated the region the lower the expression, or positive. */
	rho: number
	/** mean methylation of the region in the fifth of the samples with the lowest expression of the gene, minus that
	 * in the fifth with the highest */
	deltaBeta: number
	/** what the links are ranked by, such as -rho x deltaBeta, which is above 0 for either direction when the
	 * correlation and the difference agree */
	score: number
	nCpg: number
	/** the region is on a candidate cis-regulatory element */
	ccre?: boolean
	/** bases from the region to the gene's start site, or to the linked feature */
	distance?: number
	/** where the region lies for its gene, in the dataset's words: such as 'promoter', 'gene body', 'outside the gene' */
	genePart?: string
	/** what the region is linked to, when that is not the expression of the gene: such as one start site of the gene */
	feature?: string
	/** what the linked feature is, in the dataset's words, such as what a start site encodes; the scan names the
	 * column (scan.featureClass) */
	featureClass?: string
	/** From a scan without two groups: the group of samples, among those that a covariate of the scan marks (such as
	 * a subtype), in which the linked feature differs from the other samples (q under 0.05), the one with the
	 * largest difference when several do; and that difference, the mean in the group minus that of the others */
	differsIn?: string
	differsInBy?: number
	/** the other genes that the region is linked to, among the links given with this one */
	otherGenes?: string[]
	/** For a link that a few samples carry: how many. In these samples the region's methylation is apart from that
	 * of the other samples, and the linked feature too, the other way. Such a link has methDiff and featureDiff, of
	 * these samples minus the others, and higherIn, with these samples as the second group. */
	subsetSamples?: number
	/** On the server only, from a scan or the file's column subset_sample_names (comma-separated): the names of these
	 * samples. Never sent: a response has subsetSampleIds instead, for a request that may see sample ids. */
	subsetSampleNames?: string[]
	/** in a response: the dataset's ids of these samples, for a request that may see sample ids */
	subsetSampleIds?: number[]
	/** With two groups: the second group minus the first, of the region's methylation (adjusted for what the dataset's
	 * scan file marks) and of the linked feature, each with its Benjamini-Hochberg q over the links */
	methDiff?: number
	methQ?: number
	featureDiff?: number
	featureQ?: number
	/** With two groups, for a link that carries their difference: the group in which the linked feature is higher.
	 * Such a link's region and feature both differ between the groups (q under 0.05), as the link has them across
	 * samples: in opposite directions for a negative link, in the same direction for a positive one */
	higherIn?: 'first' | 'second'
}

/** The values behind a dataset's links, per sample of the scan that found them: what it takes to test a link again
 * in some of these samples. A json file with these keys. */
export type MethylationLinkValues = {
	/** sample names; every array of values below has one value per sample, in this order */
	samples: string[]
	/** what the scan adjusted its correlations for */
	covariates: { name: string; values: number[] }[]
	/** by gene: its expression */
	expression: Record<string, number[]>
	/** by a link's region as chr:start-stop: the region's methylation, null where missing, and that of the wider
	 * domain around it, which the correlation is also adjusted for */
	regions: Record<string, { beta: (number | null)[]; domain: number[] }>
}

export type MethylationLinksResponse =
	| {
			/** the plot's dots, base64 */
			png: string
			/** as GRIN2's Manhattan plot takes it; points[] are the links, each with where its dot is drawn */
			plotData: any
			/** set when the links were tested again in the request's cohort: plotData has those that hold in it */
			cohort?: {
				/** samples of the cohort among those of the scan */
				samples: number
				/** samples of the scan */
				scanned: number
				/** links tested, the dataset's */
				links: number
			}
			/** set when the links are those of a scan run for this request */
			scan?: {
				layer: string
				/** samples of the scan file that were scanned */
				samples: number
				/** those samples, of a scan for the links of a few samples: only for a request that may see sample ids */
				sampleIds?: number[]
				/** pairs of a region and a feature tested */
				pairs: number
				/** the share of the links expected by chance, estimated from pairs that cannot be links */
				fdr: number
				/** set when every pair of a direction that passed the scan's first screen (P < 0.001) is a link: the
				 * threshold stopped at the screen, and weaker pairs might be links too */
				screenReached?: boolean
				/** of a scan for the links of a few samples: how many genes it gives a score, which the gene set
				 * enrichment route can rank them by (its linkScan) */
				rankedGenes?: number
				/** set when the links say what their feature is (featureClass): the column that shows it */
				featureClass?: { label: string; tooltip: string }
				/** with two groups: each with its samples among those scanned */
				groups?: { name: string; samples: number }[]
			}
			/** set when the links say where their region lies for its gene (genePart): how many there are at each
			 * place, by direction, before the request's genePart leaves any out */
			parts?: {
				/** all the links, of which plotData has those of the request's genePart */
				links: number
				/** the color of each direction */
				colors: { negative: string; positive: string }
				counts: { part: string; negative: number; positive: number }[]
			}
	  }
	| { error: string }
