import * as vcf from '#shared/vcf.js'
import { genomic2gm } from '#shared/gmcoord.js'
import * as common from '#shared/common.js'

/*

load vcf for vcf track, should be custom track from embedding api


********************** EXPORTED

loadvcftk
data2tk


*/

// DEAD-FEATURE(legacy-vcf-track): no server route returns the vcf lines for this track type
export function loadvcftk(block, tk) {
	// the server route that returned the vcf lines for this legacy track type has been removed
	block.tkcloakoff(tk, { error: 'This legacy VCF track type is no longer supported, please use an mds3 track instead' })
}

// also parses the vcf lines that /dsdata returns for a legacy official dataset (see handle_dsdata_vcf
// in server/src/routes/dsdata.ts), so keep this when removing the legacy-vcf-track code above
export function data2tk(data, tk, block) {
	const vcfconfig = tk.ds.id2vcf[data.vcfid]
	if (!vcfconfig) {
		block.error('vcf not found by id: ' + data.vcfid)
		return
	}
	if (!data.lines) {
		block.error('no vcf lines from vcf file ' + data.vcfid)
		return
	}

	const errors = []

	for (const line of data.lines) {
		const [errmsg, mlst, altinvalid] = vcf.vcfparseline(line, vcfconfig)
		if (errmsg) {
			errors.push(errmsg)
		}
		if (!mlst) {
			// error
			continue
		}

		for (const m of mlst) {
			if (m.alt == 'NON_REF') {
				// discard such from gVCF
				continue
			}
			if (tk.ds.discardsymbolicallele && m.issymbolicallele) {
				// user setting
				continue
			}

			if (block.usegm) {
				const t = genomic2gm(m.pos, block.usegm)
				m.rnapos = t.rnapos
				m.aapos = t.aapos
			}
			m.vcfid = data.vcfid

			/* what problem is this?
			if(m2.ref.length>m2.alt.length) {
				const nt1=m2.ref[0]
				const nt2=m2.alt[0]
				if(common.basecolor[nt1] && common.basecolor[nt2] && nt1==nt2) {
					is small deletion, both alleles are valid nucleotides
					first nt of both alleles are the same and it's the padding base
					trim the padding base, shift the m.pos
					m2.ref=m2.ref.substr(1)
					if(m2.alt.length==1) {
						m2.alt='-'
					} else {
						m2.alt=m2.alt.substr(1)
					}
					m2.pos++
					if(block.usegm) {
						const t=genomic2gm(m2.pos,block.usegm)
						m2.rnapos=t.rnapos
						m2.aapos=t.aapos
					}
				}
			}
			*/

			common.vcfcopymclass(m, block)

			tk.mlst.push(m)
		}
	}
	if (!tk.dstk_novcferror && errors.length) {
		block.error(
			errors[0] + (errors.length == 1 ? '' : ' and ' + (errors.length - 1) + ' more errors with the VCF track')
		)
	}
}
