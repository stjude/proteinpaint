import tape from 'tape'
import type { IDCStudyRow, ResponseHit } from '../../IDCTypes'
import { IDCViewModel } from '../IDCViewModel'

/* Tests
    buildTableData()
*/

tape('\n', function (test) {
	test.comment('-***- gdc/idcviewer/viewModel/IDCViewModel -***-')
	test.end()
})

tape('buildTableData()', function (test) {
	const projectCollections = new Map([
		['TCGA-BRCA', ['tcga_brca']],
		['CPTAC-3', ['cptac_luad', 'cptac_sar']],
		['TCGA-OV', ['tcga_ov']]
	])
	const studyRows: IDCStudyRow[] = [
		getStudyRow('tcga_brca', 'P1', '1.1', 1),
		getStudyRow('tcga_brca', 'P1', '1.2', 0),
		getStudyRow('cptac_luad', 'P2', '2.1', 0),
		getStudyRow('cptac_sar', 'P2', '2.2', 1),
		// the same study in two collections of the project
		getStudyRow('cptac_sar', 'P2', '2.1', 0),
		// a patient with the id of the BRCA case, in a collection of another project
		getStudyRow('cptac_luad', 'P1', '3.1', 1),
		{ ...getStudyRow('tcga_ov', 'P4', '4.1', 0), StudyDate: null, StudyDescription: null }
	]
	const rows = new IDCViewModel().buildTableData(
		studyRows,
		[getHit('P1', 'TCGA-BRCA'), getHit('P2', 'CPTAC-3'), getHit('P4', 'TCGA-OV'), getHit('P5', 'FM-AD')],
		projectCollections
	)

	test.deepEqual(
		rows.map(row => [row.caseId, row.project, row.programName]),
		[
			['P1', 'TCGA-BRCA', 'TCGA'],
			['P2', 'CPTAC-3', 'CPTAC'],
			['P4', 'TCGA-OV', 'TCGA'],
			['P5', 'FM-AD', 'FM']
		],
		'should make a row per case, in the order of the cases'
	)
	test.deepEqual(
		rows[0].studiesList.map(s => [s.StudyInstanceUID, s.collectionId, s.studyType]),
		[
			['1.1', 'tcga_brca', 'slide'],
			['1.2', 'tcga_brca', 'radiology']
		],
		'should give a case the studies of its patient in the collection of its project only'
	)
	test.deepEqual(
		rows[1].studiesList.map(s => [s.StudyInstanceUID, s.collectionId, s.studyType]),
		[
			['2.1', 'cptac_luad', 'radiology'],
			['2.2', 'cptac_sar', 'slide']
		],
		'should give a case the studies of its patient in all collections of its project, each study once'
	)
	test.deepEqual(
		rows.map(row => [row.studiesCount, row.wsiCount, row.radiologyCount]),
		[
			[2, 1, 1],
			[2, 1, 1],
			[1, 0, 1],
			[0, 0, 0]
		],
		'should count the studies of each case by type'
	)
	test.deepEqual(
		[rows[0].studiesList[0].StudyDate, rows[0].studiesList[0].StudyDescription],
		['2020-01-01', 'Study 1.1'],
		'should show the date and description of a study'
	)
	test.deepEqual(
		[rows[2].studiesList[0].StudyDate, rows[2].studiesList[0].StudyDescription],
		['n/a', 'n/a'],
		'should show n/a for a missing date and description'
	)
	test.end()
})

function getStudyRow(
	collection_id: string,
	PatientID: string,
	StudyInstanceUID: string,
	hasSlide: number
): IDCStudyRow {
	return {
		collection_id,
		PatientID,
		StudyInstanceUID,
		StudyDate: '2020-01-01',
		StudyDescription: `Study ${StudyInstanceUID}`,
		hasSlide
	}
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
