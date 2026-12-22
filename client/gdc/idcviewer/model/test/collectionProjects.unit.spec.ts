import tape from 'tape'
import { buildCaseFilter, mapCollectionsToProjects, mapProjectsToCollections } from '../collectionProjects'

/* Tests
    mapCollectionsToProjects()
    mapProjectsToCollections()
    buildCaseFilter()
*/

const projectIds = ['TCGA-BRCA', 'CDDP_EAGLE-1', 'CGCI-HTMCP-CC', 'CPTAC-2', 'CPTAC-3', 'CPTAC-X', 'FM-AD']

tape('\n', function (test) {
	test.comment('-***- gdc/idcviewer/model/collectionProjects -***-')
	test.end()
})

tape('mapCollectionsToProjects()', function (test) {
	const collectionProjects = mapCollectionsToProjects(
		['tcga_brca', 'cddp_eagle_1', 'cgci_htmcp_cc', 'cptac_luad', 'cptac_sar', 'nlst', 'tcga_xyz', 'fm-ad'],
		projectIds
	)
	test.deepEqual(
		[...collectionProjects],
		[
			['tcga_brca', ['TCGA-BRCA']],
			['cddp_eagle_1', ['CDDP_EAGLE-1']],
			['cgci_htmcp_cc', ['CGCI-HTMCP-CC']],
			['cptac_luad', ['CPTAC-2', 'CPTAC-3']],
			['cptac_sar', ['CPTAC-2', 'CPTAC-3']]
		],
		'should map a collection to the project of the same id, a cptac collection to the numbered CPTAC projects, and leave out a collection without a project'
	)
	test.deepEqual(
		[...mapCollectionsToProjects(['cptac_luad', 'tcga_brca'], ['TCGA-BRCA'])],
		[['tcga_brca', ['TCGA-BRCA']]],
		'should leave out a cptac collection when GDC has no CPTAC project'
	)
	test.end()
})

tape('mapProjectsToCollections()', function (test) {
	const collectionProjects = mapCollectionsToProjects(['tcga_brca', 'cptac_luad', 'cptac_sar'], projectIds)
	test.deepEqual(
		[...mapProjectsToCollections(collectionProjects)],
		[
			['TCGA-BRCA', ['tcga_brca']],
			['CPTAC-2', ['cptac_luad', 'cptac_sar']],
			['CPTAC-3', ['cptac_luad', 'cptac_sar']]
		],
		'should list the collections of each project'
	)
	test.end()
})

tape('buildCaseFilter()', function (test) {
	const collectionProjects = mapCollectionsToProjects(['tcga_brca', 'cptac_luad', 'cptac_sar'], projectIds)
	const filter = buildCaseFilter(
		[
			{ collection_id: 'tcga_brca', PatientID: 'TCGA-A1' },
			{ collection_id: 'cptac_luad', PatientID: 'C3L-1' },
			{ collection_id: 'tcga_brca', PatientID: 'TCGA-A2' },
			{ collection_id: 'cptac_sar', PatientID: 'C3L-2' },
			{ collection_id: 'cptac_sar', PatientID: 'C3L-1' },
			{ collection_id: 'nlst', PatientID: '100' }
		],
		collectionProjects
	)
	test.deepEqual(
		filter,
		{
			op: 'or',
			content: [
				{
					op: 'and',
					content: [
						{ op: 'in', content: { field: 'project.project_id', value: ['TCGA-BRCA'] } },
						{ op: 'in', content: { field: 'submitter_id', value: ['TCGA-A1', 'TCGA-A2'] } }
					]
				},
				{
					op: 'and',
					content: [
						{ op: 'in', content: { field: 'project.project_id', value: ['CPTAC-2', 'CPTAC-3'] } },
						{ op: 'in', content: { field: 'submitter_id', value: ['C3L-1', 'C3L-2'] } }
					]
				}
			]
		},
		'should make one clause per set of projects, with each patient once, and without the patient of a collection that has no project'
	)
	test.equal(
		buildCaseFilter([{ collection_id: 'nlst', PatientID: '100' }], collectionProjects),
		undefined,
		'should return undefined when no patient is in a collection with a project'
	)
	test.end()
})
