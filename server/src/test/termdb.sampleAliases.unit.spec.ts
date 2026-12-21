import tape from 'tape'
import Database from 'better-sqlite3'
import fs from 'fs'
import path from 'path'
import os from 'os'
import { server_init_db_queries } from '../termdb.server.init.ts'
import { setSampleName } from '../mds3.variant2samples.js'

/*
Tests:
	server_init_db_queries() - gives the aliases of a sample, by its id and in its refs
	server_init_db_queries() - a db without the aliases column
	server_init_db_queries() - a wrong value of a sample stops the load
	setSampleName() - names the sample and gives its aliases
*/

tape('\n', t => {
	t.comment('-***- termdb.server.init sample aliases -***-')
	t.end()
})

const tmpdir = fs.mkdtempSync(path.join(os.tmpdir(), 'sampleAliases-'))
let dbCount = 0

// the schema of the TermdbTest fixture, so a temp db has every table server_init_db_queries() touches
const schemaSql: string = new Database(path.join(import.meta.dirname, '../../test/tp/files/hg38/TermdbTest/db'), {
	readonly: true,
	fileMustExist: true
})
	.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%'`)
	.all()
	.map((r: any) => r.sql)
	.join(';\n')

type SampleRow = { id: number; name: string; aliases?: string | null }

/* a ds on an empty copy of the termdb schema that has only the given samples, so that the real queries of
server_init_db_queries() are tested. connect_db() only accepts a relative path under tpmasterdir or an
absolute one, hence the tmp dir
withAliasesColumn: false for a db that was made before the column */
function mkDs(samples: SampleRow[], withAliasesColumn = true) {
	const dbfile = path.join(tmpdir, `db${dbCount++}`)
	const cn = new Database(dbfile)
	cn.pragma('foreign_keys = OFF') // only the sampleidmap rows below are seeded
	cn.exec(schemaSql)
	if (withAliasesColumn) {
		const ins = cn.prepare('INSERT INTO sampleidmap (id, name, sample_type, aliases) VALUES (?,?,2,?)')
		for (const s of samples) ins.run(s.id, s.name, s.aliases ?? null)
	} else {
		cn.exec('ALTER TABLE sampleidmap DROP COLUMN aliases')
		const ins = cn.prepare('INSERT INTO sampleidmap (id, name, sample_type) VALUES (?,?,2)')
		for (const s of samples) ins.run(s.id, s.name)
	}
	cn.close()

	// sampleTypes{} is set by mds3.init.js before server_init_db_queries() runs
	const ds: any = { label: 'sampleAliasesTest', cohort: { db: { file_fullpath: dbfile }, termdb: { sampleTypes: {} } } }
	server_init_db_queries(ds)
	return ds
}

tape('server_init_db_queries(): gives the aliases of a sample, by its id and in its refs', t => {
	const ds = mkDs([
		{ id: 1, name: 'S1', aliases: '["A1","B1"]' },
		{ id: 2, name: 'S2' },
		{ id: 3, name: 'S3', aliases: '' }
	])
	const q = ds.cohort.termdb.q
	t.deepEqual(q.id2sampleAliases(1), ['A1', 'B1'], 'should give the aliases of a sample')
	t.deepEqual(q.id2sampleAliases('1'), ['A1', 'B1'], 'should give them for an id that is a string')
	t.equal(q.id2sampleAliases(2), undefined, 'should give none for a sample without a value')
	t.equal(q.id2sampleAliases(3), undefined, 'should give none for a sample with an empty value')
	t.equal(q.id2sampleAliases(9), undefined, 'should give none for an id that is not of a sample')

	const refs = q.id2sampleRefs(1)
	t.deepEqual(refs.aliases, ['A1', 'B1'], 'should have the aliases in the refs of the sample')
	t.equal(refs.label, 'S1', 'should keep the name as the label of the refs')
	refs.aliases.push('changed')
	t.deepEqual(q.id2sampleAliases(1), ['A1', 'B1'], 'should not share the list of the refs, which a caller may change')
	t.notOk('aliases' in q.id2sampleRefs(2), 'should not have aliases in the refs of a sample without one')
	t.end()
})

tape('server_init_db_queries(): a db without the aliases column', t => {
	const ds = mkDs([{ id: 1, name: 'S1' }], false)
	const q = ds.cohort.termdb.q
	t.equal(q.id2sampleName(1), 'S1', 'should load the samples')
	t.equal(q.id2sampleAliases(1), undefined, 'should give no alias')
	t.notOk('aliases' in q.id2sampleRefs(1), 'should not have aliases in the refs')
	t.end()
})

tape('server_init_db_queries(): a wrong value of a sample stops the load', t => {
	t.throws(
		() => mkDs([{ id: 1, name: 'S1', aliases: 'A1' }]),
		/aliases of sample S1/,
		'should throw an error that names the sample'
	)
	t.end()
})

tape('setSampleName(): names the sample and gives its aliases', t => {
	const ds = mkDs([
		{ id: 1, name: 'S1', aliases: '["A1"]' },
		{ id: 2, name: 'S2' }
	])
	const s1: any = { sample_id: 1 }
	setSampleName(s1, ds)
	t.deepEqual(s1, { sample_id: 'S1', sample_aliases: ['A1'] }, 'should set the name and the aliases')

	const s2: any = { sample_id: 2 }
	setSampleName(s2, ds)
	t.deepEqual(s2, { sample_id: 'S2' }, 'should only set the name of a sample without an alias')

	const s9: any = { sample_id: 9 }
	setSampleName(s9, ds)
	t.deepEqual(s9, { sample_id: 9 }, 'should keep the id when the dataset has no name for it')

	const other: any = { sample_id: 'TCGA-1' }
	setSampleName(other, { cohort: { termdb: { q: {} } } })
	t.deepEqual(other, { sample_id: 'TCGA-1' }, 'should not change a sample of a dataset that does not name samples')
	t.end()
})

tape('teardown', t => {
	fs.rmSync(tmpdir, { recursive: true, force: true })
	t.end()
})
