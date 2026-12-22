import type { GdcFilter, IDCPatient } from '../IDCTypes'

/*
IDC does not have the GDC case of a patient. A patient is matched to a case by the PatientID, which is the
submitter_id of the case. Since a submitter_id is only unique within a GDC project, the match is limited to the
project(s) of the IDC collection of the patient.

This is the logic that IDC used for its gdc_idc_mapping.parquet file, see scripts/gdc in
https://github.com/ImagingDataCommons/idc-index-data. There, the projects of each collection are listed by hand.
Here they are derived from the ids, so that a collection that IDC adds for a GDC project is used without a code change.
*/

/** GDC project ids by IDC collection id, for the collections that have a GDC project */
export type CollectionProjects = Map<string, string[]>

/** A GDC program for which IDC has one collection per cancer type, while GDC has a few projects for all of them */
type UmbrellaProgram = {
	collectionPrefix: string
	isProject: (projectId: string) => boolean
}

const umbrellaPrograms: UmbrellaProgram[] = [
	// collections cptac_brca, cptac_luad, ... are in projects CPTAC-2 and CPTAC-3
	{ collectionPrefix: 'cptac_', isProject: projectId => /^CPTAC-\d+$/.test(projectId) }
]

/** Find the GDC project(s) of each IDC collection. A collection without a GDC project is left out. */
export function mapCollectionsToProjects(collectionIds: string[], projectIds: string[]): CollectionProjects {
	const projectByCollectionId = new Map(projectIds.map(projectId => [toCollectionId(projectId), projectId]))
	const collectionProjects: CollectionProjects = new Map()
	for (const collectionId of collectionIds) {
		const projects = getProjects(collectionId, projectByCollectionId, projectIds)
		if (projects.length) collectionProjects.set(collectionId, projects)
	}
	return collectionProjects
}

/** IDC collection ids by GDC project id */
export function mapProjectsToCollections(collectionProjects: CollectionProjects): Map<string, string[]> {
	const projectCollections = new Map<string, string[]>()
	for (const [collectionId, projectIds] of collectionProjects) {
		for (const projectId of projectIds) {
			const collectionIds = projectCollections.get(projectId)
			if (collectionIds) collectionIds.push(collectionId)
			else projectCollections.set(projectId, [collectionId])
		}
	}
	return projectCollections
}

/** Make the filter of the GDC /cases API for the cases of the patients, each within the project(s) of its collection.
 *  Returns undefined when no patient is in a collection with a GDC project. */
export function buildCaseFilter(patients: IDCPatient[], collectionProjects: CollectionProjects): GdcFilter | undefined {
	// collections with the same projects share a clause
	const patientIdsByProjects = new Map<string, { projectIds: string[]; patientIds: Set<string> }>()
	for (const patient of patients) {
		const projectIds = collectionProjects.get(patient.collection_id)
		if (!projectIds) continue
		const key = projectIds.join(',')
		const group = patientIdsByProjects.get(key)
		if (group) group.patientIds.add(patient.PatientID)
		else patientIdsByProjects.set(key, { projectIds, patientIds: new Set([patient.PatientID]) })
	}
	if (!patientIdsByProjects.size) return undefined
	return {
		op: 'or',
		content: [...patientIdsByProjects.values()].map(({ projectIds, patientIds }) => ({
			op: 'and',
			content: [
				{ op: 'in', content: { field: 'project.project_id', value: projectIds } },
				{ op: 'in', content: { field: 'submitter_id', value: [...patientIds] } }
			]
		}))
	}
}

/** The id of the IDC collection of a GDC project, when the project has its own collection:
 *  TCGA-BRCA is tcga_brca, CDDP_EAGLE-1 is cddp_eagle_1 */
function toCollectionId(projectId: string): string {
	return projectId.toLowerCase().replace(/-/g, '_')
}

function getProjects(collectionId: string, projectByCollectionId: Map<string, string>, projectIds: string[]): string[] {
	const projectId = projectByCollectionId.get(collectionId)
	if (projectId) return [projectId]
	const program = umbrellaPrograms.find(p => collectionId.startsWith(p.collectionPrefix))
	return program ? projectIds.filter(program.isProject) : []
}
