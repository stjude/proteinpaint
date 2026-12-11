type CellCache = {
	cellIds: string[]
	sampleIds: string[]
	x: Float32Array
	y: Float32Array
	byCellId: Map<string, number>
	/** cell type column index => cell type of each cell */
	cellTypes: Map<number, string[]>
}

type MetaResultIdxs = {
	cell: number
	sample: number
	x: number
	y: number
	/** indexes of the cell type columns */
	cellTypes?: number[]
}

/** cell type => sample integer id => fraction of the cells of the sample that are of the cell type */
type CellTypeFractions = Map<string, Map<any, number>>

export class SingleCellMetaCache {
	sampleIntIds = new Set<any>()
	sampleIntId2Name = new Map<any, string>()
	sampleName2IntId = new Map<string, any>()
	metaIdMap = new Map<string, Map<string, string>>()
	metaResultNames = new Set<string>()
	/** cell type column index => fractions, of the meta result that was added last. A column is missing
	 * when the meta result has no cell of a cohort sample. */
	cellTypeFractions = new Map<number, CellTypeFractions>()

	registerCohortSample(sampleName: string, sampleIntId: any): void {
		/** Sample INT ids correspond to the primary key in the termdb */
		this.sampleIntIds.add(sampleIntId)
		this.sampleIntId2Name.set(sampleIntId, sampleName)
		this.sampleName2IntId.set(sampleName, sampleIntId)
	}

	addMetaResult(
		metaResultName: string,
		text: string,
		idxs: MetaResultIdxs,
		sampleName2id: (sampleName: string) => any
	): void {
		const cellCache = this.initCellCacheFromText(text, idxs)
		this.mapMetaResult(metaResultName, cellCache, sampleName2id)
	}

	private initCellCacheFromText(text: string, idxs: MetaResultIdxs): CellCache {
		const lines = text.trim().split('\n')
		if (!lines[0]) throw new Error('meta result file is empty')
		const headerColumnCount = lines[0].split('\t').length

		const cellIdIdx = idxs?.cell ?? 0
		const sampleIdIdx = idxs?.sample ?? 1
		const xIdx = idxs.x
		const yIdx = idxs.y
		const cellTypeIdxs = idxs.cellTypes || []

		if (!Number.isInteger(xIdx) || xIdx < 0 || xIdx >= headerColumnCount)
			throw new Error('X column index is invalid in ds file')
		if (!Number.isInteger(yIdx) || yIdx < 0 || yIdx >= headerColumnCount)
			throw new Error('Y column index is invalid in ds file')
		for (const idx of cellTypeIdxs) {
			if (!Number.isInteger(idx) || idx < 0 || idx >= headerColumnCount)
				throw new Error('cell type column index is invalid in ds file')
		}

		const n = lines.length - 1

		const cellIds: string[] = new Array(n)
		const sampleIds: string[] = new Array(n)
		const x = new Float32Array(n)
		const y = new Float32Array(n)
		const cellTypes = new Map<number, string[]>(cellTypeIdxs.map(idx => [idx, new Array(n)]))

		const byCellId = new Map<string, number>()

		for (let i = 1; i < lines.length; i++) {
			const row = lines[i].split('\t').map(s => s.trim())
			const rowIdx = i - 1

			const cellId = row[cellIdIdx]
			const sampleName = row[sampleIdIdx]

			cellIds[rowIdx] = cellId
			sampleIds[rowIdx] = sampleName
			x[rowIdx] = Number(row[xIdx])
			y[rowIdx] = Number(row[yIdx])

			if (!cellId) throw new Error(`meta result row missing cell id at row index ${rowIdx + 1}`)
			if (!sampleName) throw new Error(`meta result row missing sample id at row index ${rowIdx + 1}`)
			if (!Number.isFinite(x[rowIdx]) || !Number.isFinite(y[rowIdx])) {
				throw new Error(`meta result row has non-numeric x/y at row index ${rowIdx + 1}`)
			}

			byCellId.set(cellId, rowIdx)

			for (const [idx, columnCellTypes] of cellTypes) {
				const cellType = row[idx]
				if (!cellType) throw new Error(`meta result row missing cell type at row index ${rowIdx + 1}`)
				columnCellTypes[rowIdx] = cellType
			}
		}

		return { cellIds, sampleIds, x, y, byCellId, cellTypes }
	}

	private mapMetaResult(
		metaResultName: string,
		cellCache: CellCache,
		sampleName2id: (sampleName: string) => any
	): void {
		const byCellId = new Map<string, string>()
		const sample2total = new Map<any, number>() // sample => number of cells
		// cell type column index => cellType => sample => number of cells
		const column2cellType2sample2abundance = new Map<number, Map<string, Map<any, number>>>()

		for (let i = 0; i < cellCache.cellIds.length; i++) {
			const cellId = cellCache.cellIds[i]
			const sampleName = cellCache.sampleIds[i]
			if (!cellId) throw new Error(`meta result row missing cell id at row index ${i + 1}`)
			if (!sampleName) throw new Error(`meta result row missing sample id at row index ${i + 1}`)

			byCellId.set(cellId, sampleName)

			const sampleIntId = sampleName2id(sampleName)
			if (sampleIntId !== undefined) {
				this.registerCohortSample(sampleName, sampleIntId)
				sample2total.set(sampleIntId, (sample2total.get(sampleIntId) || 0) + 1)
				// determine abundances of the cell types of each column in each sample
				for (const [column, cellTypes] of cellCache.cellTypes) {
					const cellType = cellTypes[i]
					if (!cellType) throw new Error(`meta result row missing cell type at row index ${i + 1}`)
					if (!column2cellType2sample2abundance.has(column)) column2cellType2sample2abundance.set(column, new Map())
					const cellType2sample2abundance = column2cellType2sample2abundance.get(column)!
					if (!cellType2sample2abundance.has(cellType)) cellType2sample2abundance.set(cellType, new Map())
					const sample2abundance = cellType2sample2abundance.get(cellType)!
					sample2abundance.set(sampleIntId, (sample2abundance.get(sampleIntId) || 0) + 1)
				}
			}
		}

		this.metaResultNames.add(metaResultName)
		this.metaIdMap.set(metaResultName, byCellId)
		// determine cell type fractions in each sample, among all its cells. a sample without cells of a
		// cell type has a fraction of 0
		this.cellTypeFractions = new Map()
		for (const [column, cellType2sample2abundance] of column2cellType2sample2abundance) {
			const cellType2sample2fraction: CellTypeFractions = new Map()
			for (const [cellType, sample2abundance] of cellType2sample2abundance) {
				const sample2fraction = new Map<any, number>()
				for (const [sample, total] of sample2total) {
					sample2fraction.set(sample, (sample2abundance.get(sample) || 0) / total)
				}
				cellType2sample2fraction.set(cellType, sample2fraction)
			}
			this.cellTypeFractions.set(column, cellType2sample2fraction)
		}
	}
}
