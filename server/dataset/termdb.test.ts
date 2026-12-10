import type { Mds3, DsClaims } from '#types'

/*
the "test mule" for the type of termdb dataset using server-side sqlite3 db
follows the mds3 specification and is used to power many integration tests

Design rationale:
- db file is anonymized and unindentifiable
- allow continuous integration test
- ensure TermdbTest/db to be fully static and recoverable, to ensure tests work as expected

To enable this dataset on your pp instance, have this entry in hg38-test datasets array of your "serverconfig.json":

 { "name": "TermdbTest", "jsfile": "./dataset/termdb.test.js" }

Files are hosted at the specified locations under tp/

NOTE: genome/hg38.test.js 
                - uses copyDataFilesFromRepo2Tp() to create <tp>/files/hg38/TermdbTest
                  dir files, as copies, if the <tp> dir is writable
                - will add a ProtectedTest entry as needed, to simplify the setup of 
                                serverconfig dataset entries in local dev and github CI
*/

// MAF fields in bcf file, expressed as term objects
const mafFields = [
	{
		id: 'tumor_DNA',
		name: 'Tumor DNA',
		parent_id: null,
		mafFormatKey: 'tumor_DNA_WGS',
		isleaf: true,
		type: 'float',
		mafFilterMode: 'maf' as const,
		default: true, // indicates default maf term (e.g. will be used by default for making maf filters in predefined groupset)
		min: 0,
		max: 1,
		tvs: {
			ranges: [
				{
					start: 0.1,
					startinclusive: true,
					stopunbounded: true
				}
			]
		}
	}
]

const mafFilter = {
	opts: { joinWith: ['and', 'or'] },
	filter: {
		type: 'tvslst',
		join: '',
		in: true,
		lst: []
	},
	terms: mafFields
}

// what this file states for the dataset entry that uses it, by the name of its genome and of the entry: every
// file of this dataset is in this folder. See DsClaims
export const claims: DsClaims = {
	'hg38-test/TermdbTest': { dataDirs: ['files/hg38/TermdbTest'], shares: [], requiresAuthCred: false }
}

