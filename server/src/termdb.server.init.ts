import { connect_db } from './utils.js'
import { sql } from './sql.ts'
import { mayCheckSampleAccess } from './termdb.sampleAccess.ts'
import { authApi } from './auth.js'
import { isUsableTerm } from '#shared/termdb.usecase.js'
import { DEFAULT_SAMPLE_TYPE, numericTypes } from '#shared/terms.js'
import { parseSampleAliases } from '#shared/sampleAliases.js'
import type { isSupportedChartCallbacks, GeomapSite } from '#types'
//import { interpolateSqlValues } from './termdb.sql.js'

/*
server_init_db_queries()
listDbTables()
mayComputeTermtypeByCohort()
*/

/*
initiate db queries and produce function wrappers
run only once

as long as the termdb table and logic is universal
probably fine to hardcode such query strings here
and no need to define them in each dataset
thus less things to worry about...
*/
export function server_init_db_queries(ds) {
	if (!ds.cohort) throw 'ds.cohort missing'
	if (!ds.cohort.db) throw 'ds.cohort.db missing'
	if (!ds.cohort.termdb) throw 'ds.cohort.termdb missing'

	const dbfile = ds.cohort.db.file_fullpath || ds.cohort.db.file
	if (!dbfile) throw 'both file and file_fullpath missing'

	let cn
	try {
		console.log('Connecting', dbfile)
		cn = connect_db(dbfile)
		console.log(`DB connected for ${ds.label}: ${dbfile}`)
	} catch (e: any) {
		throw `Cannot connect db ${dbfile}: ${e.message || e}`
	}

	ds.cohort.db.connection = cn

	const tables = listDbTables(cn)
	ds.cohort.db.tables = tables
	ds.cohort.db.tableColumns = {}
	for (const table of tables) {
		const columns = listTableColumns(cn, table)
		ds.cohort.db.tableColumns[table as string] = columns
	}
	const hasChildSampleTypes = ds.cohort.db.tableColumns.subcohort_terms?.includes('child_sample_types')
	const childSampleTypesField = hasChildSampleTypes ? sql`s.child_sample_types` : sql`NULL AS child_sample_types`
	const schema_tables = [
		'cohorts',
		'sampleidmap',
		'terms',
		'ancestry',
		'alltermsbyorder',
		'termhtmldef',
		'chronicevents',
		'precomputed_chc_grade',
		'precomputed_chc_child',
		'precomputed_cuminc',
		'precomputed_cox',
		'subcohort_terms',
		'subcohort_samples',
		'survival',
		'features',
		'cohort_features',
		'anno_integer',
		'anno_float',
		'anno_categorical',
		'buildDate',
		'term2role'
	]

	// ds.cohort.termdb.sampleTypes has been added in mds3.init.js; a genome-level termdb such as msigdb
	// has no samples and no sampleTypes{}, though a db built by the current buildTermdb has the table
	if (tables.has('sample_types') && ds.cohort.termdb.sampleTypes) {
		const rows = cn.prepare('SELECT * FROM sample_types').all()

		for (const row of rows) {
			ds.cohort.termdb.sampleTypes[row.id] = {
				name: row.name,
				plural_name: row.plural_name,
				parent_id: row.parent_id
			}
		}
		ds.cohort.termdb.hasSampleAncestry = Object.keys(ds.cohort.termdb.sampleTypes).length > 1
	}

	for (const table of schema_tables) if (!tables.has(table)) console.log(`${table} table missing!!!!!!!!!!!!!!!!!!!!`)
	//throw `${table} table missing`
	if (!tables.has('terms')) throw 'terms table missing'
	if (!tables.has('ancestry')) throw 'ancestry table missing'
	if (ds.cohort.termdb.selectCohort && !tables.has('subcohort_terms'))
		throw 'subcohort_terms table is missing while termdb.selectCohort is enabled'

	ds.cohort.termdb.q = {}
	const q = ds.cohort.termdb.q

	if (tables.has('buildDate')) {
		q.get_buildDate = cn.prepare('select date from buildDate')
	}

	if (tables.has('term2genes')) {
		/*
		this db has optional table that maps term id to gene set, right now only used for msigdb
		add the getter function
		*/
		const s = cn.prepare('SELECT genes FROM term2genes WHERE id=?')
		const cache = new Map()
		q.getGenesetByTermId = id => {
			if (cache.has(id)) return cache.get(id)
			const t = s.get(id)
			if (t && t.genes) {
				const lst = JSON.parse(t.genes)
				cache.set(id, lst)
				return lst
			}
			return undefined
		}
	}
	ds.cohort.termdb.term2SampleType = new Map()
	if (ds.cohort.db.tableColumns['terms'].includes('sample_type')) {
		const rows = cn.prepare('SELECT id, sample_type FROM terms').all()
		for (const { id, sample_type } of rows) ds.cohort.termdb.term2SampleType.set(id, sample_type || DEFAULT_SAMPLE_TYPE)
	} else {
		const rows = cn.prepare('SELECT id FROM terms').all()
		for (const { id } of rows) ds.cohort.termdb.term2SampleType.set(id, DEFAULT_SAMPLE_TYPE)
	}
	if (tables.has('sampleidmap')) {
		const i2s = new Map(),
			s2i = new Map(),
			i2type = new Map(),
			// only the samples that have an alias; a db made before the aliases column has none
			i2aliases = new Map<number, string[]>()
		const rows = cn.prepare('SELECT * FROM sampleidmap').all()
		let totalCount = 0
		for (const { id, name, sample_type, aliases } of rows) {
			i2s.set(id, name)
			s2i.set(name, id)
			i2type.set(id, sample_type)
			const lst = parseSampleAliases(aliases, name)
			if (lst.length) i2aliases.set(id, lst)
			totalCount++ //for dbs without cohorts or types
		}
		q.id2sampleName = id => i2s.get(id)
		q.sampleName2id = s => s2i.get(s)
		q.id2sampleType = id => i2type.get(id)
		/** the aliases of a sample, undefined when it has none. the array is shared, do not modify */
		q.id2sampleAliases = (id: number | string): string[] | undefined => i2aliases.get(Number(id))

		// when the dataset has sample ancestry, store each sample's ancestors in its ref,
		// so downstream (e.g. matrix) can group/label samples by ancestry. Built once here.
		const i2ancestors = new Map()
		// the reverse, from the same rows: each sample's descendant ids (e.g. a patient's primary/PDX/CSF samples)
		const i2descendants = new Map<number, number[]>()
		if (ds.cohort.termdb.hasSampleAncestry && tables.has('sample_ancestry')) {
			const rows = cn.prepare('SELECT sample_id, ancestor_id, distance FROM sample_ancestry').all()
			// the rows as a dataset without a db gives them, for the code that reads the hierarchy of either
			ds.cohort.termdb.sampleAncestry = rows
			for (const { sample_id, ancestor_id, distance } of rows) {
				if (!i2ancestors.has(sample_id)) i2ancestors.set(sample_id, [])
				i2ancestors.get(sample_id).push({
					ancestor_id,
					ancestor_name: i2s.get(ancestor_id),
					sample_type: i2type.get(ancestor_id),
					distance
				})
				if (!i2descendants.has(ancestor_id)) i2descendants.set(ancestor_id, [])
				i2descendants.get(ancestor_id)!.push(sample_id)
			}
			// sort each sample's ancestors by lowest distance first, so samples can be
			// grouped/sorted by ancestry "tree" from the nearest ancestor outward
			for (const ancestors of i2ancestors.values()) ancestors.sort(sortByAncestorDistance)
		}
		/** descendant ids of a sample, [] when none or without sample ancestry. the array is shared, do not modify */
		const noDescendants: number[] = []
		q.id2descendantIds = (id: number): number[] => i2descendants.get(Number(id)) || noDescendants

		// centralized id->display resolution (see termdb.matrix.js id2sampleRef()), wrapping id2sampleName.
		// native sample ids are integer PKs (sampleidmap.id), so Number() only normalizes a stringified
		// map key and never NaNs a real id; non-integer id spaces (e.g. gdc case uuids) never reach here —
		// they use their own id2sampleRefs (gdc.buildDictionary.ts) with no coercion.
		// returns a fresh object per call as some callers (e.g. matrix) mutate the returned ref.
		q.id2sampleRefs = id => {
			const key = Number(id)
			const name = i2s.get(key)
			if (name === undefined) return undefined
			const refs: any = { label: name, sample: key, sampleType: i2type.get(key) }
			const aliases = i2aliases.get(key)
			if (aliases) refs.aliases = [...aliases]
			const ancestors = i2ancestors.get(key)
			if (ancestors) refs.ancestors = structuredClone(ancestors)
			return refs
		}
		if (tables.has('cohort_sample_types')) {
			const rows = cn.prepare('SELECT * from cohort_sample_types').all()
			q.getCohortSampleCount = cohortKey => {
				const counts = rows
					.filter(row => row.cohort == cohortKey || cohortKey == undefined) //one may have multiple types and a default cohort
					.map(row => {
						const sample_type = ds.cohort.termdb.sampleTypes[row.sample_type]
						return `${row.sample_count} ${row.sample_count > 1 ? sample_type.plural_name : sample_type.name}`
					})
				const total = counts.join(' and ')
				return total
			}
		} else if (tables.has('cohorts')) {
			const rows = cn.prepare('SELECT cohort, sample_count from cohorts').all()
			q.getCohortSampleCount = cohortKey => {
				const counts = rows
					.filter(row => row.cohort == cohortKey)
					.map(row => {
						return `${row.sample_count} ${row.sample_count > 1 ? 'samples' : 'sample'}`
					})
				const total = counts.join(' and ')
				if (total == '')
					//older db does not have types or sample_count
					return `${totalCount} samples`
				else return total
			}
		} else q.getCohortSampleCount = () => `${totalCount} samples`
	}

	/*
	term2role sidecar table maps (term_id, role) to declare which terms each role can see.
	The table is always created by create.sql but is empty unless a dataset's build supplied a tsv
	via buildTermdb's term2role= arg. When non-empty, load once into a Map<role, Set<termId>> and
	attach to ds.cohort.termdb._role2terms; the dataset's isTermVisible hook consults it,
	and routes route every term-id decision through that hook. When the table is empty the
	Map stays undefined and datasets are unaffected.
	*/
	if (tables.has('term2role')) {
		const rows = cn.prepare('SELECT term_id, role FROM term2role').all() as Array<{
			term_id: string
			role: string
		}>
		if (rows.length) {
			const map: Map<string, Set<string>> = new Map()
			for (const r of rows) {
				if (!map.has(r.role)) map.set(r.role, new Set())
				map.get(r.role)!.add(r.term_id)
			}
			ds.cohort.termdb._role2terms = map
		}
	}

	if (tables.has('alltermsbyorder')) {
		const s = cn.prepare('SELECT * FROM alltermsbyorder')
		let cache
		q.getAlltermsbyorder = () => {
			if (cache) return cache
			const tmp = s.all()
			cache = []
			for (const i of tmp) {
				const term = q.termjsonByOneid(i.id)
				if (term) {
					// alltermsbyorder maybe out of sync and some terms may be deleted
					cache.push({
						group_name: i.group_name,
						term
					})
				}
			}
			return cache
		}
	}
	{
		const s = cn.prepare('SELECT name, jsondata FROM terms WHERE id=?')
		const cache = new Map()
		/* should only cache result for valid term id, not for invalid ids
		as invalid id is arbitrary and indefinite
		an attack using random strings as termid can overwhelm the server memory
		*/
		q.termjsonByOneid = id => {
			if (cache.has(id)) return cache.get(id)
			const t = s.get(id)
			if (t) {
				const j = JSON.parse(t.jsondata)
				j.id = id
				j.name = t.name || j.name
				cache.set(id, j)
				return j
			}
			return undefined
		}
	}

	/*
	Build geomap pins from the geoLocation table when a dataset opts into the map (ds.cohort.termdb.geomap)
	and the table is present. Mirrors the _role2terms pattern above: table-gated and generic — the dataset
	populates geoLocation however it likes (careReg loads it from an xlsx in its build). Each row's site_code
	links a pin back to the dataset's site term for per-user highlighting.
	*/
	if (ds.cohort.termdb.geomap && tables.has('geoLocation')) {
		const rows = cn.prepare('SELECT id, name, latitude, longitude FROM geoLocation').all()
		ds.cohort.termdb.geomap.sites = buildGeomapSites(rows)
	}

	{
		const s = cn.prepare('select id from terms where parent_id=?')
		const cache = new Map()
		q.termIsLeaf = id => {
			if (cache.has(id)) return cache.get(id)
			let re = true
			const t = s.get(id)
			if (t && t.id) re = false
			cache.set(id, re)
			return re
		}
	}

	{
		const sqlQuery = cn.prepare(
			sql`SELECT id, name, jsondata, s.included_types, s.child_types, ${childSampleTypesField}
			FROM terms t
			JOIN subcohort_terms s ON s.term_id = t.id AND s.cohort=?
			WHERE parent_id is null
			GROUP BY id
			ORDER BY child_order ASC`
		)
		const cache = new Map()
		q.getRootTerms = (req, cohortStr = '') => {
			const cacheId = cohortStr
			let re
			if (cache.has(cacheId)) re = cache.get(cacheId)
			else {
				const tmp = sqlQuery.all(cohortStr)
				re = tmp.map(i => {
					const t = JSON.parse(i.jsondata)
					t.id = i.id
					t.name = i.name || t.name
					t.included_types = i.included_types ? i.included_types.split(',') : ['TO-DO-PLACEHOLDER']
					t.child_types = i.child_types ? i.child_types.split(',') : []
					if (hasChildSampleTypes)
						t.child_sample_types = i.child_sample_types ? i.child_sample_types.split(',').map(Number) : []
					return t
				})
				cache.set(cacheId, re)
			}
			// may filter out hidden terms from result, as needed
			re = filterTerms(req, ds, re)
			return re
		}
	}
	{
		/* return all terms of a given type in a cohort, as term objects
		a ds that builds its own dictionary (gdc/mmrf) supplies its own version of this method */
		const sql = cn.prepare(
			`SELECT id, name, jsondata
			FROM terms t
			JOIN subcohort_terms s ON s.term_id = t.id AND s.cohort=?
			WHERE t.type=?
			GROUP BY id
			ORDER BY child_order ASC`
		)
		const cache = new Map()
		q.getTermsByTermType = (termType, cohortStr = '') => {
			const cacheId = termType + ';;' + cohortStr
			if (cache.has(cacheId)) return cache.get(cacheId)
			const re = sql.all(cohortStr, termType).map(i => {
				const t = JSON.parse(i.jsondata)
				t.id = i.id
				t.name = i.name || t.name
				return t
			})
			cache.set(cacheId, re)
			return re
		}
	}

	{
		const s = cn.prepare('SELECT parent_id FROM terms WHERE id=?')
		{
			const cache = new Map()
			q.termHasParent = id => {
				if (cache.has(id)) return cache.get(id)
				let re = false
				const t = s.get(id)
				if (t && t.parent_id) re = true
				cache.set(id, re)
				return re
			}
		}
		{
			const cache = new Map()
			q.getTermParentId = id => {
				if (cache.has(id)) return cache.get(id)
				let re = undefined
				const t = s.get(id)
				if (t && t.parent_id) re = t.parent_id
				cache.set(id, re)
				return re
			}
		}
		{
			const cache = new Map()
			q.getTermParent = id => {
				if (cache.has(id)) return cache.get(id)
				const pid = q.getTermParentId(id)
				let re = undefined
				if (pid) {
					re = q.termjsonByOneid(pid)
				}
				cache.set(id, re)
				return re
			}
		}
	}

	/*
		template: STR
		- sql statement with a JOINCLAUSE substring to be replaced with cohort value, if applicable, or removed otherwise
	*/
	{
		const sqlQuery = cn.prepare(
			sql`SELECT id, name, type, jsondata, s.included_types, s.child_types, ${childSampleTypesField}
			FROM terms t
			JOIN subcohort_terms s ON s.term_id = t.id AND s.cohort=? 
			WHERE id IN (SELECT id FROM terms WHERE parent_id=?)
			GROUP BY id
			ORDER BY child_order ASC`
		)

		const cache = new Map()
		q.getTermChildren = (req, id, cohortStr = '') => {
			const cacheId = id + ';;' + cohortStr
			let re: any = undefined
			if (cache.has(cacheId)) re = cache.get(cacheId)
			else {
				const tmp = sqlQuery.all([cohortStr, id])
				if (tmp) {
					re = tmp.map(i => {
						const j = JSON.parse(i.jsondata)
						j.id = i.id
						j.name = i.name || j.name
						j.included_types = i.included_types ? i.included_types.split(',') : []
						j.child_types = i.child_types ? i.child_types.split(',') : []
						if (hasChildSampleTypes)
							j.child_sample_types = i.child_sample_types ? i.child_sample_types.split(',').map(Number) : []
						return j
					})
				}
				cache.set(cacheId, re)
			}
			// may filter out hidden terms from result, as needed
			re = filterTerms(req, ds, re)
			return re
		}
	}
	{
		// may not cache result of this one as query string may be indefinite
		// instead, will cache prepared statement by cohort
		const sql = cn.prepare(
			`SELECT id, name, parent_id, jsondata, s.included_types
			FROM terms t
			JOIN subcohort_terms s ON s.term_id = t.id AND s.cohort=?
			WHERE name LIKE ?`
		)
		// it can accept an optional treeFilter parameter which is not used here, but used in gdc
		q.findTermByName = (n, cohortStr = '', usecase = null) => {
			const tmp = sql.all([cohortStr, '%' + n + '%'])
			if (tmp) {
				const r: string[] = []
				for (const i of tmp) {
					if (i.parent_id == '*') continue
					if (!i.jsondata) continue
					const j = JSON.parse(i.jsondata)
					j.id = i.id
					j.name = i.name || j.name
					j.included_types = i.included_types ? i.included_types.split(',') : []
					if (!usecase || isUsableTerm(j, usecase).has('plot')) r.push(j)
				}
				return r
			}
			return undefined
		}
	}
	{
		const s1 = cn.prepare('SELECT MAX(value) AS v FROM anno_integer WHERE term_id=?')
		const s2 = cn.prepare('SELECT MAX(value) AS v FROM anno_float WHERE term_id=?')
		const cache = new Map()
		q.findTermMaxvalue = (id, isint) => {
			if (cache.has(id)) return cache.get(id)
			const tmp = (isint ? s1 : s2).get(id)
			if (tmp) {
				cache.set(id, tmp.v)
				return tmp.v
			}
			return undefined
		}
	}

	{
		/* get all sample-values for one term
		only works for atomic terms categorical/float/integer, not for condition
		uses:
		- get per-sample pc/admix values
		- singlecell cell annotations
		*/
		const t2s = {
			float: cn.prepare('SELECT sample,value FROM anno_float WHERE term_id=?'),
			integer: cn.prepare('SELECT sample,value FROM anno_integer WHERE term_id=?'),
			categorical: cn.prepare('SELECT sample,value FROM anno_categorical WHERE term_id=?')
		}
		q.getAllValues4term = id => {
			const t = q.termjsonByOneid(id)
			if (!t) return undefined
			const s = t2s[t.type]
			if (!s) return undefined
			const tmp = s.all(id)
			if (!tmp || tmp.length == 0) return undefined
			const s2v = new Map()
			for (const a of tmp) {
				s2v.set(a.sample, a.value)
			}
			return s2v
		}
	}

	{
		const s = cn.prepare('SELECT ancestor_id FROM ancestry WHERE term_id=?')
		const cache = new Map()
		q.getAncestorIDs = id => {
			if (cache.has(id)) return cache.get(id)
			const tmp = s.all(id).map(i => i.ancestor_id)
			cache.set(id, tmp)
			return tmp
		}
	}
	{
		const s = cn.prepare('SELECT t.name FROM ancestry as a, terms as t WHERE a.term_id=? AND t.id=a.ancestor_id')
		const cache = new Map()
		q.getAncestorNames = id => {
			if (cache.has(id)) return cache.get(id)
			const tmp = s.all(id).map(i => i.name)
			cache.set(id, tmp)
			return tmp
		}
	}
	{
		const s = cn.prepare(
			`select id, name, 
			jsondata
			from terms where type=? and parent_id=?`
		)
		const cache = new Map()
		q.get_multivalue_tws = parent_id => {
			if (cache.has(parent_id)) return cache.get(parent_id)
			const items = s.all('multivalue', parent_id)
			const terms = items.map(item => {
				const t = JSON.parse(item.jsondata)
				t.id = item.id
				t.name = item.name
				t.type = 'multivalue'
				return { $id: item.id, term: t }
			})
			cache.set(parent_id, terms)
			return terms
		}
	}
	if (tables.has('termhtmldef')) {
		//get term_info for a term
		//rightnow only few conditional terms have grade info
		const s = cn.prepare('SELECT jsonhtml FROM termhtmldef WHERE id=?')
		const cache = new Map()
		q.getTermInfo = id => {
			if (cache.has(id)) return cache.get(id)
			const t = s.get(id)
			if (t) {
				const j = JSON.parse(t.jsonhtml)
				j.id = id
				cache.set(id, j)
				return j
			}
			return undefined
		}
	}

	q.getSingleSampleData = async function (q, ds) {
		const { sampleId, term_ids } = q
		if (!sampleId) throw new Error('sampleId is missing for q.getSingleSampleData() request.')
		if (!term_ids) throw new Error('term_ids are missing for q.getSingleSampleData() request.')

		mayCheckSampleAccess(q, ds, [{ sampleIds: [sampleId] }])

		const termClause = !term_ids?.length ? sql`` : sql`and term_id in (${sql.list(term_ids)})`
		const query = sql`
		select term_id, value, jsondata from ( select term_id, value 
		from anno_categorical 
		where sample=${sampleId} ${termClause}
		union all 
		select term_id, 
		value from anno_float 
		where sample=${sampleId} ${termClause}
		union all  
		select term_id, value 
		from anno_integer 
		where sample=${sampleId} ${termClause}
		${
			tables.has('anno_date')
				? sql`union all select term_id, value from anno_date where sample=${sampleId} ${termClause}`
				: sql``
		}
		union all 
		select term_id, (min_years_to_event || ' ' || value) as value 
		from precomputed_chc_grade 
		where max_grade=1 and sample=${sampleId} ${termClause}
		union all 
		select term_id, (tte || ' ' || exit_code) as value 
		from survival 
		where sample=${sampleId} ${termClause}) join terms on terms.id = term_id`
		const rows = cn.prepare(query).all()
		return rows
	}

	q.getProfileFacilities = function () {
		const query = sql`select name from sampleidmap join
		anno_categorical on sampleidmap.id = anno_categorical.sample
		where term_id = ${'sampleType'} and value = ${'Facility'}`
		const rows = cn.prepare(query).all()
		return rows
	}
}

