import test from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
	filterByItem,
	filterByTvsLst,
	groupsetUsesMafFilter,
	tvsUsesMafFilter,
	mayAdd_mayGetGeneVariantData,
	mayFilterByMaf,
	mayValidateBcfMafFilter,
	validate_query_snvindel,
	validate_query_cnv,
	validate_query_svfusion,
	validate_query_itd,
	validate_termdb,
	setFile,
	svfusionByNameGetter_file,
	plotSampleGenomeQuantification,
	parseNIdataCenterOfMass
} from '../mds3.init.js'
import { toBreakpointPos } from '../svfusion.breakpoint.ts'
import serverconfig from '../serverconfig.js'
import { getAuthApi, authApi } from '../auth.js'

/*
Tests:
	filterByItem: mutated sample matches filter
	filterByItem: tested sample, but no match
	filterByItem: mname (amino acid change) matching
	filterByItem: mixed class and mname values
	filterByItem: mname matched mutations flow into values[]
	filterByItem: mname with maf filter
	filterByItem: mname with origin
	filterByItem: mname mcount single/multiple
	filterByItem: mname restricted by gene
	filterByItem: sv/fusion self breakpoint range
	filterByItem: sv/fusion partner breakpoint range
	filterByItem: self and partner breakpoint ranges apply to the same event
	filterByItem: breakpoint range boundaries are inclusive
	filterByItem: breakpoint range requires a sv/fusion tvs
	filterByItem: sample not tested
	filterByItem: wildtype sample matches wildtype filter
	filterByItem: mutated sample does not match wildtype filter
	filterByItem: not tested sample matches not tested filter
	filterByItem: wildtype/mutated samples do not match not tested filter
	filterByItem: mcount=any
	filterByItem: mcount=single
	filterByItem: mcount=multiple
	filterByItem: mcount=all
	filterByItem: mutation, origin
	filterByItem: wildtype, origin
	filterByItem: continuous CNV
	filterByTvsLst: single tvs
	filterByTvsLst: multiple tvs, OR join
	filterByTvsLst: multiple tvs, AND join
	filterByTvsLst: in=false
	filterByTvsLst: nested tvslst
	filterByItem: cnv overlap is measured against the value's own region
	filterByItem: an mname entry is scoped to its queried region
	filterByTvsLst: values[] only collects mutations of a matching tvs
	mayFilterByMaf: basic mafFilter
	mayFilterByMaf: mafFilter with child ids
	mayFilterByMaf: basic mafFilter, min allelic depth
	mayFilterByMaf: mafFilter with child ids, min allelic depth
	mayFilterByMaf: a term with child ids never reads its own id as data
	mayFilterByMaf: value filter
	mayValidateBcfMafFilter: value term and single-value fields
	groupsetUsesMafFilter: detects a maf filter in the active groupset
	tvsUsesMafFilter: a tvs carries a maf filter only when its lst[] has a cutoff
	mayGetGeneVariantData: requests read depth from the snvindel getter only when a maf filter applies
	mayGetGeneVariantData: values for a track
	setFile: validates and resolves files
	toBreakpointPos: parses breakpoint positions
	svfusionByNameGetter_file: breakpoint positions of the file
	parseNIdataCenterOfMass: the center of mass of each sample
	validate_termdb: a ds that rebuilds its dictionary keeps what the server derives from a build
*/

test('\n', t => {
	t.pass('-***- mds3.init unit tests -***-')
	t.end()
})

test('mutation query sample types', async t => {
	const originalTpMasterDir = serverconfig.tpmasterdir
	serverconfig.tpmasterdir = path.resolve(import.meta.dirname, '../../test/tp')
	const folder = 'files/hg38/TermdbTest/'
	const ds = {
		label: 'test',
		sampleId2Type: new Map([
			[3444, 2],
			[3332, 3]
		]),
		cohort: { termdb: { q: { sampleName2id: Number } } },
		queries: {
			snvindel: { byrange: { bcffile: folder + 'TermdbTest.bcf.gz' } },
			cnv: { file: folder + 'TermdbTest_CNV_gene.gz' },
			svfusion: { byrange: { file: folder + 'TermdbTest_Fusion.gz' } },
			itd: { file: folder + 'TermdbTest_ITD.gz' }
		}
	}
	try {
		for (const [type, validate, expected] of [
			['snvindel', validate_query_snvindel, [2, 3]],
			['cnv', validate_query_cnv, [3]],
			['svfusion', validate_query_svfusion, [2, 3]],
			['itd', validate_query_itd, [2, 3]]
		]) {
			await validate(ds, { majorchr: {} })
			const query = ds.queries[type]
			t.deepEqual(query.sampleTypes.slice().sort(), expected, `${type} derives unique sample types from its header`)
		}
	} finally {
		serverconfig.tpmasterdir = originalTpMasterDir
		t.end()
	}
})

test('setFile: validates and resolves files', async t => {
	const originalTpMasterDir = serverconfig.tpmasterdir
	const tmpdir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pp-setfile-'))
	const siblingDir = tmpdir + '2'
	serverconfig.tpmasterdir = tmpdir

	try {
		await fs.promises.mkdir(path.join(tmpdir, 'nested'))
		await fs.promises.writeFile(path.join(tmpdir, 'relative.txt'), '')
		await fs.promises.writeFile(path.join(tmpdir, 'nested', 'custom.txt'), '')
		await fs.promises.writeFile(path.join(tmpdir, 'absolute.txt'), '')

		{
			const q = { file: 'relative.txt' }
			await setFile(q, 'testType')
			t.equal(q.file, path.join(tmpdir, 'relative.txt'), 'resolves relative file against tpmasterdir')
		}
		{
			const file = path.join(tmpdir, 'absolute.txt')
			const q = { file }
			await setFile(q, 'testType')
			t.equal(q.file, file, 'keeps absolute file path under tpmasterdir')
		}
		{
			const q = { jsonFile: 'nested/custom.txt' }
			await setFile(q, 'testType', 'jsonFile')
			t.equal(q.jsonFile, path.join(tmpdir, 'nested', 'custom.txt'), 'supports custom file key')
		}

		for (const [q, expected] of [
			[{ file: 1 }, 'testType.file not string'],
			[{ file: '' }, 'testType.file empty string']
		]) {
			try {
				await setFile(q, 'testType')
				t.fail('setFile should reject invalid file value')
			} catch (e) {
				t.equal(e, expected, `throws "${expected}"`)
			}
		}

		try {
			await setFile({ file: 'missing.txt' }, 'testType')
			t.fail('setFile should reject unreadable file')
		} catch (e) {
			t.ok(String(e).includes('No such file or directory'), 'throws for unreadable file')
		}

		// readable files outside of tpmasterdir, so that a rejection can only come from the path containment check;
		// the sibling dir name starts with the tpmasterdir name, to detect a string prefix match being used as a containment check
		await fs.promises.mkdir(siblingDir)
		const outsideFile = path.join(siblingDir, 'outside.txt')
		await fs.promises.writeFile(outsideFile, '')
		const siblingName = path.basename(siblingDir)
		for (const [file, label] of [
			[outsideFile, 'absolute sibling-prefix path'],
			[`${tmpdir}/../${siblingName}/outside.txt`, 'absolute path under tpmasterdir with ../ traversal'],
			[`../${siblingName}/outside.txt`, 'relative ../ traversal'],
			[`nested/../../${siblingName}/outside.txt`, 'relative ../ traversal from a subdir']
		]) {
			const q = { file }
			try {
				await setFile(q, 'testType')
				t.fail(`setFile should reject ${label}: ${file}`)
			} catch (e) {
				t.equal(e, 'testType.file illegal file path', `rejects ${label}`)
			}
			t.equal(q.file, file, `does not modify q.file for ${label}`)
		}

		{
			serverconfig.tpmasterdir = tmpdir + '/'
			const q = { file: path.join(tmpdir, 'absolute.txt') }
			await setFile(q, 'testType')
			t.equal(
				q.file,
				path.join(tmpdir, 'absolute.txt'),
				'keeps absolute file path when tpmasterdir has a trailing slash'
			)
			serverconfig.tpmasterdir = tmpdir
		}
	} finally {
		serverconfig.tpmasterdir = originalTpMasterDir
		await fs.promises.rm(tmpdir, { recursive: true, force: true })
		await fs.promises.rm(siblingDir, { recursive: true, force: true })
		t.end()
	}
})

test('filterByItem: mutated sample matches filter', t => {
	t.plan(4)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [
				{ key: 'M', label: 'MISSENSE', value: 'M' },
				{ key: 'F', label: 'FRAMESHIFT', value: 'F' },
				{ key: 'D', label: 'PROTEINDEL', value: 'D' }
			],
			genotype: 'variant',
			mcount: 'any'
		}
	}
	const mlst1 = [{ dt: 1, class: 'M' }]
	const mlst2 = [
		{ dt: 1, class: 'L' },
		{ dt: 1, class: 'M' }
	]
	for (const mlst of [mlst1, mlst2]) {
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
})

test('filterByItem: tested sample, but no match', t => {
	t.plan(4)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [
				{ key: 'M', label: 'MISSENSE', value: 'M' },
				{ key: 'F', label: 'FRAMESHIFT', value: 'F' },
				{ key: 'D', label: 'PROTEINDEL', value: 'D' }
			],
			genotype: 'variant',
			mcount: 'any'
		}
	}
	const mlst1 = [{ dt: 1, class: 'WT' }]
	const mlst2 = [{ dt: 1, class: 'L' }]
	for (const mlst of [mlst1, mlst2]) {
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
})

test('filterByItem: mname (amino acid change) matching', t => {
	t.plan(6)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [{ key: 'M', label: 'G12D', value: 'G12D', mname: 'G12D' }],
			genotype: 'variant',
			mcount: 'any'
		}
	}
	{
		// sample with the G12D missense mutation
		const mlst = [{ dt: 1, class: 'M', mname: 'G12D' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample with matching mname passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		// sample with a different missense mutation
		const mlst = [{ dt: 1, class: 'M', mname: 'G12V' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample with different mname does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		// mname match is class-scoped, same mname of a different class does not match
		const mlst = [{ dt: 1, class: 'F', mname: 'G12D' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample with same mname of different class does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
})

test('filterByItem: mixed class and mname values', t => {
	t.plan(6)
	// class-only entry matches any FRAMESHIFT; mname entry matches only M G12D
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [
				{ key: 'F', label: 'FRAMESHIFT', value: 'F' },
				{ key: 'M', label: 'G12D', value: 'G12D', mname: 'G12D' }
			],
			genotype: 'variant',
			mcount: 'any'
		}
	}
	{
		const mlst = [{ dt: 1, class: 'F', mname: 'K100fs' }]
		const [pass] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Any frameshift passes via class-only entry')
	}
	{
		const mlst = [{ dt: 1, class: 'M', mname: 'G12D' }]
		const [pass] = filterByItem(filter, mlst)
		t.equal(pass, true, 'G12D missense passes via mname entry')
	}
	{
		const mlst = [{ dt: 1, class: 'M', mname: 'G12V' }]
		const [pass] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Non-G12D missense does not pass')
	}
	{
		// mcount=all: every tested mutation must match a value entry
		const filter2 = structuredClone(filter)
		filter2.tvs.mcount = 'all'
		const mlst1 = [
			{ dt: 1, class: 'M', mname: 'G12D' },
			{ dt: 1, class: 'F', mname: 'K100fs' }
		]
		const [pass1] = filterByItem(filter2, mlst1)
		t.equal(pass1, true, 'mcount=all passes when all mutations match')
		const mlst2 = [
			{ dt: 1, class: 'M', mname: 'G12D' },
			{ dt: 1, class: 'M', mname: 'G12V' }
		]
		const [pass2] = filterByItem(filter2, mlst2)
		t.equal(pass2, false, 'mcount=all fails when a mutation does not match')
	}
	{
		// isnot inverts the mname match
		const filter3 = structuredClone(filter)
		filter3.tvs.isnot = true
		const mlst = [{ dt: 1, class: 'M', mname: 'G12D' }]
		const [pass] = filterByItem(filter3, mlst)
		t.equal(pass, false, 'isnot=true inverts mname match')
	}
})

test('filterByItem: mname matched mutations flow into values[]', t => {
	// the values[] output param collects matched mutations, used by
	// mayGetGeneVariantData() to attach mutations to groupset groups
	t.plan(3)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [{ key: 'M', label: 'G12D', value: 'G12D', mname: 'G12D' }],
			genotype: 'variant',
			mcount: 'any'
		}
	}
	const g12d = { dt: 1, class: 'M', mname: 'G12D' }
	const mlst = [g12d, { dt: 1, class: 'M', mname: 'G12V' }, { dt: 1, class: 'F', mname: 'K100fs' }]
	const values = []
	const [pass] = filterByItem(filter, mlst, values)
	t.equal(pass, true, 'Sample passes filter')
	t.equal(values.length, 1, 'values[] contains only the matching mutation')
	t.equal(values[0], g12d, 'values[] contains the G12D mutation object')
})

test('filterByItem: mname with maf filter', t => {
	t.plan(2)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [{ key: 'M', label: 'G12D', value: 'G12D', mname: 'G12D' }],
			genotype: 'variant',
			mcount: 'any',
			mafFilter // shared fixture: maf > 0.1 on tumor_DNA_WGS
		}
	}
	{
		// G12D mutation passing maf cutoff
		const mlst = [{ dt: 1, class: 'M', mname: 'G12D', tumor_DNA_WGS: '70,30' }]
		const [pass] = filterByItem(filter, mlst)
		t.equal(pass, true, 'mname-matching mutation passing maf cutoff passes filter')
	}
	{
		// G12D mutation failing maf cutoff
		const mlst = [{ dt: 1, class: 'M', mname: 'G12D', tumor_DNA_WGS: '70,5' }]
		const [pass] = filterByItem(filter, mlst)
		t.equal(pass, false, 'mname-matching mutation failing maf cutoff does not pass filter')
	}
})

test('filterByItem: mname with tvs origins', t => {
	t.plan(4)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			origins: ['germline'],
			values: [{ key: 'M', label: 'G12D', value: 'G12D', mname: 'G12D' }],
			genotype: 'variant',
			mcount: 'any'
		}
	}
	{
		const [pass, tested] = filterByItem(filter, [{ dt: 1, class: 'M', mname: 'G12D', origin: 'germline' }])
		t.equal(pass, true, 'selected germline G12D matches')
		t.equal(tested, true, 'sample is tested for the selected origin')
	}
	{
		const [pass, tested] = filterByItem(filter, [{ dt: 1, class: 'M', mname: 'G12D', origin: 'somatic' }])
		t.equal(pass, false, 'unselected somatic G12D does not match')
		t.equal(tested, false, 'sample is not tested for the selected origin')
	}
})

test('filterByItem: mname mcount single/multiple', t => {
	t.plan(4)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [{ key: 'M', label: 'G12D', value: 'G12D', mname: 'G12D' }],
			genotype: 'variant',
			mcount: 'single'
		}
	}
	// one G12D; the G12V does not count toward the matching mutations
	const mlstOne = [
		{ dt: 1, class: 'M', mname: 'G12D' },
		{ dt: 1, class: 'M', mname: 'G12V' }
	]
	// two G12D
	const mlstTwo = [
		{ dt: 1, class: 'M', mname: 'G12D' },
		{ dt: 1, class: 'M', mname: 'G12D' }
	]
	{
		const [pass] = filterByItem(filter, mlstOne)
		t.equal(pass, true, 'mcount=single passes with one matching mutation')
	}
	{
		const [pass] = filterByItem(filter, mlstTwo)
		t.equal(pass, false, 'mcount=single fails with two matching mutations')
	}
	const filterMultiple = structuredClone(filter)
	filterMultiple.tvs.mcount = 'multiple'
	{
		const [pass] = filterByItem(filterMultiple, mlstTwo)
		t.equal(pass, true, 'mcount=multiple passes with two matching mutations')
	}
	{
		const [pass] = filterByItem(filterMultiple, mlstOne)
		t.equal(pass, false, 'mcount=multiple fails with one matching mutation')
	}
})

