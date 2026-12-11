import tape from 'tape'
import path from 'path'
import { fileURLToPath } from 'url'
import { dtsnvindel, dtcnv, dtfusionrna, dtsv } from '#shared'
import { compileKb, getGeneLookup, parseIndex, readKbFiles } from '../kb.ts'
import type { GeneLoc, GeneLookup } from '../kb.ts'
import { parseKbText } from '../kbFormat.ts'
import { rankEvents } from '../rank.ts'
import { kbText, match } from './fixture.ts'

/*
Tests:
	the kb files of server/genome/driverKb parse, with a license for each source
	the enhancer rules have the coordinates of each build
	the causes of hypermutation: MMR, POL and MBD4, of tier 1 rules of the kb files, POL of residue rules
	compileKb() of the kb files without a gene db keeps the rules that match by name
	the kb files tag the drivers of multiple myeloma: the immunoglobulin translocations by the names of a fusion and
		by the breakpoints of an sv, within the window of each gene, not a fusion of IGH and another gene; the
		homozygous deletions and the mutations of its tumor suppressor genes
	parseIndex() rejects an invalid locus, cnv calls and a rule id of a cause of hypermutation
	parseKbText() rejects invalid files and rows
*/

const indexFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../genome/driverKb/index.json')

tape('\n', test => {
	test.comment('-***- driverRank kb file specs -***-')
	test.end()
})

tape('the kb files of server/genome/driverKb', test => {
	const input = readKbFiles(indexFile, 'hg38')
	test.deepEqual(
		input.sources.map(s => s.id),
		['hotspots', 'civic', 'curated'],
		'should read the sources in the order of index.json'
	)
	for (const s of input.sources) test.ok(s.license, `source ${s.id} should have a license`)
	test.equal(input.sources[0].license, 'ODbL-1.0', 'the Cancer Hotspots file should be under the ODbL')
	test.ok(input.sources[0].attribution, 'the Cancer Hotspots file should give its attribution')
	test.ok(input.rows.length > 2000, `should have the rules of every file (${input.rows.length})`)
	test.equal(new Set(input.rows.map(r => r.id)).size, input.rows.length, 'rule ids should be unique across the files')
	test.match(input.version, /^[0-9a-f]{12}$/, 'should have a version hash')
	test.deepEqual(
		input.rows.find(r => r.id == 'curated:MYC-N-Me')?.regions,
		{
			hg19: { chr: 'chr8', start: 130180065, stop: 130180972 },
			hg38: { chr: 'chr8', start: 129167819, stop: 129168726 }
		},
		'should have the hg19 and hg38 coordinates of N-Me'
	)
	test.equal(input.build, 'hg38', 'should have the build')
	const causes = input.match.hypermutated.causes || []
	test.deepEqual(
		causes.map(c => `${c.label} ${c.onlyHypermutated}`),
		['MMR true', 'POL false', 'MBD4 true'],
		'should have the causes of hypermutation, MMR and MBD4 only in a hypermutated sample'
	)
	const idsOf = (label: string) => causes.find(c => c.label == label)?.ruleIds || []
	for (const id of ['curated:PMS2-trunc', 'curated:EPCAM-del'])
		test.ok(idsOf('MMR').includes(id), `MMR should have ${id}`)
	for (const id of ['hotspots:POLE:P286', 'curated:POLE-S297', 'curated:POLD1-S478'])
		test.ok(idsOf('POL').includes(id), `POL should have ${id}`)
	const byId = new Map(input.rows.map(r => [r.id, r]))
	test.deepEqual(
		causes.flatMap(c => c.ruleIds).filter(id => byId.get(id)?.tier != 1),
		[],
		'each rule of a cause of hypermutation should be a tier 1 rule, as the tier 2 snvindel rules do not count there'
	)
	test.deepEqual(
		idsOf('POL').filter(id => byId.get(id)?.kind != 'snv'),
		[],
		'POL should have residue rules only, not a rule of any change of the gene'
	)

	const kb = compileKb(input, getGeneLookup(null))
	test.ok(kb.snv.get('KRAS')?.get(12), 'should index the KRAS G12 hotspot')
	test.ok(kb.fusionPair.get('BCR::ABL1'), 'should index BCR::ABL1')
	test.ok(kb.skipped.length > 0, 'without a gene db, should leave out the rules that match by coordinates')
	test.deepEqual(
		kb.skipped.filter(s => s.includes('cause of hypermutation')),
		[],
		'each rule id of a cause of hypermutation should be a rule of the kb files'
	)
	test.end()
})