function sortByAncestorDistance(a, b) {
	return a.distance - b.distance
}

/*
	The init steps that derive from what a dictionary build sets, tdb.q{} and tdb.termtypeByCohort{}.
	Run for every dataset once its q{} is ready (mds3.init.js validate_termdb), regardless of how the
	dataset built it, and again after each later build, see rerunAfterDictionaryBuild().
*/
export function afterDictionaryBuild(ds) {
	setSupportedChartTypes(ds)
	findLoneTermByType(ds) // requires termtypeByCohort{}, computed by the call above
}

/*
	A ds may call its tdb.dictionary.build() again after launch to refresh its dictionary, e.g. gdc when
	its data release changes. A build can replace tdb.q{} and tdb.termtypeByCohort{} with new objects,
	which do not have what afterDictionaryBuild() added to the previous ones. Wrap the ds-supplied
	build(), so that each later call is followed by afterDictionaryBuild().

	Call this once, after the build at launch has succeeded.
*/
export function rerunAfterDictionaryBuild(ds) {
	const dictionary = ds.cohort.termdb.dictionary
	const build = dictionary.build
	dictionary.build = async (...args) => {
		const result = await build.apply(dictionary, args)
		afterDictionaryBuild(ds)
		return result
	}
}

/*
	Centralized (dataset-agnostic) setup of q.getSupportedChartTypes, run per dataset as a later
	init step (afterDictionaryBuild() above) regardless of how the dataset built its q{} — so every ds,
	including non-sqlite ones (gdc/mmrf), can customize chart support via ds.isSupportedChartOverride{}.

	Extracted out of server_init_db_queries() so it no longer depends on sqlite db setup.

	Guards keep this a no-op for datasets that don't need it:
	- a ds that supplies its own getSupportedChartTypes (gdc/mmrf/etc.) is left untouched
	- a ds with no way to compute term types (no preset termtypeByCohort{} and no db connection) is skipped,
	  same as before (only sqlite datasets got a getSupportedChartTypes previously)
*/
export function setSupportedChartTypes(ds) {
	const tdb = ds.cohort?.termdb
	if (!tdb?.q) return // no query object to attach to
	if (!tdb.termtypeByCohort && !ds.cohort.db?.connection) return // can't compute term types; leave unset
	// ds.cohort.termdb.termtypeByCohort{} is set. done before the check below, as it is also read by
	// getDsAllowedTermTypes(), findLoneTermByType() etc, not only by getSupportedChartTypes()
	mayComputeTermtypeByCohort(ds)
	if (tdb.q.getSupportedChartTypes) return // ds supplied its own; don't clobber

	/*
		generates commonCharts with optional overrides to ensure that ds-specific overrides are not shared across different datasets
		this is used by getSupportedChartTypes()
		scope commonCharts inside this function; also compute it once on server startup and no need to repeat it in getSupportedChartTypes()

		a curated dataset (e.g. gdc/mmrf) can set commonCharts={} to opt out of the
 		shared defaults entirely, so its isSupportedChartOverride{} becomes the complete allowlist of chart types
	*/
	const base = ds.commonCharts || defaultCommonCharts
	const commonCharts: isSupportedChartCallbacks = Object.assign(
		{},
		base,
		(ds.isSupportedChartOverride as isSupportedChartCallbacks) || {}
	)

	/*
	whether a chart type is supported for a cohort and the auth info of a request
	- cohort: a key of termtypeByCohort{}, '' for a ds without subcohorts
	- authInfo: {forbiddenRoutes, clientAuthResult}, as from authApi.getNonsensitiveInfo()
	used by getSupportedChartTypes() below, and by a data route of a chart, so that both resolve chart support the same way
	*/
	const isChartSupported = (chartType: string, cohort: string, authInfo: ChartAuthInfo): boolean => {
		const termtypeByCohort = ds.cohort.termdb.termtypeByCohort
		// the cohort and chart type may come from a request, so only own keys are used
		if (typeof cohort != 'string' || !Object.hasOwn(termtypeByCohort, cohort)) return false
		if (typeof chartType != 'string' || !Object.hasOwn(commonCharts, chartType)) return false
		const isSupported = commonCharts[chartType]
		// chart support is known in advance, does not require context info about data availability or auth
		if (typeof isSupported == 'boolean') return isSupported
		if (typeof isSupported != 'function') return false
		// this chart type is supported based on context
		return !!isSupported({ ds, cohortTermTypes: termtypeByCohort[cohort], cohort, ...authInfo })
	}
	tdb.q.isChartSupported = isChartSupported

	/*
	compute and return list of chart types based on term types from each subcohort, and non-dictionary query data
	for showing as chart buttons in mass ui
	*/
	tdb.q.getSupportedChartTypes = req => {
		// based on request, derive forbiddenRoutes and clientAuthResult that ds can use to tailor chart support
		const info = authApi.getNonsensitiveInfo(req)
		// must do the check so as not to fail tsc compiler check (auth.js is not ts)
		const authInfo = typeof info == 'object' ? info : { forbiddenRoutes: [] }
		const supportedChartTypes = {} // key: subcohort string, value: list of chart types allowed for this cohort
		for (const cohort of Object.keys(ds.cohort.termdb.termtypeByCohort)) {
			supportedChartTypes[cohort] = Object.keys(commonCharts).filter(chartType =>
				isChartSupported(chartType, cohort, authInfo)
			)
		}
		return supportedChartTypes
	}
}

