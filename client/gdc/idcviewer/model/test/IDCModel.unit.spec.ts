import tape from 'tape'
import type { GdcFilter, ResponseHit } from '../../IDCTypes'
import { IDC_API, IDC_SQL_PAGE_SIZE, IDCViewerDefaults } from '../../settings/defaults'
import { IDCModel } from '../IDCModel'

/* Tests
    loadIdcIndex()
    loadIdcIndex() errors
    getStudies()
    getCaseFromCurrentCohort()

These do not request the IDC API or the GDC API: the model gets a fetch function that answers the requests that
a test expects, and throws on any other request.
*/

/** A request that a test expects, and the response to it. The body is the parsed JSON body of a POST request. */
type Route = {
	matches: (url: string, body: any) => boolean
	respond: (body: any) => { status?: number; json: unknown }
}

type Request = { url: string; body: any }

const GDC_API = 'https://gdc.test'

const versionRoute: Route = {
	matches: url => url == `${IDC_API}/version`,
	respond: () => ({ json: { idc_version: 'v26', idc_index_data_version: '26.0.0', api_version: '3.0.0b9' } })
}
const projectsRoute: Route = {
	matches: url => url == `${GDC_API}/projects?size=10000&fields=project_id`,
	respond: () => ({ json: { data: { hits: ['TCGA-BRCA', 'CPTAC-2', 'CPTAC-3', 'FM-AD'].map(getProjectHit) } } })
}
const collectionsRoute: Route = {
	matches: (url, body) => isSql(url) && body.sql.startsWith('SELECT DISTINCT collection_id FROM index'),
	respond: () => ({
		json: getSqlResponse(['tcga_brca', 'cptac_luad', 'nlst'].map(collection_id => ({ collection_id })))
	})
}

tape('\n', function (test) {
	test.comment('-***- gdc/idcviewer/model/IDCModel -***-')
	test.end()
})

tape('loadIdcIndex()', async function (test) {
	// more patients than one page of the IDC API
	const patients = [
		...Array.from({ length: IDC_SQL_PAGE_SIZE }, (_, i) => ({ collection_id: 'cptac_luad', PatientID: `C3L-${i}` })),
		{ collection_id: 'tcga_brca', PatientID: 'TCGA-A1' },
		{ collection_id: 'tcga_brca', PatientID: 'TCGA-A2' }
	]
	const { fetch, requests } = getFetch([versionRoute, projectsRoute, collectionsRoute, getPatientsRoute(patients)])
	const index = await new IDCModel(`${GDC_API}/`, fetch).loadIdcIndex()

	test.deepEqual(index.version, { idc_version: 'v26', api_version: '3.0.0b9' }, 'should return the IDC versions')
	test.deepEqual(
		[...index.projectCollections],
		[
			['TCGA-BRCA', ['tcga_brca']],
			['CPTAC-2', ['cptac_luad']],
			['CPTAC-3', ['cptac_luad']]
		],
		'should return the collections of each GDC project'
	)
	const patientRequests = requests.filter(r => r.body?.sql.includes('PatientID'))
	test.deepEqual(
		patientRequests.map(r => r.body.sql.match(/LIMIT \d+ OFFSET \d+$/)?.[0]),
		[`LIMIT ${IDC_SQL_PAGE_SIZE} OFFSET 0`, `LIMIT ${IDC_SQL_PAGE_SIZE} OFFSET ${IDC_SQL_PAGE_SIZE}`],
		'should request the patients page by page, until a page is not full'
	)
	test.deepEqual(
		patientRequests.map(r => r.body.params),
		[
			['tcga_brca', 'cptac_luad'],
			['tcga_brca', 'cptac_luad']
		],
		'should request the patients of the collections that have a GDC project'
	)
	test.deepEqual(
		getClauses(index.caseFilter).map(clause => [clause.projectIds, clause.submitterIds.length]),
		[
			[['CPTAC-2', 'CPTAC-3'], IDC_SQL_PAGE_SIZE],
			[['TCGA-BRCA'], 2]
		],
		'should return a case filter with the patients of all pages, by the projects of their collection'
	)
	test.end()
})

