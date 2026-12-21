import type { IDCStudy, IDCStudyRow, IDCViewerRow, ResponseHit } from '../IDCTypes'

/** Transforms IDC studies + GDC case hits into display-ready IDCViewerRow[].
 *  All conditional shaping lives here so the View stays a thin renderer. */
export class IDCViewModel {
	/** The studies of a case are those of the patient with the submitter_id of the case, in the IDC collections of
	 *  the project of the case. A patient with the same id in a collection of another project is not the case. */
	buildTableData(
		studyRows: ReadonlyArray<IDCStudyRow>,
		caseHits: ResponseHit[],
		projectCollections: Map<string, string[]>
	): IDCViewerRow[] {
		const rowsByPatient = groupByPatient(studyRows)
		return caseHits.map(hit => {
			const collectionIds = projectCollections.get(hit.project.project_id) || []
			const rows = collectionIds.flatMap(collectionId => rowsByPatient.get(collectionId)?.get(hit.submitter_id) || [])
			const studiesList = getStudies(rows)
			return {
				caseId: hit.submitter_id || 'N/A',
				programName: hit.project.program.name || 'N/A',
				project: hit.project.project_id || 'N/A',
				studiesList,
				studiesCount: studiesList.length,
				wsiCount: studiesList.filter(s => s.studyType == 'slide').length,
				radiologyCount: studiesList.filter(s => s.studyType == 'radiology').length
			}
		})
	}
}

/** Study rows by collection id, then by patient id */
function groupByPatient(studyRows: ReadonlyArray<IDCStudyRow>): Map<string, Map<string, IDCStudyRow[]>> {
	const rowsByPatient = new Map<string, Map<string, IDCStudyRow[]>>()
	for (const row of studyRows) {
		let ofCollection = rowsByPatient.get(row.collection_id)
		if (!ofCollection) rowsByPatient.set(row.collection_id, (ofCollection = new Map()))
		const ofPatient = ofCollection.get(row.PatientID)
		if (ofPatient) ofPatient.push(row)
		else ofCollection.set(row.PatientID, [row])
	}
	return rowsByPatient
}

/** One study per StudyInstanceUID, in the order of the rows */
function getStudies(rows: IDCStudyRow[]): IDCStudy[] {
	const studies = new Map<string, IDCStudy>()
	for (const row of rows) {
		if (studies.has(row.StudyInstanceUID)) continue
		studies.set(row.StudyInstanceUID, {
			StudyInstanceUID: row.StudyInstanceUID,
			collectionId: row.collection_id,
			studyType: row.hasSlide ? 'slide' : 'radiology',
			StudyDate: row.StudyDate ?? 'n/a',
			StudyDescription: row.StudyDescription ?? 'n/a'
		})
	}
	return [...studies.values()]
}