/** the auth info of a request that a ds chart support callback may use, see authApi.getNonsensitiveInfo() */
type ChartAuthInfo = { forbiddenRoutes: string[]; clientAuthResult?: any }

/*
	term types for which a "lone term" is worth precomputing; a plot can prefill its term selector
	with the only possible choice instead of making the user open the tree to find it
	(e.g. cox regression outcome for gdc, which has a single hardcoded "Overall survival" term)
*/
const loneTermTypes = ['survival', 'condition']

// the loneTermByType{} objects that findLoneTermByType() computed, to tell one apart from a
// ds-supplied one when it runs again for the same ds
const computedLoneTermByType = new WeakSet()

/*
	When a cohort has exactly one term of a type listed in loneTermTypes[], record that term in
		ds.cohort.termdb.loneTermByType = { <cohort>: { survival: <term>, condition: <term> } }
	keyed by cohort string, same as termtypeByCohort and supportedChartTypes, since term
	counts differ between subcohorts of the same ds. The whole term object is stored (not just its
	id) so client code receiving it via termdbConfig can build a tw without a round trip.

	Must run after mayComputeTermtypeByCohort(): its per-cohort counts decide which (cohort, type)
	pairs to look up, so no lookup at all is done for a ds with no lone term.

	Works for any ds that supplies q.getTermsByTermType(), which is set here for db-backed datasets
	and by the ds itself for hook-based ones (gdc/mmrf).
*/
export function findLoneTermByType(ds) {
	const tdb = ds.cohort?.termdb
	if (!tdb) return
	if (tdb.loneTermByType) {
		if (!computedLoneTermByType.has(tdb.loneTermByType)) return // ds supplied its own; don't clobber
		delete tdb.loneTermByType // computed here from an earlier dictionary build, to be replaced below
	}
	const counts = tdb.termtypeByCohort
	if (!counts) return // term types unknown for this ds
	if (typeof tdb.q?.getTermsByTermType != 'function') return // no way to retrieve the term

	const loneTermByType = {}
	for (const [cohort, cohortTermTypes] of Object.entries(counts) as [string, any][]) {
		for (const termType of loneTermTypes) {
			if (cohortTermTypes[termType] !== 1) continue // not a lone term of this type
			const terms = tdb.q.getTermsByTermType(termType, cohort)
			// the count and the terms must agree, otherwise there is no single term to point at
			if (terms?.length !== 1) continue
			if (!loneTermByType[cohort]) loneTermByType[cohort] = {}
			// copy, as getTermsByTermType() may return a cached term that must not be shared
			loneTermByType[cohort][termType] = structuredClone(terms[0])
		}
	}
	if (!Object.keys(loneTermByType).length) return
	tdb.loneTermByType = loneTermByType
	computedLoneTermByType.add(loneTermByType)
}