tape('the kb files tag the drivers of multiple myeloma', test => {
	// hg38 coordinates of the genes of the events, and of the first and last genes of the IGH and IGL loci
	const loc = (name: string, chr: string, start: number, stop: number): GeneLoc => ({
		name,
		isoform: name,
		chr,
		start,
		stop,
		exons: []
	})
	const genes: { [name: string]: GeneLoc } = Object.fromEntries(
		[
			loc('IGHA2', 'chr14', 105583730, 105588395),
			loc('IGHV7-81', 'chr14', 106875071, 106879812),
			loc('IGLV4-69', 'chr22', 22026075, 22026600),
			loc('IGLC7', 'chr22', 22922600, 22923034),
			loc('FGFR3', 'chr4', 1793292, 1808867),
			loc('NSD2', 'chr4', 1871392, 1982192),
			loc('MYEOV', 'chr11', 69294154, 69297287),
			loc('CCND1', 'chr11', 69641155, 69654474),
			loc('MAF', 'chr16', 79593837, 79600737),
			loc('MAFA', 'chr8', 143428063, 143430732),
			loc('MYC', 'chr8', 127736230, 127742951),
			loc('TRAF3', 'chr14', 102777475, 102911500),
			loc('TENT5C', 'chr1', 117606047, 117628389),
			loc('DIS3', 'chr13', 72752168, 72781900),
			loc('B2M', 'chr15', 44711516, 44718145)
		].map(g => [g.name, g])
	)
	const lookup: GeneLookup = {
		canonicalName: name => (genes[name.toUpperCase()] ? name.toUpperCase() : null),
		aliasToName: alias => (alias == 'FAM46C' ? 'TENT5C' : null),
		gene: name => genes[name] || null,
		isoform: () => null,
		genesMatching: pattern => Object.values(genes).filter(g => pattern.test(g.name))
	}
	const kb = compileKb(readKbFiles(indexFile, 'hg38'), lookup)
	const tagOf = (m: any) => rankEvents([m], kb, { cnvType: 'log2ratio' }).tags[0]
	const fusion = (geneA: string, geneB: string) => tagOf({ dt: dtfusionrna, geneA, geneB })
	const sv = (chrA: string, posA: number, chrB: string, posB: number) => tagOf({ dt: dtsv, chrA, posA, chrB, posB })
	const igh = ['chr14', 105860000] as const

	const nsd2 = fusion('IGH', 'NSD2')
	test.deepEqual(nsd2?.ruleIds, ['curated:IGH-NSD2'], 'an IGH::NSD2 fusion should match the rule of t(4;14)')
	test.equal(nsd2?.tier, 1, 'IGH::NSD2 should be tier 1')
	test.deepEqual(nsd2?.genes, ['IGH', 'NSD2'], 'should name IGH and NSD2')
	const between = sv(...igh, 'chr4', 1850000)
	test.deepEqual(
		between?.ruleIds,
		['curated:IGH-NSD2'],
		'breakpoints in IGH and between FGFR3 and NSD2 should match IGH::NSD2 alone'
	)
	test.deepEqual(between?.genes, ['IGH', 'NSD2'], 'should name NSD2, not FGFR3, for breakpoints between them')
	test.equal(sv(...igh, 'chr4', 2300000), null, 'a breakpoint 318 kb from NSD2 should not match')
	test.deepEqual(fusion('FGFR3', 'IGHM')?.ruleIds, ['curated:IGH-FGFR3'], 'a fusion of FGFR3 and a gene of IGH')
	test.deepEqual(fusion('IGH', 'MYEOV')?.ruleIds, ['curated:IGH-MYEOV'], 'an IGH::MYEOV fusion, of t(11;14)')
	test.equal(fusion('IGH', 'B2M'), null, 'a fusion of IGH and a gene without a rule should not be a driver')

	test.deepEqual(
		sv('chr11', 69641155 - 800000, ...igh)?.ruleIds,
		['curated:IGH-CCND1'],
		'a breakpoint 800 kb centromeric of CCND1 should match IGH::CCND1'
	)
	test.deepEqual(
		sv('chr22', 22500000, 'chr11', 69600000)?.ruleIds,
		['curated:IGL-CCND1'],
		'breakpoints in IGL and near CCND1 should match the variant translocation'
	)
	test.deepEqual(
		sv(...igh, 'chr16', 79593837 - 1200000)?.ruleIds,
		['curated:IGH-MAF'],
		'a breakpoint in WWOX, 1.2 Mb centromeric of MAF, should match IGH::MAF'
	)
	test.equal(sv(...igh, 'chr16', 79593837 - 2000000), null, 'a breakpoint 2 Mb from MAF should not match')
	test.deepEqual(
		sv(...igh, 'chr8', 143300000)?.ruleIds,
		['curated:IGH-MAFA'],
		'a breakpoint near MAFA should match IGH::MAFA, not IGH::MYC, 16 Mb away'
	)
	for (const id of ['curated:IGH-MAP3K14', 'curated:IGL-MAP3K14'])
		test.equal(kb.rows.find(r => r.id == id)?.tier, 2, `${id} should be tier 2`)
	test.deepEqual(
		kb.rows.filter(r => r.kind == 'sv' && kb.loci.has(r.gene) && r.partner != '*' && !(r.window > 0)).map(r => r.id),
		[],
		'each sv rule of a locus and a gene should have a window, as the breakpoints are outside the gene'
	)

	const cnv = (value: number) => tagOf({ dt: dtcnv, chr: 'chr14', start: 102700000, stop: 103000000, value })
	const deepDel = cnv(-2)
	test.deepEqual(deepDel?.ruleIds, ['curated:TRAF3-deepDel'], 'a focal homozygous deletion of TRAF3')
	test.equal(deepDel?.tier, 1, 'a homozygous deletion of a tumor suppressor gene should be tier 1')
	test.equal(cnv(-0.6), null, 'a heterozygous deletion of TRAF3 should not be a driver')

	const snv = (gene: string, mname: string, mclass: string) => tagOf({ dt: dtsnvindel, gene, mname, class: mclass })
	const trunc = snv('TRAF3', 'R310*', 'N')
	test.deepEqual(trunc?.ruleIds, ['curated:TRAF3-trunc'], 'a truncating mutation of TRAF3')
	test.equal(trunc?.tier, 2, 'a gene-level rule should be tier 2')
	test.equal(snv('TRAF3', 'D463N', 'M'), null, 'a missense mutation of TRAF3 should not match its truncation rule')
	test.deepEqual(
		snv('FAM46C', 'D90G', 'M')?.ruleIds,
		['curated:TENT5C-mut'],
		'a missense mutation of FAM46C, the old name of TENT5C'
	)
	test.ok(
		snv('DIS3', 'T262P', 'M')?.ruleIds.includes('curated:DIS3-mut'),
		'a DIS3 missense mutation at a residue without a hotspot rule'
	)
	test.end()
})