// export a function to allow reuse of this dataset without causing conflicts
// for the different use cases in runtime/tests
/*
	name: optional, the name of the folder of the data files of this dataset, under <tp>/files/hg38/. The
	  default is "TermdbTest". A dataset that reuses this one with other settings, such as protected.test.ts,
	  gives the name of its own copy of the folder, so that no file is declared by both datasets, and states
	  that folder in the claims of its own file.
	  Only a string is used: the server calls this function with other arguments.
*/
export default function (name?: unknown): Mds3 {
	const dir = `files/hg38/${typeof name == 'string' && /^[A-Za-z0-9_-]+$/.test(name) ? name : 'TermdbTest'}`
	return {
		isMds3: true,
		isSupportedChartOverride: {
			runChart2: () => true,
			frequencyChart: () => true,
			report: () => true,
			summarizeMutationDiagnosis: () => true
		},
		cohort: {
			massNav: {
				tabs: {
					about: {
						dataRelease: {
							version: '?',
							link: 'testLink'
						},
						additionalInfo: '<a href=testLink>Tutorial</a> <a href=testLink>Get help</a>',
						activeItems: {
							items: [
								{
									title: 'Demo Active Item Plot Button',
									plot: {
										chartType: 'summary',
										term: { id: 'agedx' },
										term2: { id: 'sex' }
									}
								}
							]
						},
						/** Test by commenting out cohort.termdb.cohort.termdb.selectCohort */
						html: '<div>Demo HTML Tab Content</div>'
					}
				}
			},
			db: {
				file: `${dir}/db`
			},

			termdb: {
				sampleView: {
					// tiles of the Hallmark gene sets (queries.ssGSEA) and the genes (queries.geneExpression) unusually
					// high or low in a sample, by z-score against all samples, the samples sharing a term value below, or a
					// custom group
					outliers: {
						referenceGroups: [{ termId: 'diaggrp', label: 'Diagnosis group' }],
						minGroupSize: 20,
						ssGSEA: { geneSetCollection: 'H: hallmark gene sets' },
						// FPKM
						geneExpression: { minValue: 5 }
					}
				},
				allowedTermTypes: ['geneVariant'],
				displaySampleIds: () => true, // allow to display sample-level data

				/* the hg38-test gene db is a stub of ~11 genes, while the expression matrix of this
				ds carries the real gene universe (topVariablyExpressedGenes answers ISG15, MXRA8, ...).
				Without this, every one of those genes would be rejected as unknown to the genome before
				its data is read -- see geneRefValidation.ts, which validates against the gene db.
				geneVariant and isoformExpression stay validated: their fixtures are genes/isoforms that
				the stub gene db does have */
				skipGeneNameValidation: ['geneExpression'],

				timeUnit: 'years',

				ageEndOffset: 0.00274, // number of years to offset ending age of patients
				// for cox outcome with timeScale='age'
				// 1 day (i.e. 1/365 or 0.00274) needs to be added
				// to age_end to prevent age_end = age_start (which
				// would cause regression analysis to fail in R)

				cohortStartTimeMsg: '5 years post cancer diagnosis',

				selectCohort: {
					// wrap term.id into a term json object so as to use it in tvs;
					// the term is not required to exist in termdb
					// term.id is specific to this dataset, should not use literally in client/server code but always through a variable
					term: {
						id: 'subcohort',
						type: 'multivalue'
					},
					prompt: 'Select a cohort and test the plots.',
					values: [
						// <ul><li> for items, with a radio button for each.
						{
							keys: ['ABC'],
							label: 'ABC Cohort (ABC)',
							shortLabel: 'ABC',
							isdefault: true
						},
						{
							keys: ['XYZ'],
							label: 'XYZ cohort (XYZ)',
							shortLabel: 'XYZ'
						},
						{
							keys: ['ABC', 'XYZ'],
							label: 'Combined ABC+XYZ*',
							shortLabel: 'ABC+XYZ'
							// show note under label in smaller text size
						}
					],
					asterisk: '*fineprint on an item'
				},

				dataDownloadCatch: {
					helpLink: 'https://university.stjude.cloud/docs/visualization-community/data-download/',
					missingAccess: {
						message:
							"You are missing approval to one or more of the required datasets. Please go to <a target=_blank href='MISSING-ACCESS-LINK'>Genomics Platform Data Browser</a> to request access. For more information, please see this <a target=_blank href='https://university.stjude.cloud/docs/visualization-community/data-download/'>tutorial.</a>",
						links: {
							sjlife: 'https://platform.stjude.cloud/data/cohorts?selected_tags=SJC-DS-1002',
							ccss: 'https://platform.stjude.cloud/data/cohorts?selected_tags=SJC-DS-1005',
							'sjlife,ccss': 'https://platform.stjude.cloud/data/cohorts?selected_tags=SJC-DS-1002,SJC-DS-1005',
							fake: 'https://platform.stjude.cloud/data/cohorts?selected_tags=SJC-DS-1002'
						}
					},
					jwt: {
						'Invalid token': 'https://university.stjude.cloud/docs/visualization-community/data-download/'
					}
				},
				matrix: {
					settings: {
						ignoreCnvValues: true
					}
				},
				termid2totalsize2: {},
				regression: {
					settings: {
						coxDisclaimer: 'This is a test disclaimer for the cox regression analysis.'
					}
				},
				plotConfigByCohort: {
					default: {
						report: {
							sections: [
								{
									name: 'Demographics',
									plots: [
										{
											chartType: 'violin',
											settings: { violin: { showStats: false } },

											term: {
												id: 'agedx',
												q: { mode: 'continuous' }
											}
										},
										{
											chartType: 'barchart',
											term: { id: 'sex' },
											settings: { barchart: { colorBars: true, showPercent: true } }
										},
										{
											chartType: 'barchart',
											term: { id: 'genetic_race' },
											settings: { barchart: { colorBars: true, showPercent: true } }
										}
									]
								},
								{
									name: 'Diagnosis',
									plots: [
										{
											chartType: 'barchart',
											term: { id: 'diaggrp' },
											settings: { barchart: { colorBars: true, showPercent: true, colorUsing: 'present' } }
										}
									]
								},
								{
									name: 'Treatment',
									plots: [
										{
											chartType: 'barchart',
											term: { id: 'hrtavg' },
											settings: { barchart: { colorBars: true, showPercent: true } }
										},
										{
											chartType: 'barchart',
											term: { id: 'aaclassic_5' },
											settings: { barchart: { colorBars: true, showPercent: true } }
										}
									]
								},
								{
									name: 'Survival',
									plots: [
										{
											chartType: 'survival',
											term: { id: 'efs' },
											term2: { id: 'diaggrp' }
										},
										{
											chartType: 'survival',
											term: { id: 'os' },
											term2: { id: 'diaggrp' }
										}
									]
								}
							]
						}
					}
				},
				defaultTw4correlationPlot: {
					disease: { id: 'diaggrp', q: {} }
				},
				termCollections: [
					{
						name: 'Fake Collection 1',
						type: 'numeric',
						termIds: ['agedx', 'a_death', 'a_ndi', 'agelastvisit'],
						branchIds: ['Demographic Variables', 'Age (years)'],
						propsByTermId: {}
					},
					{
						name: 'Fake Collection 2',
						type: 'numeric',
						termIds: ['a_death', 'a_ndi', 'agelastvisit'],
						branchIds: ['Demographic Variables', 'Age (years)'],
						propsByTermId: {}
					},
					{
						name: 'Assay Availability',
						type: 'categorical',
						categoryKeys: [
							{ key: '1', shown: true },
							{ key: '2', shown: true }
						],
						termIds: ['assayavailability_cnv', 'assayavailability_fusion', 'assayavailability_germline'],
						branchIds: [''],
						propsByTermId: {}
					}
				]
			},
			scatterplots: {
				plots: [
					{
						name: 'TermdbTest TSNE',
						description:
							'Transcriptome t-SNE plot based on termdb data which is a 2D or 3D visualization of \
									gene expression data where each point represents a single cell (or sample) and the distance between \
									points reflects how similar their gene expression profiles are.',
						descriptionShort: 'transcriptome t-SNE plot',
						dimension: 2,
						file: `${dir}/tsne.txt`,
						colorTW: { id: 'diaggrp' },
						shapeTW: { id: 'sex' }
					}
				]
			},
			matrixplots: {
				plots: [
					{
						name: 'Matrix plot',
						file: `${dir}/TermdbTest_matrix.json`
					}
				]
			},
			// a saved session file in these folders may be requested by its path; a session file of the second
			// folder is sent without the login of a dataset that requires one
			massSessionDirs: [{ dir: `${dir}/sessions` }, { dir: `${dir}/openSessions`, skipLogin: true }]
		},
		variant2samples: {
			variantkey: 'ssm_id', // required, tells client to return ssm_id for identifying variants

			// list of term ids as sample details
			twLst: [
				{ id: 'sex', q: {} },
				{ id: 'diaggrp', q: {} },
				{ id: 'agedx', q: {} }
			],

			// small list of terms for sunburst rings
			sunburst_twLst: [{ id: 'sex', q: {} }]
		},
		assayAvailability: {
			// term used below must be annotated on samples rather than patients(root). otherwise matrix will pull wrong samples for geneVariant term
			byDt: {
				// snvindel, differentiating sample origin
				1: {
					byOrigin: {
						germline: {
							term_id: 'assayavailability_germline',
							label: 'Germline', // human readable label of this origin
							yes: { value: ['1'] },
							no: { value: ['2'] }
						},
						somatic: {
							term_id: 'wgs_curated',
							label: 'Somatic',
							yes: { value: ['1'] },
							no: { value: ['0'] } // the category doesn't exist in termdb but is still supplied since somatic.no{} is required
						}
					}
				},

				// fusion
				2: {
					term_id: 'assayavailability_fusion',
					yes: { value: ['1'] },
					no: { value: ['2'] }
				},
				// cnv
				4: {
					term_id: 'assayavailability_cnv',
					yes: { value: ['1'] },
					no: { value: ['2'] }
				}
			}
		},
		queries: {
			chat: true,
			snvindel: {
				forTrack: true,
				byrange: {
					bcffile: `${dir}/TermdbTest.bcf.gz`,
					infoFields: [
						{
							name: 'Clinical Significance',
							key: 'CLNSIG',
							categories: {
								Pathogenic: {
									color: '#f04124',
									label: 'Pathogenic',
									desc: 'The variant is reported to be pathogenic.'
								},
								LP: {
									color: '#f024ce',
									label: 'Likely Pathogenic',
									desc: 'The variant is reported to be LP.'
								}
							},
							separator: '|'
						}
					]
				},
				mafFilter,
				skewerRim: {
					type: 'format',
					formatKey: 'origin',
					rim1value: 'germline',
					noRimValue: 'somatic'
				}
			},
			svfusion: {
				byrange: {
					file: `${dir}/TermdbTest_Fusion.gz`
				},
				dtLst: [2, 5]
			},
			cnv: {
				// cnv values in this ds are log2 ratios (diploid baseline 0); declared explicitly so
				// GRIN2 classifies gain/loss with baseline-0 semantics. Absent => same default.
				type: 'log2ratio',
				file: `${dir}/TermdbTest_CNV_gene.gz`
			},
			itd: {
				file: `${dir}/TermdbTest_ITD.gz`
			},
			singleSampleMutation: {
				sample_id_key: 'sample_id',
				folder: `${dir}/mutationpersample/`
			},
			singleSampleGenomeQuantification: {
				// to show genome-wide quantification plot for a sample
				MethylationArray: {
					description:
						'Genome-wide copy number variation based on tumor/normal methylation array, averaged at genomic bins.',
					min: -1.2,
					max: 1.2,
					sample_id_key: 'sample_id',
					folder: `${dir}/methylationArrayNormalSubtracted_bins/`, // binned data, not probe-level
					positiveColor: '#a35069',
					negativeColor: '#5051a3',
					singleSampleGbtk: 'methylationProbeSignal'
				}
			},
			singleSampleGbtk: {
				methylationProbeSignal: {
					description: 'Probe signals from methylation array.',
					min: -1.2,
					max: 1.2,
					sample_id_key: 'sample_id',
					folder: `${dir}/methylationArrayNormalSubtracted/` // probe-level data, only for locus view as genome browser track
					// each file is 1.gz and 1.gz.tbi, bedgraph format
				}
			},
			geneExpression: {
				file: `${dir}/rnaseq/TermdbTest.fpkm.matrix.new.h5`,
				unit: 'FPKM'
			},
			isoformExpression: {
				file: `${dir}/rnaseq/TermdbTest.isoform.tpm.h5`,
				unit: 'TPM'
			},
			ssGSEA: {
				file: `${dir}/rnaseq/TermdbTest.ssgsea.h5`
			},
			dnaMethylation: {
				file: `${dir}/dnaMeth.h5`,
				unit: 'Average Beta Value',
				promoter: {
					file: `${dir}/dnaMethPromoterMvalue.h5`,
					unit: 'M-value'
				}
			},
			topVariablyExpressedGenes: {},
			rnaseqGeneCount: {
				file: `${dir}/rnaseq/TermdbTest.geneCounts.new.h5`
			},
			singleCell: {
				samples: {
					sampleColumns: [{ termid: 'diaggrp' }],
					extraSampleTabLabel: 'diaggrp'
				},
				data: {
					sameLegend: true,
					plots: [
						{
							name: 'UMAP',
							folder: `${dir}/scrna/umap`,
							fileSuffix: '_umap.txt',
							colorColumns: [
								{
									index: 3,
									name: 'Cell Type'
								},
								{
									index: 4,
									name: 'Cell Cycle Score',
									type: 'numeric'
								}
							],
							coordsColumns: { x: 1, y: 2 },
							selected: true
						}
					]
				},
				geneExpression: {
					folder: `${dir}/scrna/geneExpHdf5`
				}
			},
			// w2 plot. folder: spatial images, one per subfolder of the sample's
			// directory (folder/<sample>/<imageName>/), files inside found by the
			// *FileSuffix fields. wsiFolder: plain whole-slide images, laid out as
			// wsiFolder/<sample>/<imageName>/<slide file>
			w2: {
				folder: `${dir}/spatial`,
				wsiFolder: `${dir}/wsimages`,
				// .ome.tif extension is required for the JPEG-2000 OME-TIFF reader
				// in wsi_tile.py open_slide() to engage
				tiffFileSuffix: 'morphology.ome.tif',
				// consolidated h5ad: the single source for boundaries, annotations
				// and expression (the per-file *FileSuffix fallbacks exist for
				// datasets without one; this fixture's companion CSVs/h5 were removed)
				spatialDataFileSuffix: 'spatial.h5ad',
				// sequence-based (Visium) images share the folder: an image folder holding a
				// png + h5ad but no .ome.tif (image2) is Visium; one with a .ome.tif (image1) is image-based
				sequenceFolder: `${dir}/spatial`,
				sequenceImageSuffix: 'tissue_lowres_image.png',
				// default viewer settings, overridable in the burger menu
				cellTypes: true,
				annotationLevel: 1
			},
			trackLst: {
				jsonFile: `${dir}/trackLst/facet.json`,
				facetTwLst: [{ id: 'diaggrp' }, { id: 'agedx' }],
				activeTracks: ['bw 1', 'bed 1']
			}
		} as any,
		// a json file of tracks that a client requests by its path, the folder of the files of those tracks, and
		// an image file in that folder
		filesByPath: {
			jsonFiles: [`${dir}/filesByPath/tracks.json`],
			imageFiles: [`${dir}/filesByPath/tracks/legend.png`],
			trackDirs: [`${dir}/filesByPath/tracks`]
		}
	} satisfies Mds3
}