test('filterByItem: mname restricted by gene', t => {
	// for a geneVariant term with multiple genes, a value entry with .gene
	// matches the amino acid change only in that gene
	t.plan(4)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [{ key: 'M', label: 'KRAS G12D', value: 'G12D', mname: 'G12D', gene: 'KRAS' }],
			genotype: 'variant',
			mcount: 'any'
		}
	}
	{
		const mlst = [{ dt: 1, class: 'M', mname: 'G12D', gene: 'KRAS' }]
		const [pass] = filterByItem(filter, mlst)
		t.equal(pass, true, 'G12D of the specified gene passes')
	}
	{
		const mlst = [{ dt: 1, class: 'M', mname: 'G12D', gene: 'NRAS' }]
		const [pass] = filterByItem(filter, mlst)
		t.equal(pass, false, 'same mname of another gene does not pass')
	}
	{
		// value entry without .gene (e.g. saved before gene was tracked)
		// matches the mname regardless of gene
		const filterNoGene = structuredClone(filter)
		delete filterNoGene.tvs.values[0].gene
		const mlst = [{ dt: 1, class: 'M', mname: 'G12D', gene: 'NRAS' }]
		const [pass] = filterByItem(filterNoGene, mlst)
		t.equal(pass, true, 'value entry without gene matches any gene')
	}
	{
		// values[] collects only the matching gene's mutation
		const kras = { dt: 1, class: 'M', mname: 'G12D', gene: 'KRAS' }
		const mlst = [kras, { dt: 1, class: 'M', mname: 'G12D', gene: 'NRAS' }]
		const values = []
		filterByItem(filter, mlst, values)
		t.deepEqual(values, [kras], 'values[] has only the matching gene mutation')
	}
})

test('parseNIdataCenterOfMass: the center of mass of each sample', t => {
	const name = "NIdata.references['Ref'].centerOfMass"
	const bySample = parseNIdataCenterOfMass('sample\tcenter\nA\t-12.5000\nB\t0.0000\nC\t3.2\n', name)
	t.deepEqual(
		[...bySample],
		[
			['A', -12.5],
			['B', 0],
			['C', 3.2]
		],
		'a number per sample, also 0'
	)

	const invalid = [
		['sample\tvoxels\tleft\tright\tcenter\nA\t100\t90\t8\t-12.5\n', 'a table of the format with the voxel counts'],
		['sample\tcenter\nA\n', 'a row without a center'],
		['sample\tcenter\nA\t\n', 'an empty center'],
		['sample\tcenter\nA\tx\n', 'a center that is not a number'],
		['sample\tcenter\nA\t1.5\t2\n', 'a row with one more column'],
		['sample\tcenter\n\t1.5\n', 'a row without a sample']
	]
	for (const [text, what] of invalid)
		t.throws(() => parseNIdataCenterOfMass(text, name), /centerOfMass\.file/, `rejects ${what}`)

	// rows that are valid, under a header that is not that of the table
	for (const [text, what] of [
		['sample\tdistance\nA\t1.5\n', 'another column name'],
		['A\t1.5\nB\t-2\n', 'a table without a header']
	])
		t.throws(() => parseNIdataCenterOfMass(text, name), /header is not "sample center"/, `rejects ${what}`)
	t.end()
})

/*
fusion fixtures below follow the real shape of a geneVariant value of a sv/fusion event
(see mayGetGeneVariantData): .chr/.pos are the breakpoint on the queried gene, .mname is
the partner gene, and .pairlst[0] holds both points with .pairlstIdx telling which of the
two is the queried gene.

modeled on TermdbTest_Fusion data, where the queried gene AKT1 (chr14:104779348) is fused
to TP53 at two distinct breakpoints, chr17:7674289 and chr17:7674915 -- a miniature of the
two breakpoint clusters that motivate breakpoint range filtering
*/
function makeFusion(selfPos, partnerPos, selfChr = 'chr14') {
	return {
		dt: 2,
		class: 'Fuserna',
		gene: 'AKT1',
		chr: selfChr,
		pos: selfPos,
		mname: 'TP53',
		pairlstIdx: 1, // the queried gene is the b{} point, so the partner is a{}
		pairlst: [
			{
				a: { chr: 'chr17', pos: partnerPos, name: 'TP53' },
				b: { chr: selfChr, pos: selfPos, name: 'AKT1' }
			}
		]
	}
}
const akt1_tp53_a = makeFusion(104779348, 7674289)
// same fusion in another sample, breakpoint of the partner gene is in the other cluster
const akt1_tp53_b = makeFusion(104779348, 7674915)

test('filterByItem: sv/fusion self breakpoint range', t => {
	t.plan(6)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 2, type: 'dtfusion' },
			values: [{ key: 'Fuserna', label: 'Fusion transcript', value: 'Fuserna' }],
			genotype: 'variant',
			mcount: 'any',
			selfBreakpointRange: { chr: 'chr14', start: 104779000, stop: 104780000 }
		}
	}
	{
		const [pass, tested] = filterByItem(filter, [akt1_tp53_a])
		t.equal(pass, true, 'breakpoint of queried gene within range passes')
		t.equal(tested, true, 'sample is tested')
	}
	{
		const [pass, tested] = filterByItem(filter, [makeFusion(104700000, 7674289)])
		t.equal(pass, false, 'breakpoint outside range does not pass')
		t.equal(tested, true, 'sample is still tested, a breakpoint range does not affect tested status')
	}
	{
		// range of another chr, e.g. a range of a different gene of a geneset term
		const [pass] = filterByItem(filter, [makeFusion(104779348, 7674289, 'chr9')])
		t.equal(pass, false, 'breakpoint on another chr does not pass')
	}
	{
		// events of a svfusion byname query may lack coordinates; such an event
		// cannot be shown to satisfy the range, so must not pass
		const [pass] = filterByItem(filter, [makeFusion(undefined, undefined)])
		t.equal(pass, false, 'event without a breakpoint position does not pass')
	}
})

test('filterByItem: sv/fusion partner breakpoint range', t => {
	t.plan(6)
	// select the AKT1::TP53 fusions of only the second TP53 breakpoint cluster
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 2, type: 'dtfusion' },
			values: [
				{
					key: 'Fuserna',
					label: 'TP53',
					value: 'TP53',
					mname: 'TP53',
					partnerBreakpointRange: { chr: 'chr17', start: 7674900, stop: 7674930 }
				}
			],
			genotype: 'variant',
			mcount: 'any'
		}
	}
	{
		const [pass] = filterByItem(filter, [akt1_tp53_b])
		t.equal(pass, true, 'partner breakpoint within range passes')
	}
	{
		const [pass, tested] = filterByItem(filter, [akt1_tp53_a])
		t.equal(pass, false, 'partner breakpoint of the other cluster does not pass')
		t.equal(tested, true, 'sample is tested')
	}
	{
		// the partner point is a{} when pairlstIdx=1 and b{} when 0; a wrong side
		// would make the queried gene's own breakpoint be tested against the range
		const flipped = { ...akt1_tp53_b, pairlstIdx: 0 }
		const [pass] = filterByItem(filter, [flipped])
		t.equal(pass, false, 'pairlstIdx decides which point is the partner')
	}
	{
		// multi-gene pairlst is not yet supported by the getters (.mname is left
		// unset there), so its partner cannot be identified and must not pass
		const multi = { ...akt1_tp53_b, pairlst: [...akt1_tp53_b.pairlst, ...akt1_tp53_b.pairlst] }
		const [pass] = filterByItem(filter, [multi])
		t.equal(pass, false, 'event of an unsupported pairlst shape does not pass')
	}
	{
		// a class-wide entry has no range and keeps matching any event of its class
		const withClassEntry = structuredClone(filter)
		withClassEntry.tvs.values.push({ key: 'Fuserna', label: 'Fusion transcript', value: 'Fuserna' })
		const [pass] = filterByItem(withClassEntry, [akt1_tp53_a])
		t.equal(pass, true, 'out-of-range event still matches a class-wide entry')
	}
})

test('filterByItem: self and partner breakpoint ranges apply to the same event', t => {
	t.plan(4)
	/* the whole point of testing both ranges on one event: a sample carrying two
	fusions, one satisfying the self range and the other the partner range, must NOT
	pass, as no single fusion of it satisfies both */
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 2, type: 'dtfusion' },
			values: [
				{
					key: 'Fuserna',
					label: 'TP53',
					value: 'TP53',
					mname: 'TP53',
					partnerBreakpointRange: { chr: 'chr17', start: 7674900, stop: 7674930 }
				}
			],
			genotype: 'variant',
			mcount: 'any',
			selfBreakpointRange: { chr: 'chr14', start: 104779000, stop: 104780000 }
		}
	}
	{
		const [pass] = filterByItem(filter, [akt1_tp53_b])
		t.equal(pass, true, 'one event satisfying both ranges passes')
	}
	{
		// event 1: self in range, partner in the other cluster
		// event 2: partner in range, self outside
		const event2 = makeFusion(104700000, 7674915)
		const [pass] = filterByItem(filter, [akt1_tp53_a, event2])
		t.equal(pass, false, 'two events each satisfying one range do not pass')
	}
	{
		const values = []
		filterByItem(filter, [akt1_tp53_a, akt1_tp53_b], values)
		t.deepEqual(values, [akt1_tp53_b], 'values[] has only the event satisfying both ranges')
	}
	{
		// a range narrows the matching events before they are counted
		const single = structuredClone(filter)
		single.tvs.mcount = 'single'
		const [pass] = filterByItem(single, [akt1_tp53_a, akt1_tp53_b])
		t.equal(pass, true, 'mcount counts only the events left by the ranges')
	}
})

test('filterByItem: breakpoint range boundaries are inclusive', t => {
	t.plan(4)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 2, type: 'dtfusion' },
			values: [{ key: 'Fuserna', label: 'Fusion transcript', value: 'Fuserna' }],
			genotype: 'variant',
			mcount: 'any',
			selfBreakpointRange: { chr: 'chr14', start: 104779348, stop: 104779350 }
		}
	}
	t.equal(filterByItem(filter, [akt1_tp53_a])[0], true, 'breakpoint at range start passes')
	t.equal(filterByItem(filter, [makeFusion(104779350, 7674289)])[0], true, 'breakpoint at range stop passes')
	t.equal(filterByItem(filter, [makeFusion(104779347, 7674289)])[0], false, 'breakpoint before start fails')
	t.equal(filterByItem(filter, [makeFusion(104779351, 7674289)])[0], false, 'breakpoint after stop fails')
})

test('filterByItem: breakpoint range requires a sv/fusion tvs', t => {
	t.plan(2)
	// on another dt the range would silently filter e.g. snvindels by position
	const selfRange = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [{ key: 'M', label: 'MISSENSE', value: 'M' }],
			genotype: 'variant',
			mcount: 'any',
			selfBreakpointRange: { chr: 'chr17', start: 7674900, stop: 7674930 }
		}
	}
	t.throws(
		() => filterByItem(selfRange, [{ dt: 1, class: 'M', mname: 'G12D', chr: 'chr17', pos: 7674915 }]),
		/breakpoint range requires a sv\/fusion tvs/,
		'self range on a snvindel tvs throws'
	)
	const partnerRange = structuredClone(selfRange)
	delete partnerRange.tvs.selfBreakpointRange
	partnerRange.tvs.values[0].partnerBreakpointRange = { chr: 'chr17', start: 7674900, stop: 7674930 }
	t.throws(
		() => filterByItem(partnerRange, [{ dt: 1, class: 'M', mname: 'G12D' }]),
		/breakpoint range requires a sv\/fusion tvs/,
		'partner range on a snvindel tvs throws'
	)
})

test('filterByItem: sample not tested', t => {
	t.plan(8)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [
				{ key: 'M', label: 'MISSENSE', value: 'M' },
				{ key: 'F', label: 'FRAMESHIFT', value: 'F' },
				{ key: 'D', label: 'PROTEINDEL', value: 'D' }
			],
			genotype: 'variant',
			mcount: 'any'
		}
	}
	const mlst1 = []
	const mlst2 = [{ dt: 1, class: 'Blank' }]
	const mlst3 = [{ dt: 4, class: 'CNV_amp' }]
	const mlst4 = [
		{ dt: 1, class: 'Blank' },
		{ dt: 4, class: 'CNV_amp' }
	]
	for (const mlst of [mlst1, mlst2, mlst3, mlst4]) {
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, false, 'Sample is not tested')
	}
})

test('filterByItem: wildtype sample matches wildtype filter', t => {
	t.plan(2)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [],
			genotype: 'wt'
		}
	}
	const mlst = [{ dt: 1, class: 'WT' }]
	const [pass, tested] = filterByItem(filter, mlst)
	t.equal(pass, true, 'Sample passes filter')
	t.equal(tested, true, 'Sample is tested')
})

test('filterByItem: mutated sample does not match wildtype filter', t => {
	t.plan(6)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [],
			genotype: 'wt'
		}
	}

	const mlst1 = [{ dt: 1, class: 'M' }]
	const mlst2 = [{ dt: 1, class: 'F' }]
	for (const mlst of [mlst1, mlst2]) {
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}

	const mlst3 = [{ dt: 1, class: 'Blank' }]
	const [pass, tested] = filterByItem(filter, mlst3)
	t.equal(pass, false, 'Sample does not pass filter')
	t.equal(tested, false, 'Sample is not tested')
})

test('filterByItem: not tested sample matches not tested filter', t => {
	t.plan(2)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [],
			genotype: 'nt'
		}
	}
	const mlst = [{ dt: 1, class: 'Blank' }]
	const [pass, tested] = filterByItem(filter, mlst)
	t.equal(pass, true, 'Sample passes filter')
	t.equal(tested, false, 'Sample is not tested')
})

test('filterByItem: wildtype/mutated samples do not match not tested filter', t => {
	t.plan(6)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [],
			genotype: 'nt'
		}
	}
	const mlst = [{ dt: 1, class: 'WT' }]
	const [pass, tested] = filterByItem(filter, mlst)
	t.equal(pass, false, 'Sample does not pass filter')
	t.equal(tested, true, 'Sample is tested')

	const mlst1 = [{ dt: 1, class: 'M' }]
	const mlst2 = [{ dt: 1, class: 'F' }]
	for (const mlst of [mlst1, mlst2]) {
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
})

