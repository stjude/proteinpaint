# singleCell server routes

This document covers all routes in this folder and explains how getter functions created during single-cell query validation are used at request time.

## Big picture

Single-cell routes rely on a two-phase model:

1. Server startup (dataset init): `validate_query_singleCell(ds, genome)` validates config and injects getter functions into `ds.queries.singleCell.*`.
2. Request handling: route `init()` methods call those injected getters (`samples.get`, `data.get`, `geneExpression.get`, `DEgenes.get`).

The startup hook runs from `server/src/mds3.init.js` during dataset validation.

## Getter injection model

The core validator is in `samplesRoute.ts`:

Every sub-query follows the same rule: a ds either supplies its own `get()`, or the built-in
file-based getter is injected here. There is no per-source branching.

- `validate_query_singleCell(ds, genome)`
	- Verifies `singleCell.samples` and `singleCell.data` objects exist.
	- If `samples.get` is missing, calls `validateSamples()` to inject it.
	- For `data`:
		- a ds-supplied `data.get` is used as-is (GDC supplies it from ppgdc's `initQueries()`).
		- otherwise `validateDataPlots()` checks `plots[]`/`plot.folder`, then `validateDataNative()`
		  injects `data.get`.
	- For `geneExpression`:
		- seeds `sample2gene2expressionBins` for every ds, since `termdb.getDefaultBins.js` reads it.
		- a ds-supplied `geneExpression.get` is used as-is (GDC supplies it from ppgdc's `initQueries()`).
		- otherwise `validateGeneExpressionNative()` injects `geneExpression.get`.
	- For DE genes:
		- `validate_query_singleCell_DEgenes(ds)` ensures `DEgenes.get` exists (currently GDC-backed).
	- Builds reusable single-cell term metadata with `colorColumn2terms()`.

In short: route handlers are thin wrappers around runtime-injected dataset getters.

## Route index

### 1) `termdb/singleCell/samples`

- File: `samplesRoute.ts`
- Request checker: `validTermdbSingleCellSamplesRequest()`
- Route init: `init({ genomes })`
- Runtime getter called: `ds.queries.singleCell.samples.get(q)`

Purpose:

- Return samples that have single-cell data (plus optional metadata columns).
- Optionally filter by cohort-level termdb filters.

How validation creates its getter:

- `validateSamples(q, ds)` scans plot folders/files and builds sample inventory.
- Adds sample-level annotations from `sampleColumns` by term id.
- Injects `S.get = async (_q) => {...}` that:
	- returns `samples` list,
	- applies optional filtering via `getData({ filter, filter0, terms, sampleMapping: 'parentToChildren' }, ds)`,
	- includes `metaResults` if configured.

Important route behavior:

# Single-cell server support

This directory contains the single-cell HTTP routes and the server-side adapters used by the
termdb matrix and plotting code. Dataset configuration lives under
`ds.queries.singleCell`.

## Architecture

Single-cell datasets are initialized in two stages:

1. `validate_query_singleCell(ds, genome)` runs during `mds3.init`.
2. The routes call getters on `ds.queries.singleCell` at request time.

For native file-backed datasets, validation installs the built-in getters. A source adapter may
provide its own getters instead; GDC is the current example. A supplied getter is not replaced.

`data.plots[]` is required for every dataset, including datasets that supply all of their own
getters, because plot color columns are converted into `ds.queries.singleCell.terms`. A plot
`folder` is required only when the native `samples` or `data` getter will be used. This lets API
backends declare plot metadata without local data folders.

## Dataset initialization

`validate_query_singleCell()` validates and prepares these optional capabilities:

- `samples`: requires an object. Without `samples.get`, `validateSamples()` scans native plot
  folders, builds the sample inventory, reads `sampleColumns`, and installs `samples.get` plus
  `getFilteredSingleCellSamples()`.
- `data`: requires an object and `plots[]`. Without `data.get`, native plot files are validated and
  `validateDataNative()` installs the file-backed getter.
- `geneExpression`: when present, initializes `sample2gene2expressionBins` for termdb binning.
  Without `geneExpression.get`, `validateGeneExpressionNative()` installs a getter and requires
  `geneExpression.folder`. Native stores can also provide `listGenes()`.
- `DEgenes`: when present, `DEgenes.get` must already be supplied. There is no built-in
  differential-expression getter yet.
- `pseudobulk`: `validatePseudobulk()` validates native HDF5 files, converts categories into
  `PSEUDOBULK` terms, records the samples available for each method, and installs `pseudobulk.get()`.
  The current implementation is not supported for GDC.
- `images`: validates `folder` and `fileName`, and defaults `label` to `Images`. Image metadata is
  forwarded through termdb configuration; this directory does not define a separate image route.

- `LR`: ligand-receptor cell-cell communication of each sample (e.g. CellChat), from files built
  by `utils/cellchat/` of the sjpp repo. `validateLR()` in `validateLR.ts` reads the interaction
  and group files, requires every sample of the group file to be a sample of the dataset with its
  result file, and installs `LR.getSample()`. It throws on any disagreement between the files, so
  that a bad build stops the dataset from loading. See "Ligand-receptor data" below.

`colorColumn2terms()` adds terms for plot color columns. Numeric columns become
`SINGLECELL_NUMERIC_VALUE` terms, and categorical columns become `SINGLECELL_CELLTYPE` terms.
Gene expression terms are available only when `geneExpression` is configured. These terms are
also exposed by `server/src/routes/termdb.config.ts` and used by matrix, filtering, and plotting
workflows.

## Routes

### `termdb/singleCell/samples`

Implemented in `samplesRoute.ts`. Calls `singleCell.samples.get(q)` and returns samples with
single-cell data, optional metadata, and optional cohort-level filtering. Native validation derives
the inventory from plot files. Meta-analysis plots are represented as pseudo-samples; their cell
to cohort-sample mappings are cached for filtering and matrix annotation.

### `termdb/singleCell/data`

Implemented in `dataRoute.ts`. Calls `singleCell.data.get(q)` for plot data, or
`geneExpression.listGenes(sample)` when `listGenes` is requested. A native data getter:

- resolves `eID` with `sID` as fallback;
- can return plot availability with `checkPlotAvailability`;
- reads plot TSV files and returns `expCells` and `noExpCells`;
- applies `colorBy` and optional `colorMap`; and
- uses `geneExpression.get()` when a gene overlay is requested.

The route accepts `sample`, `plots`, `gene`, `listGenes`, `colorBy`, and color-map options. API
backends may supply a different `data.get()` implementation.

### `termdb/singleCell/plots`

Implemented in `plotsRoute.ts`. This route builds a scatter response from `data.get()` and returns
either raw cell points or a server-rendered canvas image, selected by `canvasSettings.cutoff`.
It supports:

- categorical cell-type coloring;
- numeric plot-column coloring, including discrete bins and continuous color domains;
- gene-expression coloring and coordinate terms; and
- meta-result filtering through the sample mapping cache.

`colorTW` and `coordTWs` are both optional. When neither is given, every cell is still returned,
rendered as a single reference-colored ("Ref") group, matching the bulk scatter's reference-dot
behavior. Combining `coordTWs` with `colorTW` is currently not implemented. Numeric color domains
support `auto`, `fixed`, and `percentile` modes. Legend/category formatting is performed in this
route because it does not reuse the full termdb matrix formatting path.

Two things keep a plot of many cells (over a million) fast:

- `getData()` annotates every cell with the terms of the request, and is only called when its
  annotations are read: for `coordTWs` and a numeric `colorTW`. It is skipped for a cell-type
  `colorTW`, whose categories come with the cells from `data.get()`, unless the dataset has a rule
  that `getData()` applies to a request (see `needsCellAnnotations()`).
- The image is made by `rasterizeDiscs.ts`, which paints the disc of every cell into the pixels of
  the image, instead of one canvas path per cell. No cell is sampled out. Painting takes memory by
  the pixel, so an image over `maxDiscImagePixels` device pixels is made at a lower
  `devicePixelRatio`, less sharp at the same size on the page.


### `termdb/singleCell/DEgenes`

Implemented in `DEgenesRoute.ts`. Calls the dataset-supplied `DEgenes.get(q)` for a selected
sample and cluster/category. The result may be a plain gene list or volcano-plot data. Empty
results are returned as a 404-shaped response. Datasets without `DEgenes.get()` fail validation
and do not support this route.

### `termdb/singleCell/LR`

Implemented in `lrRoute.ts`, and set up only when a dataset has `singleCell.LR`. Takes `sample`
(a sample name) and returns `LR.getSample(sample)`: the cell groups analysed in the sample with
their cell counts, the significant sender, receiver, interaction entries with probability and
p-value, and the interactions that these entries name. A sample without a result gives
`{ nodata: true }`. The route is protected as the other per-sample routes are (`samples` in
`server/test/protectedRoutes.json`) and answers 401 when the dataset does not let the user see
the sample.

### `termdb/singleCell/LRfeatures`

Implemented in `lrFeaturesRoute.ts`, and set up only when a dataset has a ligand-receptor matrix
(`singleCell.LR.matrix`). Takes `featureType`, `source` and `target`, and returns
`LR.listFeatures()`: the rows of the matrix of the feature type between the two cell groups, each
with the number of samples in which both groups were analysed (`samples`) and the number in which
the value is above 0 (`detected`), the most detected first. An interaction also has its `name`
and `pathway`. A pair without a row gives an empty list, and a name that is not a cell group an
error. The numbers are of all the samples of the matrix; no value of a sample is returned.

The term search uses it to offer the features that a `ligandReceptor` term can be made of
(`client/termdb/handlers/ligandReceptor.ts`, the "Cell-Cell Communication" tab). The term type is
among the allowed term types of a dataset (`getDsAllowedTermTypes()`) when it has a matrix.

### `termdb/singleCell/diffLR`

Implemented in `diffLRRoute.ts`, and set up only when a dataset has a ligand-receptor matrix
(`singleCell.LR.matrix`). It compares two groups of samples: each row of the matrix of the
request's `featureType` (`interaction`, `pathway` or `aggregate`) is tested for a difference of
its per-sample value between the groups, by `rust/src/diffLR.rs`, and the result is returned
for a volcano plot, as the other two-group analyses return theirs.

- The rows tested are those between the cell groups of the request's `level`: the lineage-level
  groups (default), or at the `subtype` level the subtypes and the lineages that have none.
  `source` and `target` limit them to a sender and a receiver; at the subtype level a lineage
  stands for its subtypes.
- The samples of a group are those in the matrix that the request may read. A group of patients
  stands for their samples. A patient with several samples in a group has one of them tested, the
  first by name, unless the request sets `allSamples`; the response counts the samples left out
  (`repeatedSamples`).
- A row is tested when each group has at least 3 samples in which both cell groups were analysed,
  the value is above 0 in at least `minDetected` samples (default 10) of the two groups together,
  and the values are not all equal. The response counts the rows not tested, by reason
  (`skipped`).
- The test is the two-sided Wilcoxon rank-sum test, as `wilcox.test()` of R: the exact p-value
  when both groups have fewer than 50 values and no value is tied, or else the normal
  approximation with tie and continuity correction. The p-values are adjusted by
  Benjamini-Hochberg over the tested rows. There are no covariates. The matrix is read a block of
  rows at a time, so the memory of a run does not grow with the number of rows.
- A row reports the mean and the fraction of samples above 0 of each group, the difference of the
  means (`delta_mean`), and `fold_change`, the log2 ratio of the means after adding the smallest
  value above 0 of the matrix to both (`pseudocount`), so that a feature absent from one group has
  a fold change.
- `preAnalysis` gives only the number of samples of each group that would be tested, with an
  `alert` when a run would be refused.
- Results are kept in the `diffLR` cache, by the settings, the samples of the groups, and the
  size and time of the matrix file.
- On the client, the analysis is the `ligandReceptor` data type of the differential analysis plot
  (`client/plots/volcano/handlers/ligandReceptor.ts`), launched from two groups of the groups
  tab. Such a dataset has the `DA` chart type (`termdb.server.init.ts`), and
  `termdb/dataAvailability` counts the samples of a group that are in a matrix.

## Ligand-receptor data

`ds.queries.singleCell.LR` (type `SingleCellLR` in `shared/types/src/dataset.ts`) names:

- `interactionFile`: tsv, one row per interaction: `interaction`, `name`, `ligandGenes`,
  `receptorGenes`, `pathway`, and optionally `annotation`, `evidence`;
- `groupFile`: tsv with `sample`, `group`, `parent`, `cells`: the cell groups analysed in each
  sample. `parent` is the lineage of a subtype and blank for a lineage-level group. It defines
  which samples have a result;
- `folder` and `fileSuffix`: the result of a sample is `<folder>/<sample><fileSuffix>`, a tsv with
  `source`, `target`, `interaction`, `prob`, `pval` of its significant entries;
- `groups`: optional label and color by group name. The order of its keys is the order in which
  the groups are shown;
- `matrix`: optional HDF5 files of every sample by `source|target|feature`, one per feature type
  (`interaction`, `pathway`, `aggregate`). With them the dataset has `ligandReceptor` terms: a
  term names a sender, a receiver, a feature type and a feature, which is one row of a matrix, and
  `LR.get()` gives its values by sample as the getters of the other numeric non-dictionary terms
  do. A term that names a row the matrix does not have is rejected. `LR.listFeatures()` lists the
  rows between two cell groups, for the term search. At startup the samples and the row names of
  each file are checked against the group and interaction files.

The groups have two levels. A sample has a subtype only together with its lineage, and a lineage
is analysed on all of its cells pooled: its values are not a sum of the values of its subtypes. A
lineage that has subtypes has no entry with a subtype of any lineage.

Validation adds `LR.interactions`, `LR.sample2groups` (by sample name) and `LR.groupLst` (every
group in display order, sent to the client by `termdb.config.ts`). The samples of the group file
are added to the sample list of `termdb/singleCell/samples`, and `termdb/singleCell/data` with
`checkPlotAvailability` lists the plot `ligandReceptor` (`SINGLECELL_LR_PLOT_NAME`) for a sample
that has a result, so a sample may have a ligand-receptor result and no plot file.

A meta result (a plot with `isMetaResult`, e.g. the cells of all samples) may be in the group file
too, with a summary over the samples as its result. It is not a sample of the dataset, so it is not
added to the cohort samples. Its summary is served under the same sign-in rule as the result of a
sample, except on a dataset that decides per request which samples may be read
(`termdb.canGetSingleSampleData()` or `getAdditionalFilter()`): there is no single sample to check,
and the summary is made from all samples, so such a dataset does not list the plot for the meta
result and `termdb/singleCell/LR` refuses it (`isLRSummaryWithheld()`).

`getSample()` looks the sample name up among the names of the group file before it is used in a
file path.

## Matrix integration

`matrixData.ts` adapts cell-level values to the termdb matrix representation. Each cell becomes a
matrix row:

- `SINGLECELL_GENE_EXPRESSION` reads from `geneExpression.get()`;
- `SINGLECELL_NUMERIC_VALUE` reads a numeric plot column; and
- `SINGLECELL_CELLTYPE` reads a categorical plot column.

Numeric values can be binned in discrete or binary mode. For meta-analysis results, cell IDs are
mapped back to cohort samples so cohort-level filters and annotations can be applied. The helper
`hydrateMetaResultCellRows()` copies mapped cohort values onto pseudo-sample rows.

Pseudobulk terms use the general termdb data and DE paths rather than a route in this directory.
The getter reads mean HDF5 data by default and can also expose configured `total` and `percent`
methods. Terms are generated per assay, member, and category.

## Request flow

```text
dataset config
  -> mds3.init
  -> validate_query_singleCell()
  -> native getters installed when needed
  -> termdb route request validation
  -> route delegates to ds.queries.singleCell getter
  -> source-specific files/API data formatted for the response
```

Common failures are an absent `queries.singleCell` block, missing `data.plots[]`, a missing
`plot.folder` or `geneExpression.folder` for a native getter, an unavailable supplied getter, an
invalid genome/dataset/sample, or missing per-sample files. Native getters also reject sample IDs
that would escape the configured data directory.

## Tests

Focused tests for this directory are under `test/`:

- `samplesRoute.unit.spec.ts` covers initialization, native/API getter combinations, required
  folders, term generation, and sample-path validation.
- `plotsRoute.spec.ts` covers legends, gene-expression ranges, numeric values, and unsupported
  request combinations.
- `matrixData.unit.spec.ts` covers cell annotation, numeric/categorical values, gene expression,
  and meta-result mappings.
- `colorDomain.unit.spec.ts` covers automatic, fixed, and percentile numeric domains.
- `validateLR.unit.spec.ts` covers the parsing and cross-checks of the ligand-receptor files,
  the sample list and plot availability with `LR`, the values of terms, the features between two
  cell groups, and the request checkers and handlers of `termdb/singleCell/LR` and
  `termdb/singleCell/LRfeatures`.
- `diffLRRoute.unit.spec.ts` covers the request checker of `termdb/singleCell/diffLR`, the rows it tests, the
  samples of its groups, the input of the program and the rows of the result. The program has its
  own tests in `rust/src/diffLR.rs`, run by `cargo test`.
- `routes.mount.unit.spec.ts` covers which routes are set up for which datasets.