tape('loadIdcIndex() errors', async function (test) {
	const patients = [{ collection_id: 'tcga_brca', PatientID: 'TCGA-A1' }]
	const patientsRoute = getPatientsRoute(patients)

	const truncatedRoute: Route = { ...patientsRoute, respond: () => ({ json: getSqlResponse(patients, true) }) }
	test.equal(
		await getLoadError([versionRoute, projectsRoute, collectionsRoute, truncatedRoute]),
		'IDC API: the result of a query is truncated',
		'should throw when the IDC API truncates a page'
	)

	const invalidRoute: Route = {
		...patientsRoute,
		respond: () => ({ status: 400, json: { error: { code: 'invalid_query', message: 'Binder Error' } } })
	}
	test.equal(
		await getLoadError([versionRoute, projectsRoute, collectionsRoute, invalidRoute]),
		'IDC API: Binder Error',
		'should throw the error message of the IDC API'
	)

	const noProjectRoute: Route = {
		...projectsRoute,
		respond: () => ({ json: { data: { hits: [getProjectHit('FM-AD')] } } })
	}
	test.equal(
		await getLoadError([versionRoute, noProjectRoute, collectionsRoute]),
		'No IDC collection matches a GDC project',
		'should throw when no collection has a GDC project, without requesting patients'
	)

	const gdcDownRoute: Route = { ...projectsRoute, respond: () => ({ status: 503, json: {} }) }
	test.match(
		await getLoadError([versionRoute, gdcDownRoute, collectionsRoute]),
		/^GDC API: 503/,
		'should throw when the GDC API does not return the projects'
	)
	test.end()
})

tape('getStudies()', async function (test) {
	const studyRows = [
		{
			collection_id: 'tcga_brca',
			PatientID: 'TCGA-A1',
			StudyInstanceUID: '1.1',
			StudyDate: '2020-01-01',
			StudyDescription: 'Histopathology',
			hasSlide: 1
		}
	]
	const studiesRoute: Route = {
		matches: (url, body) => isSql(url) && body.sql.includes('StudyInstanceUID'),
		respond: () => ({ json: getSqlResponse(studyRows) })
	}
	const projectCollections = new Map([
		['TCGA-BRCA', ['tcga_brca']],
		['CPTAC-3', ['cptac_luad', 'cptac_sar']]
	])
	const { fetch, requests } = getFetch([studiesRoute])
	const model = new IDCModel(GDC_API, fetch)

	const rows = await model.getStudies(
		[getHit('TCGA-A1', 'TCGA-BRCA'), getHit('C3L-1', 'CPTAC-3'), getHit('C3L-2', 'CPTAC-3'), getHit('X', 'FM-AD')],
		projectCollections
	)
	test.deepEqual(rows, studyRows, 'should return the study rows of the IDC API')
	test.equal(requests.length, 1, 'should make one request for a page of cases')
	test.deepEqual(
		requests[0].body.params,
		['tcga_brca', 'cptac_luad', 'cptac_sar', 'TCGA-A1', 'C3L-1', 'C3L-2', 'X'],
		'should request the collections of the projects of the cases, and the submitter ids of the cases'
	)
	test.equal(
		requests[0].body.sql.match(/\?/g)?.length,
		requests[0].body.params.length,
		'should have one placeholder per parameter in the query'
	)

	test.deepEqual(
		await model.getStudies([getHit('X', 'FM-AD')], projectCollections),
		[],
		'should return no study for cases of a project without a collection'
	)
	test.equal(requests.length, 1, 'should not request the IDC API for cases of a project without a collection')
	test.end()
})