test('filterByItem: mcount=any', t => {
	t.plan(14)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [
				{ key: 'M', label: 'MISSENSE', value: 'M' },
				{ key: 'F', label: 'FRAMESHIFT', value: 'F' },
				{ key: 'D', label: 'PROTEINDEL', value: 'D' }
			],
			genotype: 'variant',
			mcount: 'any'
		}
	}

	{
		const mlst = [{ dt: 1, class: 'M' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'M' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'F' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'F' },
			{ dt: 1, class: 'D' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'L' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 1, class: 'L' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 1, class: 'WT' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
})

test('filterByItem: mcount=single', t => {
	t.plan(12)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [
				{ key: 'M', label: 'MISSENSE', value: 'M' },
				{ key: 'F', label: 'FRAMESHIFT', value: 'F' },
				{ key: 'D', label: 'PROTEINDEL', value: 'D' }
			],
			genotype: 'variant',
			mcount: 'single'
		}
	}

	{
		const mlst = [{ dt: 1, class: 'M' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'M' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'F' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'L' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 1, class: 'L' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 1, class: 'WT' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
})

test('filterByItem: mcount=multiple', t => {
	t.plan(16)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [
				{ key: 'M', label: 'MISSENSE', value: 'M' },
				{ key: 'F', label: 'FRAMESHIFT', value: 'F' },
				{ key: 'D', label: 'PROTEINDEL', value: 'D' }
			],
			genotype: 'variant',
			mcount: 'multiple'
		}
	}

	{
		const mlst = [{ dt: 1, class: 'M' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'M' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'M' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'F' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'F' },
			{ dt: 1, class: 'D' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'L' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 1, class: 'L' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 1, class: 'WT' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
})

test('filterByItem: mcount=all', t => {
	t.plan(22)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [
				{ key: 'M', label: 'MISSENSE', value: 'M' },
				{ key: 'F', label: 'FRAMESHIFT', value: 'F' },
				{ key: 'D', label: 'PROTEINDEL', value: 'D' }
			],
			genotype: 'variant',
			mcount: 'all'
		}
	}

	{
		const mlst = [{ dt: 1, class: 'M' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'M' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'F' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'F' },
			{ dt: 1, class: 'D' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'L' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 1, class: 'L' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 1, class: 'WT' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 1, class: 'Blank' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample passes filter')
		t.equal(tested, false, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'L' },
			{ dt: 1, class: 'L' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'F' },
			{ dt: 4, class: 'CNV_amp' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 4, class: 'CNV_amp' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample passes filter')
		t.equal(tested, false, 'Sample is tested')
	}
})

test('filterByItem: isnot=true', t => {
	t.plan(18)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [
				{ key: 'M', label: 'MISSENSE', value: 'M' },
				{ key: 'F', label: 'FRAMESHIFT', value: 'F' },
				{ key: 'D', label: 'PROTEINDEL', value: 'D' }
			],
			genotype: 'variant',
			mcount: 'any',
			isnot: true
		}
	}
	{
		const mlst = [{ dt: 1, class: 'M' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'L' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 1, class: 'L' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 1, class: 'WT' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 1, class: 'Blank' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, false, 'Sample is not tested')
	}

	const filter2 = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [
				{ key: 'M', label: 'MISSENSE', value: 'M' },
				{ key: 'F', label: 'FRAMESHIFT', value: 'F' },
				{ key: 'D', label: 'PROTEINDEL', value: 'D' }
			],
			genotype: 'variant',
			mcount: 'single',
			isnot: true
		}
	}
	{
		const mlst = [{ dt: 1, class: 'M' }]
		const [pass, tested] = filterByItem(filter2, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'L' }
		]
		const [pass, tested] = filterByItem(filter2, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'F' }
		]
		const [pass, tested] = filterByItem(filter2, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 1, class: 'F' },
			{ dt: 1, class: 'D' }
		]
		const [pass, tested] = filterByItem(filter2, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
})

test('filterByItem: mutation, origin', t => {
	t.plan(10)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			origins: ['somatic'],
			values: [
				{ key: 'M', label: 'MISSENSE', value: 'M' },
				{ key: 'F', label: 'FRAMESHIFT', value: 'F' },
				{ key: 'D', label: 'PROTEINDEL', value: 'D' }
			],
			genotype: 'variant',
			mcount: 'any'
		}
	}

	{
		const mlst = [
			{ dt: 1, class: 'M', origin: 'somatic' },
			{ dt: 1, class: 'WT', origin: 'germline' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'F', origin: 'somatic' },
			{ dt: 1, class: 'WT', origin: 'germline' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'L', origin: 'somatic' },
			{ dt: 1, class: 'M', origin: 'germline' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'WT', origin: 'somatic' },
			{ dt: 1, class: 'M', origin: 'germline' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'Blank', origin: 'somatic' },
			{ dt: 1, class: 'M', origin: 'germline' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, false, 'Sample is not tested')
	}
})

test('filterByItem: wildtype, origin', t => {
	t.plan(10)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			origins: ['somatic'],
			values: [],
			genotype: 'wt'
		}
	}

	{
		const mlst = [
			{ dt: 1, class: 'WT', origin: 'somatic' },
			{ dt: 1, class: 'WT', origin: 'germline' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'WT', origin: 'somatic' },
			{ dt: 1, class: 'M', origin: 'germline' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M', origin: 'somatic' },
			{ dt: 1, class: 'WT', origin: 'germline' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'F', origin: 'somatic' },
			{ dt: 1, class: 'M', origin: 'germline' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'Blank', origin: 'somatic' },
			{ dt: 1, class: 'WT', origin: 'germline' }
		]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, false, 'Sample is not tested')
	}
})

test('filterByItem: continuous CNV', t => {
	t.plan(20)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 4, type: 'dtcnv' },
			continuousCnv: true,
			cnvGainCutoff: 0.5,
			cnvLossCutoff: -0.5,
			cnvMaxLength: 100,
			values: [],
			cnvWT: false
		}
	}
	{
		const mlst = [{ dt: 4, value: 1, start: 0, stop: 50 }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes cnv gain cutoff')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 4, value: 0.3, start: 0, stop: 50 }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass cnv gain cutoff')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 4, value: -1, start: 0, stop: 50 }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes cnv loss cutoff')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 4, value: -0.3, start: 0, stop: 50 }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass cnv loss cutoff')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 4, value: 1, start: 0, stop: 150 }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass cnv max length')
		t.equal(tested, true, 'Sample is tested')
	}

	// wildtype filter
	filter.tvs.cnvWT = true
	{
		const mlst = [{ dt: 4, value: 1, start: 0, stop: 50 }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass wildtype filter (cnv gain above cutoff)')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 4, value: 0.3, start: 0, stop: 50 }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes wildtype filter (cnv gain below cutoff)')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 4, value: -1, start: 0, stop: 50 }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass wildtype filter (cnv loss below cutoff)')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 4, value: -0.3, start: 0, stop: 50 }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, true, 'Sample passes wildtype filter (cnv loss above cutoff)')
		t.equal(tested, true, 'Sample is tested')
	}

	// not tested sample
	{
		const mlst = [{ dt: 1, class: 'M', origin: 'somatic' }]
		const [pass, tested] = filterByItem(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter (not tested)')
		t.equal(tested, false, 'Sample is not tested')
	}
})

test('filterByTvsLst: single tvs', t => {
	t.plan(12)
	const filter = {
		type: 'tvslst',
		in: true,
		join: '',
		lst: [
			{
				type: 'tvs',
				tvs: {
					term: { dt: 1, type: 'dtsnvindel' },
					values: [
						{ key: 'M', label: 'MISSENSE', value: 'M' },
						{ key: 'F', label: 'FRAMESHIFT', value: 'F' },
						{ key: 'D', label: 'PROTEINDEL', value: 'D' }
					],
					genotype: 'variant',
					mcount: 'any'
				}
			}
		]
	}

	{
		const mlst = [{ dt: 1, class: 'M' }]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'L' },
			{ dt: 1, class: 'F' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 1, class: 'L' }]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 1, class: 'WT' }]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 1, class: 'Blank' }]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, false, 'Sample is not tested')
	}
	{
		const mlst = [{ dt: 4, class: 'CNV_amp' }]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, false, 'Sample is not tested for mutation type')
	}
})

test('filterByTvsLst: multiple tvs, OR join', t => {
	t.plan(12)
	const filter = {
		type: 'tvslst',
		in: true,
		join: 'or',
		lst: [
			{
				type: 'tvs',
				tvs: {
					term: { dt: 1, type: 'dtsnvindel' },
					values: [{ key: 'M', label: 'MISSENSE', value: 'M' }],
					genotype: 'variant',
					mcount: 'any'
				}
			},
			{
				type: 'tvs',
				tvs: {
					term: { dt: 4, type: 'dtcnv' },
					values: [{ key: 'CNV_amp', label: 'Gain', value: 'CNV_amp' }],
					genotype: 'variant',
					mcount: 'any'
				}
			}
		]
	}

	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 4, class: 'WT' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'WT' },
			{ dt: 4, class: 'CNV_amp' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 4, class: 'CNV_amp' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'WT' },
			{ dt: 4, class: 'WT' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'WT' },
			{ dt: 4, class: 'Blank' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, false, 'Sample is not tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 4, class: 'Blank' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, false, 'Sample is not tested')
	}
})

test('filterByTvsLst: multiple tvs, AND join', t => {
	t.plan(12)
	const filter = {
		type: 'tvslst',
		in: true,
		join: 'and',
		lst: [
			{
				type: 'tvs',
				tvs: {
					term: { dt: 1, type: 'dtsnvindel' },
					values: [{ key: 'M', label: 'MISSENSE', value: 'M' }],
					genotype: 'variant',
					mcount: 'any'
				}
			},
			{
				type: 'tvs',
				tvs: {
					term: { dt: 4, type: 'dtcnv' },
					values: [{ key: 'CNV_amp', label: 'Gain', value: 'CNV_amp' }],
					genotype: 'variant',
					mcount: 'any'
				}
			}
		]
	}

	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 4, class: 'WT' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, false, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'WT' },
			{ dt: 4, class: 'CNV_amp' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, false, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 4, class: 'CNV_amp' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'WT' },
			{ dt: 4, class: 'WT' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'WT' },
			{ dt: 4, class: 'Blank' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, false, 'Sample is not tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M' },
			{ dt: 4, class: 'Blank' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, false, 'Sample is not tested')
	}
})

test('filterByTvsLst: in=false', t => {
	t.plan(12)
	const filter = {
		type: 'tvslst',
		in: false,
		join: '',
		lst: [
			{
				type: 'tvs',
				tvs: {
					term: { dt: 1, type: 'dtsnvindel' },
					values: [
						{ key: 'M', label: 'MISSENSE', value: 'M' },
						{ key: 'F', label: 'FRAMESHIFT', value: 'F' },
						{ key: 'D', label: 'PROTEINDEL', value: 'D' }
					],
					genotype: 'variant',
					mcount: 'any'
				}
			}
		]
	}

	{
		const mlst = [{ dt: 1, class: 'M' }]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'L' },
			{ dt: 1, class: 'F' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 1, class: 'L' }]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 1, class: 'WT' }]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [{ dt: 1, class: 'Blank' }]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, false, 'Sample is not tested')
	}
	{
		const mlst = [{ dt: 4, class: 'CNV_amp' }]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, false, 'Sample is not tested for mutation type')
	}
})

test('filterByTvsLst: nested tvslst', t => {
	t.plan(10)
	const tvslst_snvindel = {
		type: 'tvslst',
		in: true,
		join: 'or',
		lst: [
			{
				type: 'tvs',
				tvs: {
					term: { dt: 1, type: 'dtsnvindel' },
					origins: ['somatic'],
					values: [{ key: 'M', label: 'MISSENSE', value: 'M' }],
					genotype: 'variant',
					mcount: 'any'
				}
			},
			{
				type: 'tvs',
				tvs: {
					term: { dt: 1, type: 'dtsnvindel' },
					origins: ['germline'],
					values: [{ key: 'M', label: 'MISSENSE', value: 'M' }],
					genotype: 'variant',
					mcount: 'any'
				}
			}
		]
	}

	const tvs_cnv = {
		type: 'tvs',
		tvs: {
			term: { dt: 4, type: 'dtcnv' },
			values: [{ key: 'CNV_amp', label: 'Gain', value: 'CNV_amp' }],
			genotype: 'variant',
			mcount: 'any'
		}
	}

	const filter = {
		type: 'tvslst',
		in: true,
		join: 'and',
		lst: [tvslst_snvindel, tvs_cnv]
	}

	{
		const mlst = [
			{ dt: 1, class: 'M', origin: 'somatic' },
			{ dt: 1, class: 'WT', origin: 'germline' },
			{ dt: 4, class: 'CNV_amp' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'WT', origin: 'somatic' },
			{ dt: 1, class: 'M', origin: 'germline' },
			{ dt: 4, class: 'CNV_amp' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M', origin: 'somatic' },
			{ dt: 1, class: 'WT', origin: 'germline' },
			{ dt: 4, class: 'WT' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'WT', origin: 'somatic' },
			{ dt: 1, class: 'M', origin: 'germline' },
			{ dt: 4, class: 'WT' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, false, 'Sample does not pass filter')
		t.equal(tested, true, 'Sample is tested')
	}
	{
		const mlst = [
			{ dt: 1, class: 'M', origin: 'somatic' },
			{ dt: 1, class: 'Blank', origin: 'germline' },
			{ dt: 4, class: 'CNV_amp' }
		]
		const [pass, tested] = filterByTvsLst(filter, mlst)
		t.equal(pass, true, 'Sample passes filter')
		t.equal(tested, false, 'Sample is not tested')
	}
})

test("filterByItem: cnv overlap is measured against the value's own region", t => {
	t.plan(9)
	/* a cnv value records the region that was queried as .region, distinct from its own
	start/stop, so the overlap needs no lookup and no tw. See mayGetGeneVariantData() */
	const cnvTvs = {
		type: 'tvs',
		tvs: {
			term: { dt: 4, type: 'dtcnv' },
			values: [],
			continuousCnv: true,
			cnvGainCutoff: 0.1,
			cnvLossCutoff: -0.1,
			cnvMaxLength: null,
			fractionOverlap: 0.8
		}
	}
	// a value found through a gene entry: .gene is the symbol, .region its coordinates
	const geneRegion = { chr: 'chr17', start: 0, stop: 100 }
	{
		const seg = { dt: 4, gene: 'TP53', region: geneRegion, value: -1, start: 0, stop: 100 }
		const [pass, tested] = filterByItem(cnvTvs, [seg])
		t.equal(pass, true, 'segment spanning the queried gene passes')
		t.equal(tested, true, 'sample is tested')
	}
	{
		const seg = { dt: 4, gene: 'TP53', region: geneRegion, value: -1, start: 0, stop: 10 }
		t.equal(filterByItem(cnvTvs, [seg])[0], false, 'segment under the overlap fails')
	}

	/* a value found through a kind='coord' entry has no .gene at all. Matching a queried
	gene by name used to be the only way to size the overlap, so a region term threw */
	const region = { chr: 'chr1', start: 47213990, stop: 47318918 }
	{
		const seg = { dt: 4, region, value: -1, start: 47213990, stop: 47318918 }
		t.equal(filterByItem(cnvTvs, [seg])[0], true, 'segment spanning the queried region passes')
	}
	{
		// a focal deletion, ~10kb of a ~105kb region
		const seg = { dt: 4, region, value: -1, start: 47213990, stop: 47223990 }
		t.equal(filterByItem(cnvTvs, [seg])[0], false, 'focal segment is under the overlap')
	}
	{
		const seg = { dt: 4, gene: 'TP53', value: -1, start: 0, stop: 100 }
		t.throws(
			() => filterByItem(cnvTvs, [seg]),
			/needs the queried region/,
			'throws on a segment carrying no queried region'
		)
	}
	{
		/* gene-level cnv, as ds.queries.geneCnv returns it: a call with neither coordinates nor
		a region. It never reaches the overlap, being dropped by the caller's cnvLength guard,
		so a ds on gene-level cnv cannot hit the region error above */
		const call = { dt: 4, gene: 'TP53', class: 'CNV_loss' }
		const [pass, tested] = filterByItem(cnvTvs, [call])
		t.equal(pass, false, 'a gene-level cnv call is excluded rather than measured')
		t.equal(tested, true, 'and the sample still counts as tested')
	}
	{
		// a nested sublist, as a custom groupset that mixes joins produces. No tw is
		// threaded anywhere, since the value carries everything the overlap needs
		const filter = {
			type: 'tvslst',
			in: true,
			join: 'and',
			lst: [
				{
					type: 'tvs',
					tvs: {
						term: { dt: 1, type: 'dtsnvindel' },
						values: [{ key: 'M', label: 'MISSENSE', value: 'M' }],
						genotype: 'variant',
						mcount: 'any'
					}
				},
				{ type: 'tvslst', in: true, join: 'or', lst: [cnvTvs] }
			]
		}
		const mlst = [
			{ dt: 1, class: 'M', gene: 'TP53', region: geneRegion },
			{ dt: 4, gene: 'TP53', region: geneRegion, value: -1, start: 0, stop: 100 }
		]
		t.equal(filterByTvsLst(filter, mlst)[0], true, 'a cnv tvs nested in a sublist is measured the same way')
	}
})

test('filterByTvsLst: values[] only collects mutations of a matching tvs', t => {
	t.plan(6)
	// values[] is rendered as the variants of the group a sample was assigned to,
	// so a tvs that did not match must not contribute to it
	const mutTvs = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [{ key: 'M', label: 'MISSENSE', value: 'M' }],
			genotype: 'variant',
			mcount: 'any'
		}
	}
	const wtTvs = {
		type: 'tvs',
		tvs: { term: { dt: 1, type: 'dtsnvindel' }, values: [], genotype: 'wt' }
	}
	const cnvGainTvs = {
		type: 'tvs',
		tvs: {
			term: { dt: 4, type: 'dtcnv' },
			values: [],
			continuousCnv: true,
			cnvGainCutoff: 0.5,
			cnvLossCutoff: -0.5
		}
	}
	// a neutral cnv tvs matches a sample that has no qualifying segment, so the
	// segments it does find are why it failed, not evidence that it matched
	const cnvWtTvs = {
		type: 'tvs',
		tvs: {
			term: { dt: 4, type: 'dtcnv' },
			values: [],
			continuousCnv: true,
			cnvGainCutoff: 0.5,
			cnvLossCutoff: -0.5,
			cnvWT: true
		}
	}
	const snv = { dt: 1, class: 'M' }
	const gain = { dt: 4, value: 1, start: 0, stop: 50 }

	{
		// "mutated OR cnv neutral": the snvindel tvs assigns the sample, the cnv tvs
		// fails, so its gain segment is not a variant of the group
		const filter = { type: 'tvslst', in: true, join: 'or', lst: [mutTvs, cnvWtTvs] }
		const values = []
		const [pass] = filterByTvsLst(filter, [snv, gain], values)
		t.equal(pass, true, 'Sample passes on the matching tvs of an or join')
		t.deepEqual(values, [snv], 'should collect the mutation of the matching tvs only')
	}
	{
		// a sublist that fails contributes nothing, even though its own cnv tvs matched
		const filter = {
			type: 'tvslst',
			in: true,
			join: 'or',
			lst: [mutTvs, { type: 'tvslst', in: true, join: 'and', lst: [cnvGainTvs, wtTvs] }]
		}
		const values = []
		const [pass] = filterByTvsLst(filter, [snv, gain], values)
		t.equal(pass, true, 'Sample passes on the matching tvs of an or join')
		t.deepEqual(values, [snv], 'should discard the mutations of a failing sublist')
	}
	{
		/* the gain segment matches the cnv tvs of the negated sublist, which is exactly
		why that sublist rejects the sample. the sample is assigned by the snvindel tvs
		of the or join instead, so the segment is not a variant of the group */
		const filter = {
			type: 'tvslst',
			in: true,
			join: 'or',
			lst: [mutTvs, { type: 'tvslst', in: false, join: '', lst: [cnvGainTvs] }]
		}
		const values = []
		const [pass] = filterByTvsLst(filter, [snv, gain], values)
		t.equal(pass, true, 'Sample passes on the matching tvs of an or join')
		t.deepEqual(values, [snv], 'should discard the mutations matched by a negated sublist')
	}
})