// ds computes term visibility in dictionary based on client auth; returns list of visible terms
// function name is intentionally general but not specific to auth, later might add other term filtering context in here
export function filterTerms(req, ds, terms) {
	if (!ds.cohort.termdb.isTermVisible || !terms?.length) return terms
	return terms.filter(term => ds.cohort.termdb.isTermVisible(req.query.__protected__, term))
}

/*
	Turn geoLocation table rows into geomap pins. A row becomes a pin only when it carries numeric lat & lon.
	`id` is the marker's link/highlight key (a site code, country code, etc. per dataset), falling back to name.
	Kept generic and exported so it can be unit-tested without a DB.
*/
type GeoLocationRow = { id?: string; name?: string; latitude?: number; longitude?: number }
export function buildGeomapSites(rows?: GeoLocationRow[]): GeomapSite[] {
	const sites: GeomapSite[] = []
	for (const r of rows || []) {
		if (typeof r?.latitude != 'number' || !Number.isFinite(r.latitude)) continue
		if (typeof r?.longitude != 'number' || !Number.isFinite(r.longitude)) continue
		const id = r.id || r.name
		if (!id) continue
		sites.push({ id, name: r.name || r.id || id, lat: r.latitude, lon: r.longitude })
	}
	return sites
}

/*
	This section defines common chart types, such as 'summary charts', which are generally applicable to any dataset (ds).
	These chart types can be computed based on term types or the availability of ds.queries{}, for example, survival or sc.

	Each chart type has a callback function equivalent to isSupported() that executes on context parameters 
	to determine if the chart type should be displayed (returns true) or not (returns false).

	This is not an exhaustive list:
	- numericDictTermCluster is not defined here; it is defined in the specific dataset that requires it.
	- Special "uncommon" chart types are not included here.

	These chart types can be overridden by ds.isSupportedChartOverride{} within the init() function to:
	- Hide a common chart type by providing a callback that returns false 
	  (e.g., even if a dataset has a survival term, a collaborator may not want the KM plot to be shown).
	- Add a special "uncommon" chart type (e.g., profile).
	- Supply a new callback for an existing chart type to execute ad-hoc logic (e.g., considering the user's role).
*/

