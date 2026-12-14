import tape from 'tape'
import { setGeneratedPaths, removeGeneratedPaths } from '../tpFiles/pathList.ts'

/*
For a spec that requests a file under serverconfig.tpmasterdir from a route or a path check, without loading
the genome or dataset that declares the file: a request path is only allowed when it is in the path list, see
isListedPath() in tpFiles/listedPath.js, and the list is filled when the genomes and datasets are loaded.

listSpecPaths() puts the paths that the spec requests in the generated path list, and unlistSpecPaths() removes
them. Each registers a test, so that the entries are set when the tests of the spec run, and not when the spec
file is imported. Call listSpecPaths() before the first test of the spec file, and unlistSpecPaths() after the last.

name: of the spec, to keep its entries apart from those of other specs
entries[]: paths relative to tpmasterdir; a file as the whole path, a folder with a trailing slash
*/
export function listSpecPaths(name, entries) {
	tape(`path list entries of ${name}`, test => {
		setGeneratedPaths('spec:' + name, entries)
		test.end()
	})
}

export function unlistSpecPaths(name) {
	tape(`path list entries of ${name}, removed`, test => {
		removeGeneratedPaths('spec:' + name)
		test.end()
	})
}
