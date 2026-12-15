/*
 How close a sample is to each group of samples (e.g. each molecular subgroup), as nearest-centroid classifiers such
 as PAM50 tell it: the Spearman correlation of the sample with each group's centroid, over the genes that best
 characterize each group (by its shrunken centroid score). Both are centered by each gene's average of the groups'
 means, so that the genes high or low in every sample do not make every correlation high, and divided by the gene's
 spread within the groups, so that a gene that varies much in every group does not weigh more than the others. The
 groups of the sample's most similar samples are counted as well. Used by termdb/sampleOutliers.
*/

/** a row's count, mean and population sd over the samples of a group, for each row of a matrix */
export type GroupStats = { n: number[]; mean: (number | null)[]; sd: (number | null)[] }

/** rows with a mean, an sd and at least 2 values in every group */
export function getComparableRows(groups: GroupStats[], keep: (i: number) => boolean = () => true): number[] {
	const rows: number[] = []
	const nrows = groups[0]?.n.length || 0
	for (let i = 0; i < nrows; i++)
		if (keep(i) && groups.every(g => g.mean[i] != null && g.sd[i] != null && g.n[i] >= 2)) rows.push(i)
	return rows
}

/** the rows that best characterize each group, as the nearest shrunken centroids of Tibshirani et al. (PNAS 2002)
 * score them: d = (group mean - cohort mean) / (m * (s + s0)), with s the pooled within-group sd of the row, s0 the
 * median s of the rows, and m = sqrt(1/n - 1/N) for a group of n of the N samples. The perGroup rows of the greatest
 * |d| of each group, in turns of a rank for every group so that each keeps its best rows when there are more than max */
export function getMarkersPerGroup(groups: GroupStats[], rows: number[], perGroup: number, max: number): number[] {
	const G = groups.length
	const N = rows.map(i => groups.reduce((t, g) => t + g.n[i], 0))
	const M = rows.map((i, r) => groups.reduce((t, g) => t + g.n[i] * g.mean[i]!, 0) / N[r])
	const s = rows.map((i, r) =>
		Math.sqrt(groups.reduce((t, g) => t + g.n[i] * g.sd[i]! ** 2, 0) / Math.max(1, N[r] - G))
	)
	const s0 = median(s)
	// each group's rows by |d|, the greatest first
	const ranked = groups.map(g =>
		rows
			.map((i, r) => {
				const m = Math.sqrt(Math.max(1 / g.n[i] - 1 / N[r], 1e-12))
				return { i, d: Math.abs((g.mean[i]! - M[r]) / (m * Math.max(s[r] + s0, 1e-12))) }
			})
			.filter(x => Number.isFinite(x.d))
			.sort((a, b) => b.d - a.d)
	)
	const markers: number[] = []
	const taken = new Set<number>()
	for (let rank = 0; rank < perGroup; rank++)
		for (const list of ranked) {
			if (markers.length >= max) return markers
			// the group's best row not taken yet, so that a row two groups share does not cost one of them a turn
			const next = list.find(x => !taken.has(x.i))
			if (!next) continue
			taken.add(next.i)
			markers.push(next.i)
			list.splice(list.indexOf(next), 1)
		}
	return markers
}

function median(values: number[]): number {
	const v = values.filter(Number.isFinite).sort((a, b) => a - b)
	if (!v.length) return 0
	const h = Math.floor(v.length / 2)
	return v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2
}

/** what each marker's values are centered by and divided by. The mean is the average of the groups' means, each
 * group counting the same: weighted by their counts it would be near the mean of a group much larger than the
 * others, whose centroid would then be near 0 at every marker and its ranks noise. The scale is the marker's pooled
 * within-group sd plus the median of that of the markers, so that a marker that hardly varies is not blown up */
export function getCenter(groups: GroupStats[], markers: number[]): { mean: number[]; scale: number[] } {
	const mean: number[] = [],
		sd: number[] = []
	for (const i of markers) {
		let N = 0,
			sum = 0,
			ssw = 0
		for (const g of groups) {
			N += g.n[i]
			sum += g.mean[i]!
			ssw += g.n[i] * g.sd[i]! ** 2
		}
		mean.push(sum / groups.length)
		sd.push(Math.sqrt(ssw / N))
	}
	const s0 = median(sd)
	return { mean, scale: sd.map(s => s + s0 || 1) }
}

/** the ranks of the values, ties at their average rank */
export function getRanks(values: ArrayLike<number>): Float64Array {
	const idx = Array.from(values, (_, i) => i).sort((a, b) => values[a] - values[b])
	const r = new Float64Array(values.length)
	for (let i = 0; i < idx.length; ) {
		let j = i
		while (j + 1 < idx.length && values[idx[j + 1]] == values[idx[i]]) j++
		for (let k = i; k <= j; k++) r[idx[k]] = (i + j) / 2 + 1
		i = j + 1
	}
	return r
}

/** Pearson correlation; of ranks, the Spearman correlation. NaN when either has no variance */
export function pearson(a: ArrayLike<number>, b: ArrayLike<number>): number {
	const n = a.length
	let ma = 0,
		mb = 0
	for (let i = 0; i < n; i++) {
		ma += a[i]
		mb += b[i]
	}
	ma /= n
	mb /= n
	let sab = 0,
		saa = 0,
		sbb = 0
	for (let i = 0; i < n; i++) {
		const da = a[i] - ma,
			db = b[i] - mb
		sab += da * db
		saa += da * da
		sbb += db * db
	}
	return sab / Math.sqrt(saa * sbb)
}

/** the groups of the k samples whose ranks correlate the most with the sample's, as counts, the most first */
export function getNeighborCounts(
	sampleRanks: Float64Array,
	others: { value: string; ranks: Float64Array }[],
	k: number
): { value: string; n: number }[] {
	const nearest = others
		.map(o => ({ value: o.value, rho: pearson(sampleRanks, o.ranks) }))
		.filter(o => Number.isFinite(o.rho))
		.sort((a, b) => b.rho - a.rho)
		.slice(0, k)
	const counts = new Map<string, number>()
	for (const o of nearest) counts.set(o.value, (counts.get(o.value) || 0) + 1)
	return [...counts].map(([value, n]) => ({ value, n })).sort((a, b) => b.n - a.n)
}