const defaultCommonCharts: isSupportedChartCallbacks = {
	dictionary: () => true,
	matrix: () => true,
	/*
	parent type: regression
	child types: linear/logistic/cox
	- if parent is disabled, all child types are not accessible
	- when parent is accessible, availability of each child type is individually calculated based on data types and allows for ds override for customization
	*/
	regression: () => true,
	linear: ({ cohortTermTypes }) => cohortTermTypes.numeric > 0, // numeric term present and could be used as linear outcome
	logistic: () => true, // always enabled by default because: numeric/categorical/condition terms could all be used as outcome. later we will support custom samplelst term of two groups as outcome. a ds can provide an override to hide it if needed
	cox: ({ cohortTermTypes }) => {
		// requires either survival or condition term as cox outcome
		return (cohortTermTypes.survival || 0) + (cohortTermTypes.condition || 0) > 0
	},

	facet: () => true,
	survival: ({ cohortTermTypes }) => cohortTermTypes.survival > 0,
	cuminc: ({ cohortTermTypes }) => cohortTermTypes.condition > 0,

	/*
	parent type: sampleScatter
	child type: dynamicScatter
	*/
	sampleScatter: ({ ds, cohortTermTypes }) => {
		// corresponds to the "Scatter Plot" chart button. it covers both premade scatter plots, as well as dynamic scatter input ui on clicking the "Scatter Plot" chart button
		if (ds.cohort.scatterplots) return true
		if (
			ds.queries?.geneExpression ||
			ds.queries?.isoformExpression ||
			ds.queries?.metaboliteIntensity ||
			ds.queries?.proteome ||
			ds.queries?.ssGSEA ||
			ds.queries?.dnaMethylation?.get
		)
			return true
		if (cohortTermTypes.numeric > 1) return true // numeric is always prefilled for convenience, does not have to check if property exists
		return false
	},
	dynamicScatter: ({ ds, cohortTermTypes }) => {
		// can be considered a "child type" of "sampleScatter".
		// corresponds to the two-term-selection-ui on clicking "Scatter Plot" chart button.
		if (
			ds.queries?.geneExpression ||
			ds.queries?.isoformExpression ||
			ds.queries?.metaboliteIntensity ||
			ds.queries?.proteome ||
			ds.queries?.ssGSEA ||
			ds.queries?.dnaMethylation?.get
		)
			return true
		if (cohortTermTypes.numeric > 1) return true // numeric is always prefilled for convenience, does not have to check if property exists
		return false
	},

	genomeBrowser: ({ ds }) => {
		// will need to add more logic
		if (ds.queries?.snvindel || ds.queries?.svfusion || ds.queries?.cnv || ds.queries?.trackLst) return true
		return false
	},
	sc: ({ ds }) => ds.queries?.singleCell,
	correlationVolcano: ({ ds }) => ds.cohort.correlationVolcano,
	chat: ({ ds }) => ds.queries?.chat,
	geneExpression: ({ ds }) => ds.queries?.geneExpression,
	GeneExpInput: ({ ds }) =>
		ds.queries?.geneExpression || ds.queries?.singleCell?.geneExpression || ds.queries?.singleCell?.pseudobulk,
	metaboliteIntensity: ({ ds }) => ds.queries?.metaboliteIntensity,
	proteomeAbundance: ({ ds }) => ds.queries?.proteome,
	ProteomeInput: ({ ds }) => ds.queries?.proteome,
	proteinView: ({ ds }) => ds.queries?.proteome,
	geneRanking: ({ ds }) => ds.queries?.geneRanking,
	animatedBubbleChart: ({ ds }) => ds.queries?.geneRanking,
	brainRegions: ({ ds }) => ds.queries?.proteome?.brainRegions,
	bubbleHeatmap: ({ ds }) => ds.queries?.proteome?.bubbleHeatmap,
	cellTypeBubbleHeatmap: ({ ds }) => ds.queries?.proteome?.cellTypeBubbleHeatmap,
	studyCatalog: ({ ds }) => ds.queries?.proteome?.studyCatalog,
	proteomeCohortCompare: ({ ds }) => ds.queries?.proteome?.studyCatalog,
	// differential analysis covers gene expression (needs raw counts for edgeR),
	// DNA methylation (needs the promoter matrix), cell-cell communication (needs a
	// ligand-receptor matrix) and the numeric dictionary terms of a term set (needs
	// termdb.numericDictTermDA); any one is enough to offer it
	// Any element matrix is enough, not just the legacy .promoter key -- an elements-only
	// dataset has differential methylation fully configured, and gating on .promoter would
	// leave it configured and unreachable. Mirrors the same allowance in termdb.config.ts.
	DA: ({ ds }) =>
		ds.queries?.rnaseqGeneCount ||
		ds.queries?.isoformExpressionCount ||
		ds.queries?.dnaMethylation?.promoter ||
		(ds.queries?.dnaMethylation?.elements && Object.keys(ds.queries.dnaMethylation.elements).length) ||
		Object.keys(ds.queries?.singleCell?.LR?.matrixInfo || {}).length ||
		ds.cohort?.termdb?.numericDictTermDA ||
		Object.values(ds.queries?.singleCell?.pseudobulk || {}).some((assay: any) =>
			Object.values(assay).some((member: any) => member.enabledMethods?.has('total'))
		),
	brainImaging: ({ ds }) => ds.queries?.NIdata,
	swimmer: ({ ds }) => ds.queries?.swimmer,
	chemicalSensitivity: ({ ds }) => ds.queries?.chemicalSensitivity,
	sunburst: ({ ds }) => ds.cohort?.termdb?.sunburst,
	wsi: ({ ds }) => ds.queries?.w2,
	imagePlot: ({ ds }) => ds.queries?.images,
	dataDownload: ({ forbiddenRoutes }) => {
		// ---  sample-level charts  ---
		// not shown if a portal/embedder (request origin) is forbidden to access certain server routes;
		// may need to be recomputed for every `/termdb/config` request because the embedder and login status may change
		return !forbiddenRoutes.includes('termdb') && !forbiddenRoutes.includes('*')
	},
	sampleView: ({ forbiddenRoutes }) => {
		return !forbiddenRoutes.includes('termdb') && !forbiddenRoutes.includes('*')
	},
	/* enable grin2 when this is available
	this solution:
	- loads alteration data from per-sample json files
	- this query already combines data from multiple query types, thus no need to assess availability of each of those
	alternative:
	- assess availability of snvindel/cnv/svfusion etc
	*/
	grin2: ({ ds }) => ds.queries?.singleSampleMutation,
	methylationLinks: ({ ds }) => ds.queries?.dnaMethylation?.expressionLinks,
	aggregateMatrix: ({ ds }) => ds.queries?.singleCell?.pseudobulk,
	aggMatrixInput: ({ ds }) => ds.queries?.singleCell?.pseudobulk
}

