import type { Mds3, DsClaims } from '#types'
// on using .js instead of .ts extension when importing termdb.test:
// - in local dev, `tsx` will automatically find and use the correct file
// - in container-based CI, the installed @sjrch/proteinpaint-server/dataset has js files only
import termdbTestInit from './termdb.test.js'

const minSize = 10
// must match the dsnames[].id in the ProtectedTest dsCredentials, see serverconfig.js
const allowedDatasets = ['ABC', 'XYZ']

// what this file states for the dataset entry that uses it: its own data folder, see the function below
export const claims: DsClaims = {
	'hg38-test/ProtectedTest': { dataDirs: ['files/hg38/ProtectedTest'], shares: [], requiresAuthCred: false }
}

// export a function to allow reuse of this dataset without causing conflicts
// for the different use cases in runtime/tests
export default function (): Mds3 {
	// This dataset has its own data folder, server/test/tp/files/hg38/ProtectedTest, so that no path is
	// declared by both datasets. The folder has a copy of each file and folder of TermdbTest, to read the
	// same data, see genome/copyTestDatasetFiles.js, except for the folders of files that are requested by
	// path, which are its own files.
	const ds = termdbTestInit('ProtectedTest')
	if (!ds.cohort) ds.cohort = { termdb: {} }
	ds.cohort.termdb.checkAccessToSampleData = {
		need: 'count',
		assess: (q, data) => {
			const userDatasets = q.__protected__?.datasets
			return {
				minSize,
				canAccess:
					data.count >= minSize || (Array.isArray(userDatasets) && allowedDatasets.every(d => userDatasets.includes(d)))
			}
		}
	}

	ds.demoJwtInput = {
		user: {
			datasets: ['ABC', 'XYZ']
		}
	}
	return ds
}