tape('getCaseFromCurrentCohort()', async function (test) {
	const hits = [getHit('TCGA-A1', 'TCGA-BRCA')]
	const casesRoute: Route = {
		matches: url => url == `${GDC_API}/cases`,
		respond: () => ({ json: { data: { hits, pagination: { total: 1 } } } })
	}
	const { fetch, requests } = getFetch([casesRoute])
	const model = new IDCModel(GDC_API, fetch)
	const caseFilter: GdcFilter = { op: 'in', content: { field: 'submitter_id', value: ['TCGA-A1'] } }
	const filter0 = { op: 'in', content: { field: 'cases.project.project_id', value: ['TCGA-BRCA'] } }

	const re = await model.getCaseFromCurrentCohort(
		{ ...IDCViewerDefaults, filter0, searchFilter: 'a1, ', pageSize: 50, currentPage: 3 },
		caseFilter
	)
	test.deepEqual(re.hits, hits, 'should return the cases of the GDC API')
	const body = requests[0].body
	test.deepEqual(
		[body.case_filters, body.from, body.size, body.sort],
		[filter0, 100, 50, 'submitter_id:asc'],
		'should request the page of the cohort, sorted'
	)
	test.equal(body.filters.op, 'and', 'should combine the filters with and')
	test.deepEqual(body.filters.content[0], caseFilter, 'should filter by the case filter')
	test.deepEqual(
		body.filters.content[1].content.map(f => f.content.value),
		Array(10).fill(['*A1*', '*a1*', '*a1*']),
		'should filter by the search text, in upper and lower case, on 10 id fields'
	)

	await model.getCaseFromCurrentCohort({ ...IDCViewerDefaults }, caseFilter)
	test.deepEqual(
		requests[1].body.filters,
		{ op: 'and', content: [caseFilter] },
		'should filter by the case filter only, when there is no search text'
	)

	await model.getCaseFromCurrentCohort({ ...IDCViewerDefaults })
	test.notOk('filters' in requests[2].body, 'should not filter, without a case filter and a search text')
	test.end()
})

/** Make a fetch function that answers the requests of the routes, and throws on any other request */
function getFetch(routes: Route[]): {
	fetch: (url: string, init?: RequestInit) => Promise<Response>
	requests: Request[]
} {
	const requests: Request[] = []
	async function fetch(url: string, init?: RequestInit): Promise<Response> {
		const body = typeof init?.body == 'string' ? JSON.parse(init.body) : undefined
		const route = routes.find(r => r.matches(url, body))
		if (!route) throw new Error(`unexpected request: ${url} ${init?.body || ''}`)
		requests.push({ url, body })
		const { status = 200, json } = route.respond(body)
		return new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } })
	}
	return { fetch, requests }
}

/** Answers the query of the patients with the page of the LIMIT and OFFSET of the query */
function getPatientsRoute(patients: { collection_id: string; PatientID: string }[]): Route {
	return {
		matches: (url, body) => isSql(url) && body.sql.startsWith('SELECT DISTINCT collection_id, PatientID'),
		respond: body => {
			const [, limit, offset] = body.sql.match(/LIMIT (\d+) OFFSET (\d+)$/)
			return { json: getSqlResponse(patients.slice(Number(offset), Number(offset) + Number(limit))) }
		}
	}
}

async function getLoadError(routes: Route[]): Promise<string> {
	try {
		await new IDCModel(GDC_API, getFetch(routes).fetch).loadIdcIndex()
		return 'no error'
	} catch (e: any) {
		return e.message
	}
}

function isSql(url: string): boolean {
	return url == `${IDC_API}/sql`
}

function getSqlResponse(rows: object[], truncated = false) {
	return { columns: Object.keys(rows[0] || {}), rows, row_count: rows.length, truncated, max_rows: IDC_SQL_PAGE_SIZE }
}

function getProjectHit(project_id: string) {
	return { id: project_id, project_id }
}

/** The project ids and submitter ids of each clause of a case filter */
function getClauses(caseFilter: GdcFilter): { projectIds: string[]; submitterIds: string[] }[] {
	const clauses: any[] = caseFilter.op == 'or' ? caseFilter.content : []
	return clauses.map(clause => ({
		projectIds: clause.content[0].content.value,
		submitterIds: clause.content[1].content.value
	}))
}

function getHit(submitter_id: string, project_id: string): ResponseHit {
	return {
		id: `id-${submitter_id}`,
		case_id: `id-${submitter_id}`,
		submitter_id,
		disease_type: '',
		primary_site: '',
		project: { project_id, program: { name: project_id.split('-')[0] } },
		samples: []
	}
}
