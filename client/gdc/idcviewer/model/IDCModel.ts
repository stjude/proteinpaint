import type {
	CasesResponse,
	GdcFilter,
	IDCIndex,
	IDCPatient,
	IDCStudyRow,
	IDCVersion,
	IDCViewerOpts,
	ResponseHit
} from '../IDCTypes'
import { IDC_API, IDC_SQL_PAGE_SIZE } from '../settings/defaults'
import { buildCaseFilter, mapCollectionsToProjects, mapProjectsToCollections } from './collectionProjects'

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/** The response of the /sql endpoint of the IDC API */
type IDCSqlResponse<Row> = {
	rows: Row[]
	/** true when the query has more rows than the API returns in one response */
	truncated: boolean
}

/** Handles all data fetching for the IDC viewer, from the IDC API and the GDC API. */
export class IDCModel {
	#GDC_API: string
	#fetch: Fetch

	/** The fetch argument is for tests */
	constructor(GDC_API?: string, fetchFn: Fetch = (url, init) => fetch(url, init)) {
		let api = GDC_API || 'https://api.gdc.cancer.gov'
		while (api.endsWith('/')) api = api.slice(0, -1)
		this.#GDC_API = api
		this.#fetch = fetchFn
	}

	/** Load what is needed to find the GDC cases that have images in IDC, see collectionProjects.ts */
	async loadIdcIndex(): Promise<IDCIndex> {
		const [version, projectIds, collectionIds] = await Promise.all([
			this.getIdcVersion(),
			this.getGdcProjectIds(),
			this.getIdcCollectionIds()
		])
		const collectionProjects = mapCollectionsToProjects(collectionIds, projectIds)
		const patients = await this.getIdcPatients([...collectionProjects.keys()])
		const caseFilter = buildCaseFilter(patients, collectionProjects)
		if (!caseFilter) throw new Error('No IDC collection matches a GDC project')
		return { caseFilter, projectCollections: mapProjectsToCollections(collectionProjects), version }
	}

