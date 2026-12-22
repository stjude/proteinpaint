import type { IDCViewerOpts } from '../IDCTypes'

/** The REST API of IDC, see https://learn.canceridc.dev/rest-api/api */
export const IDC_API = 'https://api.imaging.datacommons.cancer.gov/v3'

/** The number of rows to request in one query of the IDC API, which returns at most 10000 rows per query */
export const IDC_SQL_PAGE_SIZE = 10000

const pageSizeOptions = [10, 20, 50, 100]
export const IDCViewerDefaults: IDCViewerOpts = {
	pageSizeOptions,
	sortBy: 'submitter_id',
	sortDirection: 'asc',
	pageSize: pageSizeOptions[1],
	currentPage: 1
}