tape('parseIndex() rejects an invalid locus and cnv calls', test => {
	const index = (loci: any, m: any = match) => ({
		format: 'driverKb/1',
		sources: [{ id: 'a', file: 'a.txt' }],
		loci,
		match: m
	})
	test.deepEqual(
		parseIndex(index({ IGH: { genePattern: '^IGH', chr: 'chr14' } }), 'f').loci,
		{ IGH: { genePattern: '^IGH', chr: 'chr14' } },
		'should parse a locus'
	)
	const calls = (c: any) => ({ ...match, cnv: { ...match.cnv, calls: { log2ratio: c } } })
	const bad: [string, any, RegExp][] = [
		['a locus without genePattern', index({ E: { regions: { hg38: 'chr8:10-20' } } }), /genePattern missing/],
		['an invalid genePattern', index({ E: { genePattern: '(' } }), /not a regular expression/],
		['a chr that is not a string', index({ E: { genePattern: '^E', chr: 14 } }), /loci.E.chr must be a string/],
		['a gain above amp', index({}, calls({ amp: 1, gain: 1.5, del: -0.3, deepDel: -1 })), /del < gain <= amp/],
		['a gain below del', index({}, calls({ amp: 1, gain: -0.5, del: -0.3, deepDel: -1 })), /del < gain <= amp/],
		[
			'a blank rule id of a cause of hypermutation',
			index(
				{},
				{ ...match, hypermutated: { minSnvindel: 500, causes: [{ ...match.hypermutated.causes![0], ruleIds: [''] }] } }
			),
			/ruleIds must be an array of rule ids/
		]
	]
	for (const [name, json, error] of bad) test.throws(() => parseIndex(json, 'f'), error, `should reject ${name}`)
	test.end()
})

