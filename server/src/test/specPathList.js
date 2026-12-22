import tape from 'tape'
import serverconfig from '../serverconfig.js'

/*
For a spec that requests a file under serverconfig.tpmasterdir from a route or a path check, without loading
the genome or dataset that declares the file: a request path is only allowed when it is in the path list, see
isListedPath() in tpFiles/listedPath.js, and the list is filled when the genomes and datasets are loaded.

listSpecPaths() puts the paths that the spec requests in serverconfig.whiteListPaths[], as entries that are
written by hand, and unlistSpecPaths() removes them: a path of such an entry is a path of the list without a
dataset, also for a request of a track route that names no dataset, see tpFiles/unclaimedPath.ts. Each registers
a test, so that the entries are set when the tests of the spec run, and not when the spec file is imported. Call
listSpecPaths() before the first test of the spec file, and unlistSpecPaths() after the last.

name: of the spec, to keep its entries apart from those of other specs
entries[]: paths relative to tpmasterdir; a file as the whole path, a folder with a trailing slash
*/
export function listSpecPaths(name, entries) {
	tape(`path list entries of ${name}`, test => {
		listed.set(name, { entries, whiteListPaths: serverconfig.whiteListPaths })
		serverconfig.whiteListPaths = [...entries, ...(serverconfig.whiteListPaths || [])]
		test.end()
	})
}

export function unlistSpecPaths(name) {
	tape(`path list entries of ${name}, removed`, test => {
		const saved = listed.get(name)
		if (saved) serverconfig.whiteListPaths = saved.whiteListPaths
		listed.delete(name)
		test.end()
	})
}

// name of a spec => its entries, and the list as it was before them
const listed = new Map()