export function listDbTables(cn) {
	const rows = cn.prepare("SELECT name FROM sqlite_master WHERE type='table'", { allowQuotedValues: true }).all()
	return new Set(rows.map(i => i.name))
}

export function listTableColumns(cn, table) {
	const rows = cn.prepare('SELECT name FROM PRAGMA_TABLE_INFO(?)').all(table)
	return rows.map(i => i.name)
}

/*
	sets ds.cohort.termdb.termtypeByCohort{}, the number of dictionary terms of each type in each cohort:
	{
		<cohort>: { <termType>: <termCount>, numeric: <total count of numeric types> }
	}
	cohort is '' for a ds without subcohort, otherwise a comma-joined subcohort combination as in the
	subcohort_terms table, e.g. { ABC: {categorical: 457, ...}, XYZ: {...}, 'ABC,XYZ': {...} }
	only describes dictionary terms; non-dict term types are derived from ds.queries in getDsAllowedTermTypes()

	the value is either preset by the ds (e.g. gdc/mmrf dictionary building), or computed here from the db.
	either way it goes through finalizeTermtypeByCohort(), so it always has .numeric and is frozen
*/
function mayComputeTermtypeByCohort(ds) {
	const preset = ds.cohort.termdb.termtypeByCohort
	if (preset) {
		ds.cohort.termdb.termtypeByCohort = finalizeTermtypeByCohort(
			// legacy shape: array of {cohort, termType, termCount} rows with an extra .nested{}
			Array.isArray(preset) ? (preset as any).nested || termCountRows2object(preset) : preset
		)
		return
	}

	if (!ds.cohort?.db?.connection) throw 'termtypeByCohort{} not set but cohort.db.connection missing'

	/* computed once at server launch, as this query may be expensive. a branch term has termType ''
	and does not annotate samples, so it is excluded. returns rows like:
	[
		{ cohort: 'XYZ', termType: 'categorical', termCount: 393 },
		{ cohort: 'XYZ', termType: 'float', termCount: 1 },
		{ cohort: 'XYZ,ABC', termType: 'categorical', termCount: 393 },
		...
	]
	*/
	const rows = ds.cohort.db.connection
		.prepare(
			`WITH c AS (
			SELECT DISTINCT cohort, term_id
			FROM subcohort_terms
		)
		SELECT cohort, type as termType, count(*) as termCount
		FROM terms t
		JOIN c ON c.term_id = t.id AND t.type != ''
		GROUP BY cohort, termType`
		)
		.all()
	ds.cohort.termdb.termtypeByCohort = finalizeTermtypeByCohort(termCountRows2object(rows))
}