tape('parseKbText() rejects invalid files and rows', test => {
	const ok = { id: 'x:1', kind: 'snv', gene: 'KRAS', start: 12, ref: 'G', alt: 'D', tier: 1 }
	const enhancer = {
		id: 'x:2',
		kind: 'enhancer',
		gene: 'MYC',
		partner: 'E',
		alt: 'gain',
		region: 'hg19=chr8:10-20, hg38=chr8:30-40',
		tier: 2
	}
	test.equal(parseKbText(kbText([ok]), 'f', 'x').rows[0].alts[0], 'D', 'should parse a valid row')
	test.deepEqual(
		parseKbText(kbText([enhancer]), 'f', 'x').rows[0].regions,
		{ hg19: { chr: 'chr8', start: 10, stop: 20 }, hg38: { chr: 'chr8', start: 30, stop: 40 } },
		'should parse the regions of an enhancer row'
	)
	test.equal(
		parseKbText(kbText([ok]).replace(/\t+$/gm, ''), 'f', 'x').rows.length,
		1,
		'should accept a row whose blank trailing cells lost their tabs'
	)
	const bad: [string, string, RegExp][] = [
		['unknown kind', kbText([{ ...ok, kind: 'snp' }]), /unknown kind/],
		['missing required cell', kbText([{ ...ok, ref: '' }]), /snv requires ref/],
		['invalid alt', kbText([{ ...ok, alt: 'X' }]), /invalid alt/],
		['tier 3', kbText([{ ...ok, tier: 3 }]), /tier must be 1 or 2/],
		['id of another source', kbText([{ ...ok, id: 'y:1' }]), /does not start with 'x:'/],
		['duplicate id', kbText([ok, ok]), /duplicate id/],
		['end before start', kbText([{ ...ok, kind: 'inframe', start: 10, end: 5 }]), /end is before start/],
		['unknown exon change', kbText([{ ...ok, kind: 'exon', exon: '11', alt: 'some' }]), /alt of exon/],
		['invalid exon', kbText([{ ...ok, kind: 'exon', exon: '2-1', alt: 'any' }]), /invalid exon range/],
		['enhancer without locus', kbText([{ ...enhancer, partner: '' }]), /enhancer requires partner/],
		['enhancer without region', kbText([{ ...enhancer, region: '' }]), /enhancer requires region/],
		['enhancer change', kbText([{ ...enhancer, alt: 'any' }]), /alt of enhancer must be gain/],
		['invalid region', kbText([{ ...enhancer, region: 'chr8:10-20' }]), /region must be <build>=/],
		['region ending before start', kbText([{ ...enhancer, region: 'hg38=chr8:20-10' }]), /invalid region/],
		['two regions of a build', kbText([{ ...enhancer, region: 'hg38=chr8:1-2,hg38=chr8:3-4' }]), /two regions of hg38/],
		['region of another kind', kbText([{ ...ok, region: 'hg38=chr8:1-2' }]), /region is only for enhancer rows/],
		['no license', kbText([ok], { license: '' }), /#license missing/],
		['other format', kbText([ok], { format: 'other' }), /#format is not/],
		['no header', '#format=driverKb/1\n', /no header/]
	]
	for (const [name, text, error] of bad) {
		test.throws(() => parseKbText(text, 'f', 'x'), error, `should reject: ${name}`)
	}
	test.end()
})