	/** Fetch cases from the GDC API matching the search of the user, the page and the sorting.
	 *  With a caseFilter, only the cases that it matches are returned. */
	async getCaseFromCurrentCohort(
		{ searchFilter = '', pageSize = 20, currentPage = 1, filter0, sortBy, sortDirection }: IDCViewerOpts,
		caseFilter?: GdcFilter
	): Promise<CasesResponse['data']> {
		const filters = [caseFilter, getSearchFilter(searchFilter)].filter(f => f !== undefined)
		const body = {
			fields: 'case_id,submitter_id,disease_type,primary_site,project.project_id',
			case_filters: filter0,
			from: (currentPage - 1) * pageSize,
			size: pageSize,
			...(filters.length ? { filters: { op: 'and', content: filters } } : {}),
			expand: 'samples.portions.slides,project.program',
			sort: `${sortBy}:${sortDirection}`
		}
		const re: CasesResponse = await this.#fetch(`${this.#GDC_API}/cases`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json', connection: 'close' },
			body: JSON.stringify(body)
		}).then(r => r.json())
		if (!Array.isArray(re?.data?.hits)) throw new Error('re.data.hits not array')
		if (!Number.isFinite(re.data.pagination?.total)) throw new Error('re.data.pagination.total not number')
		const caseHits = re.data.hits.map(hit => {
			if (!hit.id) throw new Error('hit.id is missing')
			return hit
		})
		return { hits: caseHits, pagination: re.data.pagination }
	}

	/** Fetch the imaging studies of the cases from the IDC API, one row per study.
	 *  The rows are of the patients with the submitter_id of a case, in the collections of the projects of the cases:
	 *  they can include a patient of another project, so match each case by both its project and its submitter_id. */
	async getStudies(caseHits: ResponseHit[], projectCollections: Map<string, string[]>): Promise<IDCStudyRow[]> {
		const collectionIds = unique(caseHits.flatMap(hit => projectCollections.get(hit.project.project_id) || []))
		const patientIds = unique(caseHits.map(hit => hit.submitter_id))
		if (!collectionIds.length || !patientIds.length) return []
		return await this.queryIdc<IDCStudyRow>(
			`SELECT collection_id, PatientID, StudyInstanceUID,
				min(StudyDate) AS StudyDate,
				min(StudyDescription) AS StudyDescription,
				max(CASE WHEN Modality = 'SM' THEN 1 ELSE 0 END) AS hasSlide
			FROM index
			WHERE collection_id IN (${placeholders(collectionIds)}) AND PatientID IN (${placeholders(patientIds)})
			GROUP BY collection_id, PatientID, StudyInstanceUID
			ORDER BY min(StudyDate), StudyInstanceUID, collection_id, PatientID`,
			[...collectionIds, ...patientIds]
		)
	}

	private async getIdcVersion(): Promise<IDCVersion> {
		const response = await this.#fetch(`${IDC_API}/version`)
		if (!response.ok) throw new Error(`IDC API: ${response.status} ${response.statusText}`)
		const version = await response.json()
		if (typeof version?.idc_version != 'string') throw new Error('IDC API: no idc_version')
		return { idc_version: version.idc_version, api_version: String(version.api_version) }
	}

	private async getGdcProjectIds(): Promise<string[]> {
		// GDC has about 100 projects
		const response = await this.#fetch(`${this.#GDC_API}/projects?size=10000&fields=project_id`)
		if (!response.ok) throw new Error(`GDC API: ${response.status} ${response.statusText}`)
		const re = await response.json()
		if (!Array.isArray(re?.data?.hits)) throw new Error('GDC API: projects not array')
		return re.data.hits.map(hit => {
			if (typeof hit.project_id != 'string') throw new Error('GDC API: no project_id')
			return hit.project_id
		})
	}

	private async getIdcCollectionIds(): Promise<string[]> {
		const rows = await this.queryIdc<{ collection_id: string }>(
			'SELECT DISTINCT collection_id FROM index ORDER BY collection_id',
			[]
		)
		return rows.map(row => row.collection_id)
	}

	private async getIdcPatients(collectionIds: string[]): Promise<IDCPatient[]> {
		if (!collectionIds.length) return []
		return await this.queryIdc<IDCPatient>(
			`SELECT DISTINCT collection_id, PatientID FROM index
			WHERE collection_id IN (${placeholders(collectionIds)}) AND PatientID IS NOT NULL
			ORDER BY collection_id, PatientID`,
			collectionIds
		)
	}

	/** Get all rows of a query of the IDC API, which returns a limited number of rows per request.
	 *  The query must have an ORDER BY that gives the rows a fixed order, and no LIMIT. */
	private async queryIdc<Row>(sql: string, params: string[]): Promise<Row[]> {
		const rows: Row[] = []
		for (;;) {
			const page = await this.postIdcSql<Row>(`${sql} LIMIT ${IDC_SQL_PAGE_SIZE} OFFSET ${rows.length}`, params)
			// a page is truncated when the API has lowered its limit below the page size: rows would be skipped
			if (page.truncated) throw new Error('IDC API: the result of a query is truncated')
			rows.push(...page.rows)
			if (page.rows.length < IDC_SQL_PAGE_SIZE) return rows
		}
	}

	private async postIdcSql<Row>(sql: string, params: string[]): Promise<IDCSqlResponse<Row>> {
		const response = await this.#fetch(`${IDC_API}/sql`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
			body: JSON.stringify({ sql, params, max_rows: IDC_SQL_PAGE_SIZE })
		})
		const re = await response.json().catch(() => undefined)
		if (!response.ok) throw new Error(`IDC API: ${re?.error?.message || `${response.status} ${response.statusText}`}`)
		if (!Array.isArray(re?.rows)) throw new Error('IDC API: rows not array')
		return { rows: re.rows, truncated: re.truncated === true }
	}
}

/** Make the filter for the text that the user typed in the search box: comma separated parts of the ids of
 *  a case or of its samples, portions, analytes and aliquots. Returns undefined when there is nothing to search. */
function getSearchFilter(searchFilter: string): GdcFilter | undefined {
	// Search is case-sensitve, and these asterisks are used to match substrings as wildcards replacement,
	// Could tighten search by sending every possible case-variant, but seems overkill
	// or if they actually have regular expression , but it doesnt seem that way
	const value = searchFilter
		.split(',')
		.map(s => s.trim())
		.filter(s => s.length > 0)
		.flatMap(s => [`*${s.toUpperCase()}*`, `*${s.toLowerCase()}*`, `*${s}*`])
	if (!value.length) return undefined
	const fields = [
		'case_id',
		'submitter_id',
		'samples.sample_id',
		'samples.submitter_id',
		'samples.portions.portion_id',
		'samples.portions.submitter_id',
		'samples.portions.analytes.analyte_id',
		'samples.portions.analytes.submitter_id',
		'samples.portions.analytes.aliquots.aliquot_id',
		'samples.portions.analytes.aliquots.submitter_id'
	]
	return { op: 'or', content: fields.map(field => ({ op: 'in', content: { field, value } })) }
}

function unique(values: string[]): string[] {
	return [...new Set(values)]
}

/** The "?, ?, ?" of a SQL list with one parameter per value */
function placeholders(values: string[]): string {
	return values.map(() => '?').join(', ')
}
