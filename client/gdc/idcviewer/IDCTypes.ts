import type { Selection } from 'd3-selection'

/** A patient of an IDC collection, from the IDC API */
export type IDCPatient = {
	collection_id: string
	PatientID: string
}

/** An imaging study of an IDC patient, from the IDC API */
export type IDCStudyRow = {
	collection_id: string
	PatientID: string
	StudyInstanceUID: string
	StudyDate: string | null
	StudyDescription: string | null
	/** 1 when the study has a slide microscopy series, else 0 */
	hasSlide: number
}

export type IDCVersion = {
	/** the IDC data release, such as "v26" */
	idc_version: string
	api_version: string
}

/** A filter of the GDC API */
export type GdcFilter =
	| { op: 'in'; content: { field: string; value: string[] } }
	| { op: 'and' | 'or'; content: GdcFilter[] }

/** What the viewer loads once, to find the GDC cases that have images in IDC */
export type IDCIndex = {
	/** matches the GDC cases that have images in IDC */
	caseFilter: GdcFilter
	/** IDC collection ids by GDC project id */
	projectCollections: Map<string, string[]>
	version: IDCVersion
}

export type IDCStudy = {
	StudyInstanceUID: string
	collectionId: string
	/** a study with a slide microscopy series is opened in the histopathology viewer, any other in the radiology viewer */
	studyType: 'slide' | 'radiology'
	StudyDate: string
	StudyDescription: string
}

export type IDCViewerRow = {
	caseId: string
	programName: string
	project: string
	studiesList: IDCStudy[]
	studiesCount: number
	wsiCount: number
	radiologyCount: number
}

export interface ResponseHit {
	case_id: string
	disease_type: string
	id: string
	primary_site: string
	project: {
		project_id: string
		program: {
			name: string
		}
	}
	samples: any[]
	submitter_id: string
}

export interface Pagination {
	count: number
	from: number
	page: number
	pages: number
	size: number
	sort: string
	total: number
}

export interface CasesResponse {
	data: { hits: Array<ResponseHit>; pagination: Pagination }
}

export type SortByField = 'submitter_id' | 'project.project_id' | 'project.program.name'
export interface IDCViewerOpts {
	holder?: Selection<HTMLDivElement, unknown, any, any>
	filter0?: any
	searchFilter?: string
	sortBy: SortByField
	sortDirection: 'asc' | 'desc'
	action?: 'search'
	pageSize: number
	pageSizeOptions: number[]
	currentPage: number
}
