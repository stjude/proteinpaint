import serverconfig from '@sjcrh/proteinpaint-server/src/serverconfig.js'
import * as path from 'path'
import fs from 'fs'
import { spawnSync } from 'child_process'

/*
	copyDataFilesFromRepo2Tp()
	- does not work when tp is not writable, such as when the tp dir is mounted as read-only onto a container
	- must be called before genome and dataset init steps in initGenomeDs(), 
	  such as by calling in the genome js file like in genome/hg38.test.ts
*/
export async function copyDataFilesFromRepo2Tp(testPath) {
	// when running tests where the tp directory is not writable (such as from inside a container),
	// the workflow script should copy the server/test/tp dir as serverconfig.tpmasterdir
	// and not trigger the copy below
	if (fs.existsSync('/home/root/pp')) {
		console.warn('skipped TermdbTest copying, assumed the mounted host tp dir is not writable from within a container')
		return
	}

	const targetDir = path.join(serverconfig.binpath, 'test/tp', testPath)
	const datadir = path.join(serverconfig.tpmasterdir, testPath)

	// no need to copy files when the target TermdbTest dir
	// already equals the datadir under serverconfig.tpmasterdir
	if (targetDir === datadir) return

	try {
		await fs.promises.access(serverconfig.tpmasterdir)
	} catch {
		// the tp dir is not readable and/or writable,
		// may still be okay if the tp/files/hg38/TermdbTest already exists and is up-to-date
		console.log(`!!! insufficient permissions to create or update TermdbTest directory !!!`)
		return
	}

	try {
		// the files are copies, as for the other test folders, see copyTestDatasetFiles.js: a file is not read
		// through a link that leads out of the data directory, and a local link does not work as a container
		// mount. A link or a file from an earlier setup is replaced by a folder.
		const stat = fs.lstatSync(datadir, { throwIfNoEntry: false })
		if (stat && !stat.isDirectory()) {
			console.log('replacing the TermdbTest symlink with a folder ...')
			fs.unlinkSync(datadir)
		}
		fs.mkdirSync(datadir, { recursive: true })
		console.log(`copying TermdbTest files to tp dir ...`)
		// do not delete, copy files from repo to tp
		const ps = spawnSync(`rsync`, ['-av', `${targetDir}/`, datadir], { encoding: 'utf-8' })
		if (ps.error) throw ps.error
		if (ps.stderr) throw ps.stderr
	} catch (error) {
		console.warn('Error while copying data files from Repo to Tp: ', error)
	}
}