test('mayFilterByMaf: basic mafFilter', t => {
	t.plan(12)

	// start bounded, stop unbounded
	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,30' }
		const pass = mayFilterByMaf(mafFilter, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,20' }
		const pass = mayFilterByMaf(mafFilter, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '30,70' }
		const pass = mayFilterByMaf(mafFilter, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,5' }
		const pass = mayFilterByMaf(mafFilter, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}

	{
		const m = { dt: 1, class: 'M' }
		const pass = mayFilterByMaf(mafFilter, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}

	// start and stop bounded
	const mafFilter2 = structuredClone(mafFilter)
	mafFilter2.lst[0].tvs.ranges = [
		{
			start: 0.1,
			stop: 0.6,
			startinclusive: true,
			stopinclusive: true,
			startunbounded: false,
			stopunbounded: false
		}
	]

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,30' }
		const pass = mayFilterByMaf(mafFilter2, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,5' }
		const pass = mayFilterByMaf(mafFilter2, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '30,70' }
		const pass = mayFilterByMaf(mafFilter2, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}

	// start unbounded, stop bounded
	const mafFilter3 = structuredClone(mafFilter)
	mafFilter3.lst[0].tvs.ranges = [{ stop: 0.6, stopinclusive: true, startunbounded: true }]

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,30' }
		const pass = mayFilterByMaf(mafFilter3, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,5' }
		const pass = mayFilterByMaf(mafFilter3, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,2' }
		const pass = mayFilterByMaf(mafFilter3, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '30,70' }
		const pass = mayFilterByMaf(mafFilter3, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}
})

test('mayFilterByMaf: mafFilter with child ids', t => {
	t.plan(7)

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,30' }
		const pass = mayFilterByMaf(mafFilter_childIds, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WES: '70,30' }
		const pass = mayFilterByMaf(mafFilter_childIds, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,5' }
		const pass = mayFilterByMaf(mafFilter_childIds, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,30', tumor_DNA_WES: '70,30' }
		const pass = mayFilterByMaf(mafFilter_childIds, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,10' }
		const pass = mayFilterByMaf(mafFilter_childIds, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,10', tumor_DNA_WES: '70,2' }
		const pass = mayFilterByMaf(mafFilter_childIds, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,2', tumor_DNA_WES: '70,10' }
		const pass = mayFilterByMaf(mafFilter_childIds, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}
})

test('mayFilterByMaf: basic mafFilter, min allelic depth', t => {
	t.plan(11)

	// default allelic depth
	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,30' }
		const pass = mayFilterByMaf(mafFilter, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '1,1' }
		const pass = mayFilterByMaf(mafFilter, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '0,1' }
		const pass = mayFilterByMaf(mafFilter, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '1,0' }
		const pass = mayFilterByMaf(mafFilter, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '0,0' }
		const pass = mayFilterByMaf(mafFilter, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}

	{
		const m = { dt: 1, class: 'M' }
		const pass = mayFilterByMaf(mafFilter, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}

	// min allelic depth = 100
	const mafFilter_100 = structuredClone(mafFilter)
	mafFilter_100.lst[0].tvs.minAllelicDepth = 100

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,30' }
		const pass = mayFilterByMaf(mafFilter_100, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,40' }
		const pass = mayFilterByMaf(mafFilter_100, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,20' }
		const pass = mayFilterByMaf(mafFilter_100, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,10' }
		const pass = mayFilterByMaf(mafFilter_100, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '140,20' }
		const pass = mayFilterByMaf(mafFilter_100, m)
		t.equal(pass, true, 'Sample passes filter')
	}
})

test('mayFilterByMaf: mafFilter with child ids, min allelic depth', t => {
	t.plan(14)

	// default allelic depth
	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,30', tumor_DNA_WES: '70,30' }
		const pass = mayFilterByMaf(mafFilter_childIds, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '1,1', tumor_DNA_WES: '1,1' }
		const pass = mayFilterByMaf(mafFilter_childIds, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '1,1', tumor_DNA_WES: '1,0' }
		const pass = mayFilterByMaf(mafFilter_childIds, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '1,1', tumor_DNA_WES: '0,0' }
		const pass = mayFilterByMaf(mafFilter_childIds, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '0,1', tumor_DNA_WES: '0,0' }
		const pass = mayFilterByMaf(mafFilter_childIds, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '1,0', tumor_DNA_WES: '0,0' }
		const pass = mayFilterByMaf(mafFilter_childIds, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '0,0', tumor_DNA_WES: '1,0' }
		const pass = mayFilterByMaf(mafFilter_childIds, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '0,0', tumor_DNA_WES: '0,0' }
		const pass = mayFilterByMaf(mafFilter_childIds, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}

	// min allelic depth = 100
	const mafFilter_100 = structuredClone(mafFilter_childIds)
	mafFilter_100.lst[0].tvs.minAllelicDepth = 100

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '70,30', tumor_DNA_WES: '70,30' }
		const pass = mayFilterByMaf(mafFilter_100, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '50,20', tumor_DNA_WES: '30,5' }
		const pass = mayFilterByMaf(mafFilter_100, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '50,20', tumor_DNA_WES: '20,5' }
		const pass = mayFilterByMaf(mafFilter_100, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '50,20', tumor_DNA_WES: '10,5' }
		const pass = mayFilterByMaf(mafFilter_100, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '90,15', tumor_DNA_WES: '0,0' }
		const pass = mayFilterByMaf(mafFilter_100, m)
		t.equal(pass, true, 'Sample passes filter')
	}

	{
		const m = { dt: 1, class: 'M', tumor_DNA_WGS: '90,15', tumor_DNA_WES: '90,5' }
		const pass = mayFilterByMaf(mafFilter_100, m)
		t.equal(pass, false, 'Sample does not pass filter')
	}
})

test('mayFilterByMaf: total depth filter', t => {
	t.plan(4)
	// total depth >= 100
	t.equal(mayFilterByMaf(mafFilter_totalDepth, { dt: 1, class: 'M', tumor_DNA_WGS: '70,40' }), true, '110 passes')
	t.equal(
		mayFilterByMaf(mafFilter_totalDepth, { dt: 1, class: 'M', tumor_DNA_WGS: '70,20' }),
		false,
		'90 does not pass'
	)
	t.equal(
		mayFilterByMaf(mafFilter_totalDepth, { dt: 1, class: 'M', tumor_DNA_WGS: '70,30' }),
		true,
		'100 passes (inclusive)'
	)
	t.equal(mayFilterByMaf(mafFilter_totalDepth, { dt: 1, class: 'M' }), false, 'unannotated does not pass')
})

test('mayFilterByMaf: alt allele depth filter', t => {
	t.plan(3)
	// alt depth >= 20
	t.equal(mayFilterByMaf(mafFilter_altDepth, { dt: 1, class: 'M', tumor_DNA_WGS: '10,25' }), true, 'alt 25 passes')
	t.equal(
		mayFilterByMaf(mafFilter_altDepth, { dt: 1, class: 'M', tumor_DNA_WGS: '10,15' }),
		false,
		'alt 15 does not pass'
	)
	t.equal(mayFilterByMaf(mafFilter_altDepth, { dt: 1, class: 'M' }), false, 'unannotated does not pass')
})

test('mayFilterByMaf: value filter', t => {
	t.plan(13)
	const m = v => ({ dt: 1, class: 'M', tumor_AF: v })
	// a bcf sample column reaches the filter as the raw FORMAT string; a getter may stamp a number
	t.equal(mayFilterByMaf(mafFilter_value, m('0.35')), true, 'string value 0.35 passes')
	t.equal(mayFilterByMaf(mafFilter_value, m(0.35)), true, 'numeric value 0.35 passes')
	t.equal(mayFilterByMaf(mafFilter_value, m('0.1')), true, 'inclusive start 0.1 passes')
	t.equal(mayFilterByMaf(mafFilter_value, m('0.05')), false, '0.05 does not pass')
	t.equal(mayFilterByMaf(mafFilter_value, m('0.3,0.2')), false, 'multi-allelic list does not pass')
	t.equal(mayFilterByMaf(mafFilter_value, m('abc')), false, 'non-numeric value does not pass')
	t.equal(mayFilterByMaf(mafFilter_value, m('.')), false, 'missing-value marker does not pass')
	t.equal(mayFilterByMaf(mafFilter_value, { dt: 1, class: 'M' }), false, 'unannotated does not pass')

	// no 0-1 assumption: an integer field such as normal read depth filters on the same path
	const depth = structuredClone(mafFilter_value)
	depth.lst[0].tvs.term = {
		id: 'NormalDepth',
		name: 'Normal depth',
		isleaf: true,
		type: 'integer',
		mafFilterMode: 'value',
		min: 0
	}
	depth.lst[0].tvs.ranges = [{ start: 20, startinclusive: true, startunbounded: false, stopunbounded: true }]
	t.equal(mayFilterByMaf(depth, { dt: 1, class: 'M', NormalDepth: '42' }), true, 'integer value 42 passes depth >= 20')
	t.equal(mayFilterByMaf(depth, { dt: 1, class: 'M', NormalDepth: 7 }), false, 'integer value 7 does not pass')

	// minAllelicDepth has nothing to gate on for a value term and is ignored
	const gated = structuredClone(mafFilter_value)
	gated.lst[0].tvs.minAllelicDepth = 100
	t.equal(mayFilterByMaf(gated, m('0.35')), true, 'minAllelicDepth does not apply to a value term')

	// a negated tvs flips the range test but an unannotated sample still does not pass
	const negated = structuredClone(mafFilter_value)
	negated.lst[0].tvs.isnot = true
	t.equal(mayFilterByMaf(negated, m('0.05')), true, 'negated: 0.05 passes')
	t.equal(mayFilterByMaf(negated, { dt: 1, class: 'M' }), false, 'negated: unannotated does not pass')
})

test('mayFilterByMaf: FORMAT key resolution', t => {
	t.plan(5)
	const getFilter = (term, ranges) => ({
		type: 'tvslst',
		in: true,
		join: '',
		lst: [{ type: 'tvs', tvs: { term, ranges } }]
	})
	const atLeast = start => [{ start, startinclusive: true, stopunbounded: true }]
	// mafFormatKey names one key for a maf term whose id is not the key (mmrf, gdc)
	const byKey = getFilter(
		{ id: 'TumorMAF', type: 'float', mafFilterMode: 'maf', mafFormatKey: 'TumorAC' },
		atLeast(0.3)
	)
	t.equal(mayFilterByMaf(byKey, { dt: 1, class: 'M', TumorAC: '60,40' }), true, 'maf term reads m[mafFormatKey]')
	t.equal(
		mayFilterByMaf(byKey, { dt: 1, class: 'M', TumorMAF: '60,40' }),
		false,
		'maf term does not read m[term.id] when mafFormatKey is set'
	)
	// child_ids applies to depth terms too: the total is summed across the fields
	const summedDepth = getFilter(
		{
			id: 'tumor_DNA__totalDepth',
			type: 'integer',
			mafFilterMode: 'totalDepth',
			child_ids: ['tumor_DNA_WGS', 'tumor_DNA_WES']
		},
		atLeast(100)
	)
	t.equal(
		mayFilterByMaf(summedDepth, { dt: 1, class: 'M', tumor_DNA_WGS: '40,20', tumor_DNA_WES: '30,15' }),
		true,
		'total depth sums across child_ids (105 >= 100)'
	)
	t.equal(
		mayFilterByMaf(summedDepth, { dt: 1, class: 'M', tumor_DNA_WGS: '40,20' }),
		false,
		'one field alone falls short (60 < 100)'
	)
	// a value term reads mafFormatKey as well
	const valueByKey = getFilter(
		{ id: 'normal_depth', type: 'integer', mafFilterMode: 'value', mafFormatKey: 'NormalDepth' },
		atLeast(20)
	)
	t.equal(
		mayFilterByMaf(valueByKey, { dt: 1, class: 'M', NormalDepth: '42' }),
		true,
		'value term reads m[mafFormatKey]'
	)
})

test('mayFilterByMaf: unknown mafFilterMode throws', t => {
	t.plan(1)
	const bogus = structuredClone(mafFilter_value)
	bogus.lst[0].tvs.term.mafFilterMode = 'bogus'
	t.throws(
		() => mayFilterByMaf(bogus, { dt: 1, class: 'M', tumor_AF: '0.35' }),
		/unexpected mafFilterMode/,
		'throws before reading any data'
	)
})

test('mayFilterByMaf: AND combination of maf and alt depth', t => {
	t.plan(4)
	// maf > 0.1 AND alt depth >= 20
	t.equal(mayFilterByMaf(mafFilter_and, { dt: 1, class: 'M', tumor_DNA_WGS: '70,30' }), true, 'both pass')
	t.equal(mayFilterByMaf(mafFilter_and, { dt: 1, class: 'M', tumor_DNA_WGS: '10,15' }), false, 'only maf passes')
	t.equal(mayFilterByMaf(mafFilter_and, { dt: 1, class: 'M', tumor_DNA_WGS: '300,25' }), false, 'only alt depth passes')
	t.equal(mayFilterByMaf(mafFilter_and, { dt: 1, class: 'M', tumor_DNA_WGS: '300,5' }), false, 'neither passes')
})

test('mayFilterByMaf: OR combination of maf and alt depth', t => {
	t.plan(4)
	// maf > 0.1 OR alt depth >= 20
	t.equal(mayFilterByMaf(mafFilter_or, { dt: 1, class: 'M', tumor_DNA_WGS: '70,30' }), true, 'both pass')
	t.equal(mayFilterByMaf(mafFilter_or, { dt: 1, class: 'M', tumor_DNA_WGS: '10,15' }), true, 'only maf passes')
	t.equal(mayFilterByMaf(mafFilter_or, { dt: 1, class: 'M', tumor_DNA_WGS: '300,25' }), true, 'only alt depth passes')
	t.equal(mayFilterByMaf(mafFilter_or, { dt: 1, class: 'M', tumor_DNA_WGS: '300,5' }), false, 'neither passes')
})

test('mayValidateBcfMafFilter: validate and auto-populate depth terms', t => {
	t.plan(11)

	const format = {
		tumor_DNA_WGS: { ID: 'tumor_DNA_WGS', Number: 'R', Type: 'Integer', Description: 'Tumor DNA WGS' },
		GT: { ID: 'GT', Number: '1', Type: 'String', isGT: true }
	}
	const makeQ = () => ({
		byrange: { _tk: { format } },
		mafFilter: {
			opts: { joinWith: ['and', 'or'] },
			filter: { type: 'tvslst', join: '', in: true, lst: [] },
			terms: [
				{
					id: 'tumor_DNA_WGS',
					name: 'Tumor DNA WGS',
					parent_id: null,
					isleaf: true,
					type: 'float',
					mafFilterMode: 'maf'
				}
			]
		}
	})

	const q = makeQ()
	t.doesNotThrow(() => mayValidateBcfMafFilter(q), 'does not throw on valid filter')
	t.equal(q.mafFilter.terms.length, 3, 'appended exactly 2 depth terms (1 user term + 2 generated)')
	const generated = q.mafFilter.terms.filter(tm => tm.mafFormatKey) // only auto-generated depth terms carry it
	t.deepEqual(
		generated.map(tm => tm.mafFilterMode).sort(),
		['altDepth', 'totalDepth'],
		'generated totalDepth and altDepth terms'
	)
	t.ok(
		generated.every(tm => tm.mafFormatKey == 'tumor_DNA_WGS'),
		'generated terms reference the source FORMAT key, GT skipped'
	)

	// idempotency: a second call does not double-append
	mayValidateBcfMafFilter(q)
	t.equal(q.mafFilter.terms.length, 3, 'second call does not double-append')

	// missing FORMAT key throws
	const qBad = makeQ()
	qBad.mafFilter.terms[0].id = 'no_such_field'
	t.throws(() => mayValidateBcfMafFilter(qBad), /unknown FORMAT key/, 'throws on unknown FORMAT key')

	// no FORMAT anywhere (neither byrange._tk.format nor q.format) throws when mafFilter present
	const qNoFormat = makeQ()
	delete qNoFormat.byrange._tk.format
	t.throws(() => mayValidateBcfMafFilter(qNoFormat), /no FORMAT/, 'throws when format missing')

	// a dataset-configured depth term with a valid mafFormatKey passes validation
	const qDepth = makeQ()
	qDepth.mafFilter.terms.push({
		id: 'my_total_depth',
		name: 'my total depth',
		parent_id: null,
		isleaf: true,
		type: 'integer',
		mafFilterMode: 'totalDepth',
		mafFormatKey: 'tumor_DNA_WGS'
	})
	t.doesNotThrow(() => mayValidateBcfMafFilter(qDepth), 'configured depth term with valid mafFormatKey passes')

	// a configured depth term without mafFormatKey reads its own id, which must then be a FORMAT key
	const qNoKey = makeQ()
	qNoKey.mafFilter.terms.push({
		id: 'bad_depth',
		name: 'bad',
		parent_id: null,
		isleaf: true,
		type: 'integer',
		mafFilterMode: 'altDepth'
	})
	t.throws(
		() => mayValidateBcfMafFilter(qNoKey),
		/unknown FORMAT key "bad_depth"/,
		'configured depth term without mafFormatKey and a non-key id throws'
	)

	// a configured depth term with an unknown mafFormatKey throws
	const qBadKey = makeQ()
	qBadKey.mafFilter.terms.push({
		id: 'bad_depth',
		name: 'bad',
		parent_id: null,
		isleaf: true,
		type: 'integer',
		mafFilterMode: 'totalDepth',
		mafFormatKey: 'no_such_field'
	})
	t.throws(
		() => mayValidateBcfMafFilter(qBadKey),
		/unknown FORMAT key/,
		'configured depth term with unknown mafFormatKey throws'
	)

	// an unknown mafFilterMode throws
	const qBadMode = makeQ()
	qBadMode.mafFilter.terms[0].mafFilterMode = 'bogus'
	t.throws(() => mayValidateBcfMafFilter(qBadMode), /unknown mafFilterMode/, 'unknown mafFilterMode throws')
})

test('mayValidateBcfMafFilter: GDC-shaped q resolves FORMAT from q.format', t => {
	t.plan(7)
	// GDC has a byrange with no _tk.format; its FORMAT is on q.format. The `|| q.format` fallback in
	// mayValidateBcfMafFilter is the whole reason GDC MAF works — guard it so a cleanup can't silently
	// break GDC (validation would then throw /no FORMAT/ and take down the GDC snvindel query).
	// Description mirrors the gdc ds: display-only, the sample table draws a Number:'R' field as a MAF bar
	const format = { TumorAC: { ID: 'TumorAC', Number: 'R', Type: 'Integer', Description: 'Tumor MAF' } }
	const getQ = term => ({
		byrange: {},
		format,
		mafFilter: {
			opts: { joinWith: ['and', 'or'] },
			filter: { type: 'tvslst', join: '', in: true, lst: [] },
			terms: [term]
		}
	})

	// the shape the gdc ds uses: a derived maf term with its own id, reading the FORMAT key via mafFormatKey
	// (see dataset/gdc/index.ts; the tumor_DNA term of dataset/ash.hg38.ts sums two keys via child_ids instead)
	const q = getQ({
		id: 'TumorMAF',
		name: 'Tumor MAF',
		parent_id: null,
		isleaf: true,
		type: 'float',
		mafFilterMode: 'maf',
		mafFormatKey: 'TumorAC'
	})
	t.doesNotThrow(() => mayValidateBcfMafFilter(q), 'GDC-shaped q (format on q.format) passes validation')
	// the same term as saved before mafFormatKey applied to maf terms
	t.doesNotThrow(
		() =>
			mayValidateBcfMafFilter(
				getQ({
					id: 'TumorMAF',
					name: 'Tumor MAF',
					parent_id: null,
					isleaf: true,
					type: 'float',
					mafFilterMode: 'maf',
					child_ids: ['TumorAC']
				})
			),
		'a maf term reading one key via child_ids still validates'
	)
	t.equal(q.mafFilter.terms.length, 3, 'auto-populated totalDepth + altDepth terms from q.format')
	t.deepEqual(
		q.mafFilter.terms.slice(1).map(t => [t.id, t.name, t.mafFormatKey]),
		[
			['TumorAC__totalDepth', 'Tumor MAF total depth', 'TumorAC'],
			['TumorAC__altDepth', 'Tumor MAF alt depth', 'TumorAC']
		],
		'depth terms are named from the FORMAT Description and read the FORMAT key'
	)

	// legacy shape: a maf term whose id is itself the FORMAT key (no child_ids) must keep validating, as
	// saved sessions and older ds configs carry it
	t.doesNotThrow(
		() =>
			mayValidateBcfMafFilter(
				getQ({ id: 'TumorAC', name: 'Tumor MAF', parent_id: null, isleaf: true, type: 'float', mafFilterMode: 'maf' })
			),
		'maf term with id == FORMAT key still validates'
	)

	// a child_ids typo must fail at init, not silently drop every sample as "not annotated"
	t.throws(
		() =>
			mayValidateBcfMafFilter(
				getQ({
					id: 'TumorMAF',
					name: 'Tumor MAF',
					parent_id: null,
					isleaf: true,
					type: 'float',
					mafFilterMode: 'maf',
					child_ids: ['TumorAc']
				})
			),
		/unknown FORMAT key "TumorAc"/,
		'child_ids naming an unknown FORMAT key throws'
	)
	t.throws(
		() =>
			mayValidateBcfMafFilter(
				getQ({ id: 'TumorMaf', name: 'Tumor MAF', parent_id: null, isleaf: true, type: 'float', mafFilterMode: 'maf' })
			),
		/unknown FORMAT key "TumorMaf"/,
		'a term without child_ids whose id is not a FORMAT key throws'
	)
})

test('mayValidateBcfMafFilter: value term and single-value fields', t => {
	t.plan(10)
	const format = {
		tumor_AF: { ID: 'tumor_AF', Number: 'A', Type: 'Float', Description: 'Tumor allele fraction' },
		DP: { ID: 'DP', Number: '1', Type: 'Integer', Description: 'Read depth' },
		assay: { ID: 'assay', Number: '1', Type: 'String', Description: 'DNA assay' },
		tumor_DNA_WGS: { ID: 'tumor_DNA_WGS', Number: 'R', Type: 'Integer', Description: 'Tumor DNA WGS' },
		GT: { ID: 'GT', Number: '1', Type: 'String', isGT: true }
	}
	const getQ = term => ({
		byrange: { _tk: { format } },
		mafFilter: {
			opts: { joinWith: ['and', 'or'] },
			filter: { type: 'tvslst', join: '', in: true, lst: [] },
			terms: [term]
		}
	})
	const base = { name: 'Tumor allele fraction', parent_id: null, isleaf: true, type: 'float', mafFilterMode: 'maf' }

	const q = getQ({ ...base, id: 'tumor_AF', mafFilterMode: 'value' })
	t.doesNotThrow(() => mayValidateBcfMafFilter(q), 'value term on a Float field validates')

	// a declared term must state its mode; only a tvs saved before the mode was required may omit it
	t.throws(
		() => mayValidateBcfMafFilter(getQ({ ...base, id: 'tumor_AF', mafFilterMode: undefined })),
		/missing mafFilterMode/,
		'declared term without mafFilterMode throws'
	)
	t.deepEqual(
		q.mafFilter.terms.map(t => t.id),
		['tumor_AF', 'tumor_DNA_WGS__totalDepth', 'tumor_DNA_WGS__altDepth'],
		'depth terms are still generated from the Number=R field only'
	)

	// a fraction field declared as a count-based maf term must fail at init, not silently drop every
	// variant as "not annotated" once the filter runs
	t.throws(
		() => mayValidateBcfMafFilter(getQ({ ...base, id: 'tumor_AF' })),
		/single numeric value/,
		'maf term on a single-value Float field throws'
	)
	t.throws(
		() => mayValidateBcfMafFilter(getQ({ ...base, id: 'tumor_DNA', child_ids: ['tumor_DNA_WGS', 'DP'] })),
		/"DP" which holds a single numeric value/,
		'maf term summing a Number=1 Integer field throws'
	)
	t.doesNotThrow(
		() => mayValidateBcfMafFilter(getQ({ ...base, id: 'GT' })),
		'a Number=1 String field is not rejected, as it may carry the pair verbatim'
	)

	t.throws(
		() => mayValidateBcfMafFilter(getQ({ ...base, id: 'tumor_AF', mafFilterMode: 'value', child_ids: ['tumor_AF'] })),
		/cannot use child_ids/,
		'value term with child_ids throws'
	)
	t.throws(
		() => mayValidateBcfMafFilter(getQ({ ...base, id: 'tumor_DNA_WGS', mafFilterMode: 'value' })),
		/Number=R/,
		'value term on an allele count field throws'
	)
	t.doesNotThrow(
		() => mayValidateBcfMafFilter(getQ({ ...base, id: 'DP', type: 'integer', mafFilterMode: 'value' })),
		'value term on an Integer field validates (e.g. normal depth)'
	)
	t.throws(
		() => mayValidateBcfMafFilter(getQ({ ...base, id: 'assay', mafFilterMode: 'value' })),
		/Type=String/,
		'value term on a String field throws'
	)
})

test('mayFilterByMaf: a term with child ids never reads its own id as data', t => {
	t.plan(4)
	// the gdc maf term is id 'TumorMAF' with child_ids ['TumorAC']; the counts live on m.TumorAC. m must not be
	// expected to carry anything under the term id, and a stray value under the term id must not be read
	const getFilter = term => ({
		type: 'tvslst',
		join: '',
		in: true,
		lst: [{ type: 'tvs', tvs: { term, ranges: [{ start: 0.1, startinclusive: false, stopunbounded: true }] } }]
	})
	const term = { id: 'TumorMAF', name: 'Tumor MAF', type: 'float', mafFilterMode: 'maf', child_ids: ['TumorAC'] }
	t.equal(
		mayFilterByMaf(getFilter(term), { dt: 1, class: 'M', TumorAC: '42,39' }),
		true,
		'reads counts from the child id'
	)
	t.equal(mayFilterByMaf(getFilter(term), { dt: 1, class: 'M', TumorAC: '95,5' }), false, 'maf below cutoff fails')
	t.equal(
		mayFilterByMaf(getFilter(term), { dt: 1, class: 'M', TumorMAF: '42,39' }),
		false,
		'a value under the term id is not read; sample is not annotated for the child id and fails'
	)
	// legacy tvs saved before the derived term existed and before mafFilterMode was required: id is
	// the FORMAT key, no child_ids, no mode. the runtime keeps tolerating it and reads it as maf mode
	const legacy = { id: 'TumorAC', name: 'Tumor MAF', type: 'float' }
	t.equal(
		mayFilterByMaf(getFilter(legacy), { dt: 1, class: 'M', TumorAC: '42,39' }),
		true,
		'legacy id-as-key term without a mode falls back to maf mode and m[term.id]'
	)
})

test('toBreakpointPos: parses breakpoint positions', t => {
	t.plan(6)
	// positions of the svfusion byname file are strings and must become numbers, so that
	// a breakpoint of either file format can be compared against a range and tallied by
	// the same key
	t.equal(toBreakpointPos('130713016'), 130713016, 'numeric string converted to number')
	t.equal(toBreakpointPos(130713016), 130713016, 'number kept as is')
	// a breakpoint without position must stay undefined and not become 0, otherwise an
	// event lacking coordinates would appear to have one at the start of the chromosome
	t.equal(toBreakpointPos(''), undefined, 'empty string yields undefined')
	t.equal(toBreakpointPos(undefined), undefined, 'undefined yields undefined')
	t.equal(toBreakpointPos(null), undefined, 'null yields undefined')
	t.equal(toBreakpointPos('n/a'), undefined, 'non-numeric string yields undefined')
})

test('svfusionByNameGetter_file: breakpoint positions of the file', async t => {
	/* the byname file may lack a breakpoint position on either gene of an event. such a
	breakpoint must come out undefined, both on the event (read by getSelfBreakpoint) and
	on the pairlst point of the same gene (read by getPartnerBreakpoints), so that the
	event is reported as lacking a coordinate rather than placed at position 0 */
	const tmpdir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pp-svfusion-byname-'))
	try {
		const file = path.join(tmpdir, 'fusion.txt')
		const header = [
			'sample_name',
			'gene_a',
			'chr_a',
			'position_a',
			'strand_a',
			'gene_b',
			'chr_b',
			'position_b',
			'strand_b',
			'event_type',
			'origin'
		]
		const rows = [
			// queried gene is gene_a and has no position, the partner has one
			['sample1', 'BCR', 'chr22', '', '+', 'ABL1', 'chr9', '130713016', '+', 'fusion', 'somatic'],
			// both genes have a position
			['sample2', 'BCR', 'chr22', '23290100', '+', 'ABL1', 'chr9', '130713016', '+', 'fusion', 'somatic'],
			// queried gene is gene_b and has no position
			['sample3', 'ABL1', 'chr9', '130713016', '+', 'BCR', 'chr22', '', '+', 'fusion', 'somatic']
		]
		await fs.promises.writeFile(file, [header, ...rows].map(l => l.join('\t')).join('\n') + '\n')

		const ds = {
			queries: { svfusion: { byname: { file } } },
			// the file names samples, map each to the integer id of the term db
			cohort: { termdb: { q: { sampleName2id: name => Number(name.replace('sample', '')) } } }
		}
		const genome = { chrlookup: { CHR22: { name: 'chr22', len: 50818468 } } }
		const get = await svfusionByNameGetter_file(ds, genome)
		const events = await get({ rglst: [{ chr: 'chr22', start: 23180000, stop: 23320000, name: 'BCR' }] })

		t.equal(events.length, 3, 'an event is returned for each line')
		// events are keyed by their breakpoint on the queried gene, find each by its sample
		const bySample = new Map(events.map(e => [e.samples[0].sample_id, e]))

		const noSelfPos = bySample.get(1)
		t.equal(noSelfPos.pos, undefined, 'blank position of the queried gene yields no event position')
		t.equal(noSelfPos.pairlst[0].a.pos, undefined, 'and none on its pairlst point')
		t.equal(noSelfPos.pairlst[0].b.pos, 130713016, 'position of the partner gene is kept')

		const bothPos = bySample.get(2)
		t.equal(bothPos.pos, 23290100, 'position of the queried gene is converted to number')
		t.equal(bothPos.pairlst[0].a.pos, 23290100, 'and is the same on its pairlst point')

		// the queried gene is gene_b here, covering the other branch of the conversion
		const noSelfPosB = bySample.get(3)
		t.equal(noSelfPosB.pos, undefined, 'blank position yields none when the queried gene is gene_b')
		t.equal(noSelfPosB.pairlst[0].b.pos, undefined, 'and none on its pairlst point')

		/* the event position and the pairlst point of the queried gene are the same
		breakpoint, so must be derived the same way; a mismatch would let an event without a
		coordinate satisfy a breakpoint range */
		for (const e of events) {
			const self = e.pairlstIdx === 0 ? e.pairlst[0].a : e.pairlst[0].b
			t.equal(e.pos, self.pos, `event position agrees with its pairlst point (sample${e.samples[0].sample_id})`)
		}
	} finally {
		await fs.promises.rm(tmpdir, { recursive: true, force: true })
		t.end()
	}
})

const mafFilter = {
	type: 'tvslst',
	join: '',
	in: true,
	lst: [
		{
			type: 'tvs',
			tvs: {
				term: {
					id: 'tumor_DNA_WGS',
					name: 'Tumor DNA WGS',
					parent_id: null,
					isleaf: true,
					type: 'float',
					mafFilterMode: 'maf',
					default: true,
					min: 0,
					max: 1
				},
				ranges: [
					{
						start: 0.1,
						startinclusive: false,
						startunbounded: false,
						stopunbounded: true
					}
				],
				minAllelicDepth: 1
			}
		}
	]
}

const mafFilter_totalDepth = {
	type: 'tvslst',
	join: '',
	in: true,
	lst: [
		{
			type: 'tvs',
			tvs: {
				term: {
					id: 'tumor_DNA_WGS__totalDepth',
					name: 'Tumor DNA WGS total depth',
					parent_id: null,
					isleaf: true,
					type: 'integer',
					mafFilterMode: 'totalDepth',
					mafFormatKey: 'tumor_DNA_WGS',
					min: 0
				},
				ranges: [{ start: 100, startinclusive: true, startunbounded: false, stopunbounded: true }]
			}
		}
	]
}

const mafFilter_altDepth = {
	type: 'tvslst',
	join: '',
	in: true,
	lst: [
		{
			type: 'tvs',
			tvs: {
				term: {
					id: 'tumor_DNA_WGS__altDepth',
					name: 'Tumor DNA WGS alt depth',
					parent_id: null,
					isleaf: true,
					type: 'integer',
					mafFilterMode: 'altDepth',
					mafFormatKey: 'tumor_DNA_WGS',
					min: 0
				},
				ranges: [{ start: 20, startinclusive: true, startunbounded: false, stopunbounded: true }]
			}
		}
	]
}

// a precomputed allele fraction >= 0.1 read as-is (value mode), for a data source without allelic depth
const mafFilter_value = {
	type: 'tvslst',
	join: '',
	in: true,
	lst: [
		{
			type: 'tvs',
			tvs: {
				term: {
					id: 'tumor_AF',
					name: 'Tumor allele fraction',
					parent_id: null,
					isleaf: true,
					type: 'float',
					mafFilterMode: 'value',
					min: 0,
					max: 1
				},
				ranges: [{ start: 0.1, startinclusive: true, startunbounded: false, stopunbounded: true }]
			}
		}
	]
}

// maf > 0.1 combined with alt depth >= 20, used for AND/OR combination tests
const mafComboLst = [structuredClone(mafFilter.lst[0]), structuredClone(mafFilter_altDepth.lst[0])]
const mafFilter_and = { type: 'tvslst', join: 'and', in: true, lst: structuredClone(mafComboLst) }
const mafFilter_or = { type: 'tvslst', join: 'or', in: true, lst: structuredClone(mafComboLst) }

const mafFilter_childIds = {
	type: 'tvslst',
	join: '',
	in: true,
	lst: [
		{
			type: 'tvs',
			tvs: {
				term: {
					id: 'tumor_DNA',
					name: 'Tumor DNA',
					parent_id: null,
					child_ids: ['tumor_DNA_WGS', 'tumor_DNA_WES'],
					isleaf: true,
					type: 'float',
					mafFilterMode: 'maf',
					default: true,
					min: 0,
					max: 1
				},
				ranges: [
					{
						start: 0.1,
						startinclusive: false,
						startunbounded: false,
						stopunbounded: true
					}
				],
				minAllelicDepth: 1
			}
		}
	]
}

test('filterByItem: an mname entry is scoped to its queried region', t => {
	t.plan(5)
	/* two queried regions can carry the same amino acid change, and a values[] entry naming
	one must not match the other. .gene used to hold the entry's name, so a coordinate string
	scoped this by accident; a region entry does it explicitly now, see matchesGvQueryEntry() */
	const tal1 = { chr: 'chr1', start: 47213990, stop: 47318918 }
	const lmo2 = { chr: 'chr11', start: 33859000, stop: 33913000 }
	const inTal1 = { dt: 1, class: 'M', mname: 'R100C', region: tal1 }
	const inLmo2 = { dt: 1, class: 'M', mname: 'R100C', region: lmo2 }

	const scoped = region => ({
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [{ key: 'M', label: 'MISSENSE', value: 'M', mname: 'R100C', region }],
			genotype: 'variant',
			mcount: 'any'
		}
	})
	t.equal(filterByItem(scoped(tal1), [inTal1])[0], true, 'matches the change of the region it names')
	t.equal(filterByItem(scoped(tal1), [inLmo2])[0], false, 'does not match the same change of another region')
	t.equal(filterByItem(scoped(lmo2), [inLmo2])[0], true, 'and the other way round')

	// an entry naming no region stays unscoped, as a single-region term emits
	const unscoped = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			values: [{ key: 'M', label: 'MISSENSE', value: 'M', mname: 'R100C' }],
			genotype: 'variant',
			mcount: 'any'
		}
	}
	t.equal(filterByItem(unscoped, [inTal1])[0], true, 'an unscoped entry matches either region')
	t.equal(filterByItem(unscoped, [inLmo2])[0], true, 'an unscoped entry matches either region')
})

/* mayGetGeneVariantData() passes this to the snvindel getter as addReadDepth, so that a getter which must
fetch allele counts separately (gdc) does so only when a maf filter will read them. the gdc summary chart
showed no case for "KRAS missense with MAF>0.1" because the counts were never fetched */
test('groupsetUsesMafFilter: detects a maf filter in the active groupset', t => {
	t.plan(6)
	const term = { type: 'geneVariant', name: 'KRAS', groupsetting: { disabled: false } }
	const snvTvs = (extra = {}) => ({
		type: 'tvs',
		tvs: { term: { type: 'dtsnvindel', dt: 1 }, values: [{ key: 'M' }], genotype: 'variant', mcount: 'any', ...extra }
	})
	const mafTvs = () => snvTvs({ mafFilter })
	const groupset = (...items) => ({
		type: 'custom-groupset',
		customset: { groups: [{ name: 'a', type: 'filter', filter: { type: 'tvslst', in: true, join: '', lst: items } }] }
	})

	t.equal(
		groupsetUsesMafFilter({ term, q: { type: 'values' } }),
		false,
		'values mode has no groupset, so no maf filter'
	)
	t.equal(groupsetUsesMafFilter({ term, q: groupset(snvTvs()) }), false, 'groupset without maf filter')
	t.equal(groupsetUsesMafFilter({ term, q: groupset(mafTvs()) }), true, 'tvs with maf filter')
	t.equal(
		groupsetUsesMafFilter({ term, q: groupset(snvTvs(), { type: 'tvslst', in: true, join: 'and', lst: [mafTvs()] }) }),
		true,
		'maf filter inside a nested tvslst'
	)
	t.equal(
		groupsetUsesMafFilter({
			term,
			q: groupset(snvTvs({ mafFilter: { type: 'tvslst', in: true, join: '', lst: [] } }))
		}),
		false,
		'an empty maf filter (the ds default before the user sets a cutoff) does not count'
	)
	// second group carries the filter; every group is checked, not just the first
	const q = groupset(snvTvs())
	q.customset.groups.push({
		name: 'b',
		type: 'filter',
		filter: { type: 'tvslst', in: true, join: '', lst: [mafTvs()] }
	})
	t.equal(groupsetUsesMafFilter({ term, q }), true, 'maf filter in a later group')
})

test('tvsUsesMafFilter: a tvs carries a maf filter only when its lst[] has a cutoff', t => {
	t.plan(4)
	// this is what get_dtTerm() in termdb.filter.js asks before requesting allele counts for a
	// dt-term tvs of the cohort filter, which it applies itself rather than through a groupset
	t.equal(tvsUsesMafFilter({ mafFilter }), true, 'non-empty maf filter')
	t.equal(
		tvsUsesMafFilter({ mafFilter: { type: 'tvslst', in: true, join: '', lst: [] } }),
		false,
		'the empty ds default attached by the client does not count'
	)
	t.equal(tvsUsesMafFilter({ genotype: 'variant', values: [{ key: 'M' }] }), false, 'no maf filter')
	t.equal(tvsUsesMafFilter(undefined), false, 'tolerates a missing tvs')
})

/* the production path, end to end: mayGetGeneVariantData() -> getSnvindelByTerm() -> the ds's snvindel
getter, with the flag derived from the tw (or q) rather than supplied by hand. The ds is shaped like gdc
(ppgdc/active/dataset/gdc/index.ts): api-backed byisoform getter, no bcf, and a getter that only carries
the allele counts when asked, so a missing flag shows up as a maf filter that empties the mutant group */
test('mayGetGeneVariantData: requests read depth from the snvindel getter only when a maf filter applies', async t => {
	t.plan(8)
	const calls = [] // arg.addReadDepth of every getter call, in order
	const ds = {
		genomename: 'hg38',
		cohort: { termdb: {} },
		// same static options as the gdc ds; addReadDepth is per request and must not appear here
		mayGetGeneVariantDataParam: { gdcUseCaseuuid: true, postProcessDtFilter: true },
		queries: {
			snvindel: {
				byisoform: {
					get: async arg => {
						calls.push(arg.addReadDepth)
						const s = { sample_id: 'case-1' }
						// like the gdc getter: format values only when read depth was requested
						if (arg.addReadDepth) s.formatK2v = { TumorAC: '70,30', NormalDepth: 50 }
						return [{ dt: 1, class: 'M', mname: 'G12D', isoform: arg.isoform, pos: 25245350, samples: [s] }]
					}
				}
			}
		}
	}
	mayAdd_mayGetGeneVariantData(ds, null) // genome is not consulted: the gene entry carries its isoform

	const $id = 'kras'
	const gene = { kind: 'gene', id: 'KRAS', gene: 'KRAS', name: 'KRAS', type: 'geneVariant', isoform: 'ENST00000256078' }
	const term = { type: 'geneVariant', name: 'KRAS', genes: [gene], groupsetting: { disabled: false } }
	const dtTerm = { type: 'dtsnvindel', dt: 1 }
	const missense = extra => ({
		type: 'tvs',
		tvs: { term: dtTerm, values: [{ key: 'M' }], genotype: 'variant', mcount: 'any', ...extra }
	})
	const wildtype = { type: 'tvs', tvs: { term: dtTerm, values: [], genotype: 'wt' } }
	const groupset = mutantItem => ({
		type: 'custom-groupset',
		customset: {
			groups: [
				{ name: 'KRAS Missense', type: 'filter', filter: { type: 'tvslst', in: true, join: '', lst: [mutantItem] } },
				{ name: 'KRAS Wildtype', type: 'filter', filter: { type: 'tvslst', in: true, join: '', lst: [wildtype] } }
			]
		}
	})
	// the gdc maf term: derived id, counts read from the FORMAT key via mafFormatKey
	const mafTerm = { id: 'TumorMAF', name: 'Tumor MAF', type: 'float', mafFilterMode: 'maf', mafFormatKey: 'TumorAC' }
	const mafFilter = {
		type: 'tvslst',
		in: true,
		join: '',
		lst: [{ type: 'tvs', tvs: { term: mafTerm, ranges: [{ start: 0.1, startinclusive: false, stopunbounded: true }] } }]
	}

	// values mode: nothing filters by maf
	let results = await ds.mayGetGeneVariantData({ $id, term, q: { type: 'values' } }, {})
	t.equal(calls.at(-1), false, 'values mode does not request read depth')
	t.notOk('TumorAC' in results.get($id)['case-1'].values[0], 'no allele counts on the value')

	// groupset without a maf filter: still no read depth, sample is missense
	results = await ds.mayGetGeneVariantData({ $id, term, q: groupset(missense()) }, {})
	t.equal(calls.at(-1), false, 'groupset without maf filter does not request read depth')
	t.equal(results.get($id)['case-1'].key, 'KRAS Missense', 'sample assigned to the mutant group')

	// groupset with a maf filter, the request the gdc summary chart makes: read depth is requested,
	// the counts are flattened onto the value, and the maf filter passes on them
	results = await ds.mayGetGeneVariantData({ $id, term, q: groupset(missense({ mafFilter })) }, {})
	t.equal(calls.at(-1), true, 'groupset with maf filter requests read depth')
	t.equal(results.get($id)['case-1'].key, 'KRAS Missense', 'sample at maf 0.3 stays in the mutant group')
	t.equal(results.get($id)['case-1'].values[0].TumorAC, '70,30', 'allele counts travel on the value')

	// a caller that applies its own dt-term filter afterwards asks through q, see get_dtTerm()
	await ds.mayGetGeneVariantData({ $id, term, q: { type: 'values' } }, { addReadDepth: true })
	t.equal(calls.at(-1), true, 'q.addReadDepth requests read depth without a groupset')
})

/* a region names no gene, so its values carry the gene that each variant is annotated to apart
from .gene, which names the query entry and is absent for a region */
test('mayGetGeneVariantData: values of a region carry the annotated gene of the variant', async t => {
	t.plan(5)
	const ds = {
		genomename: 'hg38',
		cohort: { termdb: {} },
		queries: {
			snvindel: {
				byrange: {
					// like a bcf getter, where the csq picked for the variant names its gene
					get: async () => [
						{
							dt: 1,
							class: 'M',
							mname: 'A59T',
							gene: 'KRAS',
							isoform: 'NM_001369786',
							pos: 25227348,
							samples: [{ sample_id: 'case-1' }]
						}
					]
				}
			}
		}
	}
	mayAdd_mayGetGeneVariantData(ds, null) // genome is not consulted: both entries carry coordinates

	const coord = { chr: 'chr12', start: 25205245, stop: 25250936 }
	const name = 'chr12:25205246-25250936'
	const region = { kind: 'coord', id: name, name, type: 'geneVariant', ...coord }
	const regionTerm = { type: 'geneVariant', name, genes: [region], groupsetting: { disabled: false } }
	let results = await ds.mayGetGeneVariantData({ $id: 'r', term: regionTerm, q: { type: 'values' } }, {})
	let value = results.get('r')['case-1'].values[0]
	t.equal(value.annotatedGene, 'KRAS', 'a value of a region carries the annotated gene')
	t.notOk('gene' in value, 'a value of a region has no query entry gene')
	t.deepEqual(value.region, coord, 'a value of a region carries the region')

	const gene = { kind: 'gene', id: 'KRAS', gene: 'KRAS', name: 'KRAS', type: 'geneVariant', ...coord }
	const geneTerm = { type: 'geneVariant', name: 'KRAS', genes: [gene], groupsetting: { disabled: false } }
	results = await ds.mayGetGeneVariantData({ $id: 'g', term: geneTerm, q: { type: 'values' } }, {})
	value = results.get('g')['case-1'].values[0]
	t.equal(value.gene, 'KRAS', 'a value of a gene names the query entry gene')
	t.notOk('annotatedGene' in value, 'a value of a gene does not repeat it as the annotated gene')
})

/* byisoform needs an isoform, which a region has none of, so a region is queried by range even
where byisoform is offered, as gdc does (ppgdc/active/dataset/gdc/index.ts) */
test('mayGetGeneVariantData: a region is queried by snvindel.byrange over byisoform', async t => {
	t.plan(6)
	const calls = [] // [method, arg] of every getter call
	const mutation = arg => [
		{ dt: 1, class: 'M', mname: 'R132H', isoform: arg.isoform, pos: 208248388, samples: [{ sample_id: 'case-1' }] }
	]
	const ds = {
		genomename: 'hg38',
		cohort: { termdb: {} },
		queries: {
			snvindel: {
				byisoform: { get: async arg => (calls.push(['byisoform', arg]), mutation(arg)) },
				byrange: { get: async arg => (calls.push(['byrange', arg]), mutation(arg)) }
			}
		}
	}
	mayAdd_mayGetGeneVariantData(ds, null) // genome is not consulted: both entries carry what they are queried by

	const name = 'chr2:208248128-208248783'
	const coord = { chr: 'chr2', start: 208248127, stop: 208248783 }
	const region = { kind: 'coord', id: name, name, type: 'geneVariant', ...coord }
	const regionTerm = { type: 'geneVariant', name, genes: [region], groupsetting: { disabled: false } }
	const results = await ds.mayGetGeneVariantData({ $id: 'r', term: regionTerm, q: { type: 'values' } }, {})
	const [method, arg] = calls.at(-1)
	t.equal(method, 'byrange', 'a region is queried by range')
	t.deepEqual(
		{ chr: arg.rglst[0].chr, start: arg.rglst[0].start, stop: arg.rglst[0].stop },
		coord,
		'the range is the region'
	)
	t.notOk(arg.isoform, 'no isoform limits the query to one transcript')
	t.equal(results.get('r')['case-1'].values[0].mname, 'R132H', 'the variant of the region is returned')

	const gene = { kind: 'gene', id: 'IDH1', gene: 'IDH1', name: 'IDH1', type: 'geneVariant', isoform: 'ENST00000345146' }
	const geneTerm = { type: 'geneVariant', name: 'IDH1', genes: [gene], groupsetting: { disabled: false } }
	await ds.mayGetGeneVariantData({ $id: 'g', term: geneTerm, q: { type: 'values' } }, {})
	t.equal(calls.at(-1)[0], 'byisoform', 'a gene is still queried by its isoform')

	// a ds offering only byisoform cannot query a region, and says so rather than returning nothing
	delete ds.queries.snvindel.byrange
	try {
		await ds.mayGetGeneVariantData({ $id: 'r', term: regionTerm, q: { type: 'values' } }, {})
		t.fail('should throw for a region without byrange')
	} catch (e) {
		t.equal(e, 'SNV/indel cannot be queried by a region', 'throws for a region')
	}
})

/* a region is queried by svfusion.byrange alone, as in the mds3 track, see query_svfusion() in
mds3.load.js. Not at all when byname is present: byname matches events by the gene name of the
entry, which a region has none of, so a region would miss its events, see getGvQueryMethods() */
test('mayGetGeneVariantData: a region is queried by svfusion.byrange, only without byname', async t => {
	t.plan(7)
	const calls = [] // getter of every call
	const fusion = [
		{
			dt: 2,
			class: 'Fuserna',
			mname: 'BCR::ABL1',
			pairlst: [{ a: { name: 'BCR' }, b: { name: 'ABL1' } }],
			pairlstIdx: 0,
			samples: [{ sample_id: 'case-1' }]
		}
	]
	const ds = {
		genomename: 'hg38',
		cohort: { termdb: {} },
		queries: {
			svfusion: {
				dtLst: [2],
				byrange: { get: async () => (calls.push('byrange'), fusion) }
			}
		}
	}
	mayAdd_mayGetGeneVariantData(ds, null) // genome is not consulted: both entries carry coordinates

	const coord = { chr: 'chr22', start: 23180000, stop: 23320000 }
	const name = 'chr22:23180001-23320000'
	const region = { kind: 'coord', id: name, name, type: 'geneVariant', ...coord }
	const regionTerm = { type: 'geneVariant', name, genes: [region], groupsetting: { disabled: false } }
	const results = await ds.mayGetGeneVariantData({ $id: 'r', term: regionTerm, q: { type: 'values' } }, {})
	t.deepEqual(calls, ['byrange'], 'a region is queried by range')
	t.equal(results.get('r')['case-1'].values[0].mname, 'BCR::ABL1', 'the event of the region is returned')

	// with byname too, a region cannot be queried, and says so rather than returning what byrange finds
	ds.queries.svfusion.byname = { get: async () => (calls.push('byname'), []) }
	calls.length = 0
	try {
		await ds.mayGetGeneVariantData({ $id: 'r', term: regionTerm, q: { type: 'values' } }, {})
		t.fail('should throw for a region with byname')
	} catch (e) {
		t.equal(e, 'Fusion RNA cannot be queried by a region', 'throws for a region with byname')
		t.deepEqual(calls, [], 'does not query a region with byname')
	}

	const gene = { kind: 'gene', id: 'BCR', gene: 'BCR', name: 'BCR', type: 'geneVariant', ...coord }
	const geneTerm = { type: 'geneVariant', name: 'BCR', genes: [gene], groupsetting: { disabled: false } }
	await ds.mayGetGeneVariantData({ $id: 'g', term: geneTerm, q: { type: 'values' } }, {})
	t.deepEqual(calls, ['byrange', 'byname'], 'a gene is queried both by range and by name')

	// a ds offering only byname cannot query a region either
	delete ds.queries.svfusion.byrange
	calls.length = 0
	try {
		await ds.mayGetGeneVariantData({ $id: 'r', term: regionTerm, q: { type: 'values' } }, {})
		t.fail('should throw for a region without byrange')
	} catch (e) {
		t.equal(e, 'Fusion RNA cannot be queried by a region', 'throws for a region without byrange')
		t.deepEqual(calls, [], 'does not query by name')
	}
})

/* a gdc-like ds (ppgdc/active/dataset/gdc/index.ts) queries cnv of a geneVariant term by gene-level
geneCnv, which takes no region. A region skips cnv, rather than querying it and then marking every
sample assayed for cnv as wildtype, while the other dts are still queried */
test('mayGetGeneVariantData: a region skips a dt whose query takes no region', async t => {
	t.plan(6)
	const calls = [] // getter of every call
	const ds = {
		genomename: 'hg38',
		cohort: { termdb: {} },
		assayAvailability: {
			byDt: {
				4: { yesSamples: new Set(['case-1', 'case-2']), noSamples: new Set() }
			}
		},
		queries: {
			snvindel: {
				byrange: {
					get: async () => (
						calls.push('snvindel'),
						[{ dt: 1, class: 'M', mname: 'R132H', pos: 208248388, samples: [{ sample_id: 'case-1' }] }]
					)
				}
			},
			cnv: { get: async () => (calls.push('cnv'), { cnvs: [] }) },
			geneCnv: {
				bygene: {
					get: async () => (calls.push('geneCnv'), [{ dt: 4, class: 'CNV_amp', samples: [{ sample_id: 'case-2' }] }])
				}
			}
		}
	}
	mayAdd_mayGetGeneVariantData(ds, null) // genome is not consulted: both entries carry coordinates

	const coord = { chr: 'chr2', start: 208236000, stop: 208267000 }
	const name = 'chr2:208236001-208267000'
	const region = { kind: 'coord', id: name, name, type: 'geneVariant', ...coord }
	const regionTerm = { type: 'geneVariant', name, genes: [region], groupsetting: { disabled: false } }
	const results = await ds.mayGetGeneVariantData({ $id: 'r', term: regionTerm, q: { type: 'values' } }, {})
	const data = results.get('r')
	t.deepEqual(calls, ['snvindel'], 'a region is queried by snvindel alone')
	t.deepEqual(
		data['case-1'].values.map(v => v.dt),
		[1],
		'the variant of the region is returned, without a cnv status'
	)
	t.notOk(data['case-2'], 'a sample assayed for cnv is not marked wildtype for the region')

	calls.length = 0
	const gene = { kind: 'gene', id: 'IDH1', gene: 'IDH1', name: 'IDH1', type: 'geneVariant', ...coord }
	const geneTerm = { type: 'geneVariant', name: 'IDH1', genes: [gene], groupsetting: { disabled: false } }
	const geneResults = await ds.mayGetGeneVariantData({ $id: 'g', term: geneTerm, q: { type: 'values' } }, {})
	t.deepEqual(calls, ['snvindel', 'geneCnv'], 'a gene is queried by snvindel and geneCnv')
	t.equal(geneResults.get('g')['case-2'].values[0].class, 'CNV_amp', 'the gene-level cnv of the gene is returned')

	// a region over cnv alone has nothing to be queried by
	calls.length = 0
	try {
		await ds.mayGetGeneVariantData({ $id: 'r', term: regionTerm, q: { type: 'values', dtLst: [4] } }, {})
		t.fail('should throw for a region over cnv alone')
	} catch (e) {
		t.equal(e, 'CNV cannot be queried by a region', 'throws for a region over cnv alone')
	}
})

/* q.forTrack: a track draws the variants of each sample by their positions, see TrackQ in
shared/types/src/terms/geneVariant.ts */
test('mayGetGeneVariantData: values for a track', async t => {
	const svCalls = [] // getter of every svfusion call
	const cnvMsg = 'max number of cnv reached'
	const ds = {
		genomename: 'hg38',
		cohort: { termdb: {} },
		assayAvailability: {
			byDt: { 1: { yesSamples: new Set(['case-1', 'case-wt']), noSamples: new Set(['case-blank']) } }
		},
		queries: {
			snvindel: {
				byrange: {
					get: async () => [
						{ dt: 1, class: 'M', mname: 'G12D', pos: 150, ssm_id: 'snv-id', samples: [{ sample_id: 'case-1' }] }
					]
				}
			},
			svfusion: {
				dtLst: [5],
				byrange: {
					get: async () => (
						svCalls.push('byrange'),
						[{ dt: 5, class: 'SV', mname: 'X', pos: 160, ssm_id: 'sv-id', samples: [{ sample_id: 'case-2' }] }]
					)
				},
				byname: { get: async () => (svCalls.push('byname'), []) }
			},
			cnv: {
				get: async () => ({
					cnvs: [
						{ dt: 4, class: 'CNV_amp', start: 110, stop: 190, ssm_id: 'cnv-id', samples: [{ sample_id: 'case-1' }] }
					],
					cnvMsg
				})
			}
		}
	}
	mayAdd_mayGetGeneVariantData(ds, null) // genome is not consulted: the entries carry coordinates

	const makeTerm = (...starts) => ({
		type: 'geneVariant',
		name: 'regions',
		genes: starts.map(start => {
			const name = `chr1:${start + 1}-${start + 100}`
			return { kind: 'coord', id: name, name, type: 'geneVariant', chr: 'chr1', start, stop: start + 100 }
		}),
		groupsetting: { disabled: false }
	})

	{
		const alerts = []
		const tw = { $id: 'r', term: makeTerm(100), q: { type: 'values', forTrack: true } }
		const data = (await ds.mayGetGeneVariantData(tw, {}, alerts)).get('r')
		t.deepEqual(Object.keys(data).sort(), ['case-1', 'case-2'], 'only samples with a variant are returned')
		t.deepEqual(
			data['case-1'].values.map(v => v.ssm_id),
			['snv-id', 'cnv-id'],
			'a value has the ssm_id of its variant, and a sample has no status of a dt without a variant'
		)
		t.deepEqual(svCalls, ['byrange'], 'sv of a region is queried by range alone, although byname is present')
		t.equal(data['case-2'].values[0].ssm_id, 'sv-id', 'the sv of the region is returned')
		t.deepEqual(alerts, [cnvMsg], 'the message of the cnv getter is reported')
	}
	{
		const alerts = []
		const tw = { $id: 'r', term: makeTerm(100, 300), q: { type: 'values', forTrack: true } }
		await ds.mayGetGeneVariantData(tw, {}, alerts)
		t.deepEqual(alerts, [cnvMsg], 'the same message of two regions is reported once')
	}

	svCalls.length = 0
	{
		const alerts = []
		const tw = { $id: 'r', term: makeTerm(100), q: { type: 'values' } }
		const data = (await ds.mayGetGeneVariantData(tw, {}, alerts)).get('r')
		t.deepEqual(
			Object.keys(data).sort(),
			['case-1', 'case-blank', 'case-wt'],
			'without forTrack, assayed samples have a status'
		)
		t.notOk(
			Object.values(data).some(d => d.values.some(v => 'ssm_id' in v)),
			'without forTrack, a value has no ssm_id'
		)
		t.deepEqual(svCalls, [], 'without forTrack, sv of a region is not queried when byname is present')
		t.deepEqual(alerts, [], 'without forTrack, no message is reported')
	}
	{
		// a groupset may have a wildtype group, which needs the status of the assayed samples
		const wildtype = { type: 'tvs', tvs: { term: { type: 'dtsnvindel', dt: 1 }, values: [], genotype: 'wt' } }
		const filter = { type: 'tvslst', in: true, join: '', lst: [wildtype] }
		const customset = { groups: [{ name: 'Wildtype', type: 'filter', filter }] }
		const tw = { $id: 'r', term: makeTerm(100), q: { type: 'custom-groupset', customset, forTrack: true } }
		const data = (await ds.mayGetGeneVariantData(tw, {})).get('r')
		t.deepEqual(Object.keys(data), ['case-wt'], 'forTrack has no effect on a groupset')
	}
	{
		// format values to hide are passed to the getter of each data type
		const filters = {}
		const { snvindel, svfusion, cnv } = ds.queries
		snvindel.format = { origin: {} }
		for (const [k, query] of Object.entries({ snvindel: snvindel.byrange, svfusion: svfusion.byrange, cnv })) {
			const get = query.get
			query.get = async arg => {
				filters[k] = arg.formatFilter
				return await get(arg)
			}
		}
		const run = q => ds.mayGetGeneVariantData({ $id: 'r', term: makeTerm(100), q: { type: 'values', ...q } }, {})
		const hidden = { origin: new Set(['germline']) }
		await run({ forTrack: true, formatFilter: { origin: ['germline'] } })
		t.deepEqual(filters, { snvindel: hidden, svfusion: hidden, cnv: hidden }, 'formatFilter is used by all getters')
		await run({ forTrack: true })
		t.deepEqual(Object.values(filters), [undefined, undefined, undefined], 'no formatFilter is used by default')
		await run({ formatFilter: { origin: ['germline'] } })
		t.equal(filters.snvindel, undefined, 'without forTrack, formatFilter is not used')
		try {
			await run({ forTrack: true, formatFilter: { unknown: ['x'] } })
			t.fail('should throw for an unknown format field')
		} catch (e) {
			t.equal(e, 'invalid format key from formatFilter', 'throws for an unknown format field')
		}
	}
	t.end()
})

test('mayGetGeneVariantData: ungrouped term returns every origin', async t => {
	t.plan(3)
	const ds = {
		genomename: 'hg38',
		cohort: { termdb: {} },
		assayAvailability: {
			byDt: {
				1: {
					byOrigin: {
						somatic: { yesSamples: new Set(), noSamples: new Set() },
						germline: { yesSamples: new Set(), noSamples: new Set() }
					}
				}
			}
		},
		queries: {
			snvindel: {
				byisoform: {
					get: async arg => [
						{
							dt: 1,
							class: 'M',
							mname: 'G12D',
							isoform: arg.isoform,
							pos: 25245350,
							samples: [
								{ sample_id: 'somatic-case', formatK2v: { origin: 'somatic' } },
								{ sample_id: 'germline-case', formatK2v: { origin: 'germline' } }
							]
						}
					]
				}
			}
		}
	}
	mayAdd_mayGetGeneVariantData(ds, null)

	const gene = {
		kind: 'gene',
		id: 'KRAS',
		gene: 'KRAS',
		name: 'KRAS',
		type: 'geneVariant',
		isoform: 'ENST00000256078'
	}
	const term = {
		type: 'geneVariant',
		name: 'KRAS',
		genes: [gene],
		groupsetting: { disabled: false }
	}
	/* an ungrouped term has no tvs to carry an origin selection, so it is not narrowed by
	origin at all. A groupset narrows per tvs instead, see filterByItem() */
	const results = await ds.mayGetGeneVariantData({ $id: 'kras', term, q: { type: 'values' } }, {})
	const data = results.get('kras')

	t.equal(Object.hasOwn(data, 'somatic-case'), true, 'should keep somatic values')
	t.equal(Object.hasOwn(data, 'germline-case'), true, 'should keep germline values')
	t.equal(data['germline-case'].values[0].origin, 'germline', 'should preserve the origin annotation')
})

/* one groupset whose groups differ by origin, which is what per-tvs origins exist for: the
selection cannot be a single term-wide list, since each group needs its own */
test('mayGetGeneVariantData: groupset groups filter by their own tvs origins', async t => {
	t.plan(4)
	const ds = getOriginSplitDs()
	mayAdd_mayGetGeneVariantData(ds, null)

	const dtTerm = { id: 'snvindel', type: 'dtsnvindel', dt: 1, name: 'SNV/indel' }
	const group = (name, origins) => ({
		name,
		type: 'filter',
		filter: {
			type: 'tvslst',
			in: true,
			join: '',
			lst: [
				{
					type: 'tvs',
					tvs: {
						term: dtTerm,
						origins,
						values: [{ key: 'M', label: 'MISSENSE', value: 'M' }],
						genotype: 'variant',
						mcount: 'any'
					}
				}
			]
		}
	})
	const term = { type: 'geneVariant', name: 'KRAS', genes: [getKrasGene()], groupsetting: { disabled: false } }
	const q = {
		type: 'custom-groupset',
		customset: { groups: [group('germline grp', ['germline']), group('somatic grp', ['somatic'])] }
	}
	const results = await ds.mayGetGeneVariantData({ $id: 'kras', term, q }, {})
	const data = results.get('kras')

	t.equal(data['germline-case'].key, 'germline grp', 'germline sample lands in the germline group')
	t.equal(data['somatic-case'].key, 'somatic grp', 'somatic sample lands in the somatic group')
	t.equal(
		data['germline-case'].values.every(v => v.origin == 'germline'),
		true,
		'germline group keeps only germline values'
	)
	t.equal(
		data['somatic-case'].values.every(v => v.origin == 'somatic'),
		true,
		'somatic group keeps only somatic values'
	)
})

/* an unknown origin is not rejected: it simply matches no value, so the group comes back
empty. The dataset config is not reachable where the origin is applied, see filterByItem() */
test('mayGetGeneVariantData: an unknown tvs origin matches no sample', async t => {
	t.plan(1)
	const ds = getOriginSplitDs()
	mayAdd_mayGetGeneVariantData(ds, null)

	const term = { type: 'geneVariant', name: 'KRAS', genes: [getKrasGene()], groupsetting: { disabled: false } }
	const results = await ds.mayGetGeneVariantData({ $id: 'kras', term, q: getOriginGroupsetQ(['relapse']) }, {})
	t.deepEqual(Object.keys(results.get('kras')), [], 'should assign no sample to the group')
})

/* filtering by origin on a dt whose values carry none would silently drop every value, so
it fails where the origin is applied instead */
test('filterByItem: rejects a tvs origin on a dt that is not origin-split', t => {
	t.plan(9)
	const filter = {
		type: 'tvs',
		tvs: {
			term: { dt: 1, type: 'dtsnvindel' },
			origins: ['germline'],
			values: [{ key: 'M', label: 'MISSENSE', value: 'M' }],
			genotype: 'variant',
			mcount: 'any'
		}
	}
	for (const value of [
		{ dt: 1, class: 'M', mname: 'G12D' },
		{ dt: 1, class: 'M', origin: null },
		{ dt: 1, class: 'M', origin: '' },
		{ dt: 1, class: 'WT' },
		{ dt: 1, class: 'Blank' }
	]) {
		t.throws(
			() => filterByItem(filter, [value]),
			/dt 1 values carry no origin to filter by/,
			'should name the dt when a value has no origin'
		)
	}
	t.deepEqual(filterByItem(filter, []), [false, false], 'an empty sample remains untested')
	t.deepEqual(
		filterByItem(filter, [{ dt: 4, class: 'CNV_amp' }]),
		[false, false],
		'values of another dt do not require an origin'
	)
	const value = { dt: 1, class: 'M', mname: 'G12D' }
	t.deepEqual(
		filterByItem({ ...filter, tvs: { ...filter.tvs, origins: [] } }, [value]),
		[true, true],
		'an empty origin selection does not require an origin'
	)
	const { origins, ...tvs } = filter.tvs
	t.deepEqual(
		filterByItem({ ...filter, tvs }, [value]),
		[true, true],
		'an unrestricted filter does not require an origin'
	)
})

test('plotSampleGenomeQuantification: bounds devicePixelRatio', t => {
	t.throws(
		() => plotSampleGenomeQuantification('/nonexistent', {}, { min: 0, max: 1 }, 999),
		/devicePixelRatio out of bound/,
		'rejects an oversized devicePixelRatio before rendering'
	)
	t.throws(
		() => plotSampleGenomeQuantification('/nonexistent', {}, { min: 0, max: 1 }, 0),
		/devicePixelRatio out of bound/,
		'rejects a devicePixelRatio of 0'
	)
	t.throws(
		() => plotSampleGenomeQuantification('/nonexistent', {}, { min: 0, max: 1 }, 'a'),
		/devicePixelRatio out of bound/,
		'rejects a devicePixelRatio that is not a number'
	)
	t.end()
})

// a custom groupset of one group, filtering the snvindel dt by the given origins
function getOriginGroupsetQ(origins) {
	return {
		type: 'custom-groupset',
		customset: {
			groups: [
				{
					name: 'grp',
					type: 'filter',
					filter: {
						type: 'tvslst',
						in: true,
						join: '',
						lst: [
							{
								type: 'tvs',
								tvs: {
									term: { id: 'snvindel', type: 'dtsnvindel', dt: 1, name: 'SNV/indel' },
									origins,
									values: [{ key: 'M', label: 'MISSENSE', value: 'M' }],
									genotype: 'variant'
								}
							}
						]
					}
				}
			]
		}
	}
}

function getKrasGene() {
	return { kind: 'gene', id: 'KRAS', gene: 'KRAS', name: 'KRAS', type: 'geneVariant', isoform: 'ENST00000256078' }
}

// a ds whose snvindel dt is split into somatic and germline, with one sample of each
function getOriginSplitDs() {
	return {
		genomename: 'hg38',
		cohort: { termdb: {} },
		assayAvailability: {
			byDt: {
				1: {
					byOrigin: {
						somatic: { yesSamples: new Set(), noSamples: new Set() },
						germline: { yesSamples: new Set(), noSamples: new Set() }
					}
				}
			}
		},
		queries: {
			snvindel: {
				byisoform: {
					get: async arg => [
						{
							dt: 1,
							class: 'M',
							mname: 'G12D',
							isoform: arg.isoform,
							pos: 25245350,
							samples: [
								{ sample_id: 'somatic-case', formatK2v: { origin: 'somatic' } },
								{ sample_id: 'germline-case', formatK2v: { origin: 'germline' } }
							]
						}
					]
				}
			}
		}
	}
}

test('validate_termdb: a ds that rebuilds its dictionary keeps what the server derives from a build', async t => {
	if (!authApi) {
		// getSupportedChartTypes() reads the auth info of a request
		const app = { doNotFreezeAuthApi: true, get() {}, post() {}, all() {}, use() {} }
		await getAuthApi(app, {}, {}, true)
	}
	const req = { query: { dslabel: 'ds', embedder: 'localhost' } }

	// like the gdc dictionary build: each build sets a new q{} and new term type counts
	const builds = [
		{ counts: { categorical: 2, survival: 1 }, survivalTerms: [{ id: 'os', name: 'OS', type: 'survival' }] },
		{ counts: { categorical: 2, float: 3 }, survivalTerms: [] }
	]
	const buildArgs = []
	const ds = {
		commonCharts: {
			hasNumeric: ({ cohortTermTypes }) => cohortTermTypes.numeric > 0,
			hasSurvival: ({ cohortTermTypes }) => cohortTermTypes.survival > 0
		},
		cohort: {
			termdb: {
				dictionary: {
					async build(...args) {
						buildArgs.push({ self: this, args })
						const { counts, survivalTerms } = builds[buildArgs.length - 1]
						ds.cohort.termdb.termtypeByCohort = { '': counts }
						ds.cohort.termdb.q = { getTermsByTermType: type => (type == 'survival' ? survivalTerms : []) }
						return buildArgs.length
					}
				}
			}
		}
	}
	const tdb = ds.cohort.termdb

	await validate_termdb(ds)
	t.deepEqual(tdb.q.getSupportedChartTypes(req), { '': ['hasSurvival'] }, 'should set the chart types at launch')
	t.deepEqual(
		tdb.loneTermByType,
		{ '': { survival: builds[0].survivalTerms[0] } },
		'should set the lone term at launch'
	)

	const q1 = tdb.q
	const result = await tdb.dictionary.build(ds)
	t.equal(buildArgs.length, 2, 'should run the build of the ds once for each call')
	t.equal(result, 2, 'should return what the build of the ds returns')
	t.equal(buildArgs[1].self, tdb.dictionary, 'should call the build of the ds as a method of dictionary{}')
	t.deepEqual(buildArgs[1].args, [ds], 'should pass the arguments to the build of the ds')
	t.notEqual(tdb.q, q1, 'the second build replaced q{}')
	t.deepEqual(
		tdb.q.getSupportedChartTypes(req),
		{ '': ['hasNumeric'] },
		'should set the chart types on the new q{}, from the new term type counts'
	)
	t.deepEqual(
		tdb.termtypeByCohort,
		{ '': { numeric: 3, categorical: 2, float: 3 } },
		'should add .numeric to the new term type counts'
	)
	t.ok(Object.isFrozen(tdb.termtypeByCohort), 'should freeze the new term type counts')
	t.equal(tdb.loneTermByType, undefined, 'should remove the lone term that the new dictionary does not have')
	t.end()
})