function termCountRows2object(rows) {
	const counts = {}
	for (const r of rows) {
		if (!r.termType) continue // branch term, not used to annotate samples
		if (!counts[r.cohort]) counts[r.cohort] = {}
		counts[r.cohort][r.termType] = r.termCount
	}
	return counts
}

/* validate per-cohort term type counts and return a frozen copy, with .numeric (re)computed
for every cohort, so consumer code can always rely on it without checking the property exists */
function finalizeTermtypeByCohort(counts) {
	if (!counts || typeof counts != 'object' || Array.isArray(counts)) throw 'termtypeByCohort{} is not an object'
	const result = {}
	for (const [cohort, typeCounts] of Object.entries(counts)) {
		if (!typeCounts || typeof typeCounts != 'object' || Array.isArray(typeCounts))
			throw `termtypeByCohort["${cohort}"] is not an object`
		const c = { numeric: 0 }
		for (const [termType, termCount] of Object.entries(typeCounts)) {
			if (termType == 'numeric') continue // derived, always recomputed below
			if (!Number.isInteger(termCount) || (termCount as number) < 0)
				throw `termtypeByCohort["${cohort}"].${termType} is not a non-negative integer`
			c[termType] = termCount
			if (numericTypes.has(termType)) c.numeric += termCount as number
		}
		// freeze to avoid accidental rewrites by consumer code
		result[cohort] = Object.freeze(c)
	}
	return Object.freeze(result)
}
