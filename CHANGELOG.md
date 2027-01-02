# Change Log

All notable changes to this project will be documented in this file.

## Unreleased

Features:
- Cox regression: an analysis with the time scale of time, and without variants in a locus or a cubic spline, runs in rust instead of R, and also in a server without R. The results are the same, except for the Wald test of a model with coefficients of very different size, which was wrong in R, and for a model with a warning of an unreliable hazard ratio
- Regression: a dataset may hide the cubic spline mode of a numeric variable (termdb.regression.settings.disableSpline)
- Genome browser: the track of a dataset can show one row per sample, with all alterations of the sample in its row: mutations as crosses, sv/fusion breakpoints as circles, cnv and itd as bars. Choose "One row per sample" from the menu of the variants label at the left of the track, or set mode=bySample on the track. Available when the dataset allows to show sample names, and has cnv queried by region if it has cnv
- Differential expression: a gene volcano shows beside it the fold change of each isoform against that of its gene, once it is computed. The "Hide gene vs isoform" button hides it. A gene that is hovered in one plot is marked in the other, and a click on it lists its isoforms with their share of its expression in each group. A clicked isoform opens the violins of all isoforms of its gene in each group, with the clicked one in color. The area of a dot is by the FDR of the isoform. The isoforms whose share changes can be listed, clustered and downloaded. Available when a dataset declares that its gene counts are the sums of its isoform counts (queries.isoformExpressionCount.sumsToGeneCounts)
- Differential expression: the volcano of genes or isoforms has every one that was tested, so that those that are not significant can also be hovered, clicked and highlighted, and a change of the p-value or fold change cutoff shows without another request to the server
- Differential expression: the gene sets that are enriched in a gene volcano show beside it, once they are computed, without a wait for the volcano. A hovered gene set marks its leading edge genes in the volcano, and a click shows its enrichment plot in another tile, from which they can be highlighted. The table has all gene sets. These replace the tab of the gene set enrichment analysis of a gene volcano. The gene sets are those of the sample view of the dataset (termdb.sampleView.outliers.ssGSEA.geneSetCollection), else the hallmark gene sets
- Differential expression: a dataset with both gene and isoform counts offers one expression analysis of two groups, instead of one of genes and one of isoforms. When its isoforms can be compared with its genes, the analysis starts with the Wilcoxon test, the only method for isoforms; edgeR and limma give the results of genes. An isoform volcano of a saved session still opens
- Differential expression: a Wilcoxon run needs 2 to 20 times less memory and half the time or less, so that isoforms can be compared in larger groups, and in samples that are far apart in the counts file. A run of 918 samples and 156,843 isoforms takes 0.7 GB instead of 3.3 GB
- Violin and box plots of a collection of numeric terms, such as the isoforms of a gene, can be divided by another term, and a collection of isoforms is read at once instead of one isoform at a time
- Differential expression: the plot of gene against isoform fold changes, and the enriched gene sets, always show beside a gene volcano, without the buttons that hid them
- Differential expression: a click on an isoform in the plot of gene against isoform fold changes shows a table of all isoforms of its gene, with a dot for the median expression in each group, dark when the FDR of the isoform is significant. It replaces the violins of the isoforms, and the table of their shares under the plot
- Differential analysis: the volcano is 350 pixels wide and high by default, instead of 400
- Differential expression: the analysis of two groups is a plot of its own. The volcano, the plot of gene against isoform fold changes, and the enriched gene sets each have a header row, with a button that opens a menu of all options of the plot, instead of controls and buttons around it. The settings of the analysis, such as the method, are in the menu of the volcano, and apply to all plots. An analysis of a saved session opens as before, as a volcano with a tab for the gene set enrichment analysis
- Differential expression: the enriched gene sets beside a gene volcano can be of another collection, limited by size, and downloaded. The enrichment plot of a gene set shows under them
- Groups: running a differential analysis of a groups variable closes the groups tab, to give its space to the new plot
- mds3 track, one row per sample: columns on the right of the rows show a value per sample. By default it is the expression of a gene in view, protein-coding if there is one, and another gene is used on going to another locus. Any variable can be added as a column from the menu of the variants label: a barplot for a continuous variable, otherwise a colored cell. Click the name of a column to sort samples by it, to choose another gene, or to edit, replace or remove the variable
- mds3 track with one row per sample shows columns of sample values, and can sort samples by one
- Single-cell app and sample view: a dataset can have a second, separate set of ligand-receptor cell-cell communication results for its spatial samples, with its own cell groups. A spatial sample gets its Cell-cell communication plot from this set, and a meta result can have the summary of the set. The ligand-receptor variables and the differential cell-cell communication stay those of the first set
- mds3 track, one row per sample: samples can be divided into groups by a variable, from the menu of the variants label. Each group has a label and a line on the left, and the column of the gene in view then shows the rank of the expression of a sample in its group, among the samples that pass the filters. A group needs at least 5 samples with expression for a rank. Click the label of a group to edit, replace or remove the variable
- A dataset can define the default groups and columns of this track with termdb.mds3tkBySample. With default groups, a new genome browser plot shows one row per sample instead of lollipops
- mds3 track: "One row per sample" is now a checkbox in the menu of the samples label at the left of the track, instead of a choice in the menu of the variants label. When it is checked, the same menu has the variable to divide samples by, and the options to add columns. The menu is also available when no sample is in view
- mds3 track, one row per sample: the lines of sample groups have the same color
- mds3 track, options of one row per sample are in the menu of the samples label
- mds3 track, one row per sample: hovering over the label of a sample group shows the percent of mutated samples among those that were assayed, for the data types with alterations in the group. It is one percent when these data types have the same assayed samples, and otherwise one for each. A dataset can exclude sample types, such as germline samples, from the percents with termdb.mds3tkBySample.percentExcludeSampleTypes
- mds3 track, one row per sample: percent of mutated samples among those assayed, on hovering over a sample group
- mds3 track: the menu of the samples label shows a tile for each summary term, which expands to create a subtrack from a category or a range of values. The options of one row per sample are in a tile of the same menu
- mds3 track, the menu of the samples label has a tile for each summary term
- mds3 track, one row per sample: the bar width of a column can be set at the top of its menu, separately for the continuous and discrete modes. A barplot with both negative and positive values shows 0 on its axis, and has a different bar color for each
- Genome browser: the options of the plot are in a control panel, which a menu button at the top left opens above the tracks. It has a row for the sample types, a row for each data type, with a checkbox that shows or hides its track and, when it is checked, the controls of the data type, and a row for the facet tables. It replaces the tabs, and the controls at the left that added columns to the facet tables. Mutations compared between groups can now be hidden too. For a dataset with samples, the mutation row has a choice between one row per sample and lollipops by data type, each with a small drawing of it. The panel is open in a new plot, to choose the options before the gene search, and closes when the tracks show. Whether the panel is open is kept in a saved session
- Differential methylation is a plot of its own, as differential expression is: the volcano, the enriched gene sets and, for a dataset with transcript counts, the isoform starburst are in panels side by side, each with its options in a menu. The gene sets of a DMR scan and the starburst start on a click. A gene set marks the DMRs or elements of its leading edge genes in the volcano. A session saved before still opens as it was, except that a starburst shown beside the volcano opens as a plot of its own, by a button.
- The enriched gene sets of a differential analysis are drawn as dots instead of bars, each at its normalized enrichment score with an area by the number of genes of the set and a shade by the share of them in the leading edge. The axis of the score is above the first gene set, and the collection is in the header of the plot.
- The precomputed differential expression of a single-cell cluster has the options of its volcano in a menu of the header, as the differential expression of sample groups does. Every gene can be hovered, and a change of a cutoff applies at once. It no longer has gene set enrichment, as the list only has the genes that passed the cutoffs of the precomputed analysis.
- The precomputed differential expression of a single-cell cluster shows the gene sets that are over-represented in the significant genes of its volcano, for the genes that are up and for those that are down. A change of a cutoff of the volcano applies to both plots, and a click on a gene set highlights its genes in the volcano.
- mds3 track: a region with many CNV shows the CNV of each sample, in an image when there are more than 2000, rather than a pileup of gain and loss. These CNV can be listed and downloaded, and a message tells when the server has omitted some.
- mds3 track: the tooltip on hovering over a CNV is the same as when showing one row per sample

Fixes:
- Cox regression: the warnings of a model name the variable and category, are also shown with univariate results, and cover a hazard ratio that cannot be estimated. An outcome without events is an error
- Regression of the variants in a locus: a cox analysis no longer fails when a rare variant has a very small p-value, or when all or none of its samples have the event; a small p-value of Fisher's exact test is no longer rounded to 0
- Cumulative incidence: a p-value of 0 from a permutation test is shown as <0.001 instead of <1e-16
- Rust: the pre-compiled binaries are only downloaded on linux x64, and are compiled from source on any other platform
- Genome browser plot: the choices of "One row per sample", lollipops or a numeric Y axis, the range of that axis, and the classes hidden from the legend of the variant track are saved in the plot state, so these are kept when a filter changes, and in a saved session
- Differential expression, methylation to expression links: the exact Wilcoxon p-values, of two groups of fewer than 50 samples each, no longer vary from run to run, and such a run no longer fails at random. Cached differential expression results of the Wilcoxon method are computed again
- Differential analysis: the violin and box plots of a row have all samples of groups that are defined by a filter, in a dataset with more than two levels of samples
- Groups menu and differential analysis of numeric dictionary terms: no longer slow in a dataset whose cohort filter is resolved by its API. The filter is resolved once for all terms with cached values of a query, instead of once for each term
- Sample view: the Dictionary tile of a sample without a value of any term says so, in place of an empty tile
- Search tab of a dataset with chat: a search without a match offers an "Ask the chatbot" button, and the text is sent to the chatbot only when it is clicked
- Chat: a dictionary term is also found by its name and value labels, not only by its description; a malformed response of the language model is no longer reused on a retry
- chat follow-ups, for term matching, response reuse and the Search tab
- mds3 track: in Safari, clicking a collapsed lollipop always expands it, and no longer opens the variants of a neighbor lollipop
- mds3 track, clicking a collapsed lollipop expands it in Safari
- Gene set enrichment analysis of a DMR scan with confounding factors: genes are ranked on the samples that the scan compared, without those that have no value of a factor
- The hover tooltip of the survival and cumulative incidence plots is a table, with aligned columns for the estimate and its 95% confidence interval. The interval is N/A where the survival is 0%.
- mds3 track: the rows of the CNV subtrack are sorted in the same way as when showing one row per sample. CNV that start at or before the view range are sorted by gain and loss, then by value.

DevOps:
- The route termdb/getSamplesByName is renamed to termdb/listSamples. Update a serverconfig or a dataset that uses the former names: features.disableFeature_getSamplesByName is now features.disableFeature_listSamples, and termdb.canGetSamplesByName() is now termdb.canListSamples()
- termdb/mds3 always returns CNV segments. The cnvDensity request parameter and response, and ds.queries.cnv.densityViewCutoff, are removed


## 2.243.1

Fixes:
- Embedding: a dataset session follows the options of the embedding page


## 2.243.0

Features:
- Sample view: the tree of the samples of a patient is a table, with a column of the sample type and a column for each assay that a sample of the patient has data of, such as DNA alteration, Gene expression and scRNA. A column marks the samples with data of its assay, which is that of one of the tiles of the assay, named in the tooltip of the mark, so that these are found without choosing each sample. A dataset may name the assay of a tile of a grid of terms (sampleView.termGrids[].assay), and add assays that are known by dictionary terms (sampleView.assays). A click anywhere in the row of a sample chooses it

Fixes:
- Embedding: the session of a dataset follows the token that the embedder gives with getDatasetAccessToken(), and a session keeps its expiration time when the page is loaded again


## 2.242.0

Features:
- Differential analysis of numeric dictionary terms: a dataset can name sets of numeric dictionary terms (termdb.numericDictTermDA) to compare between the two groups of a groups variable. One sample per patient is tested, with a rank-sum test, or with a signed-rank test of the patients that have a sample in each group. The result is a volcano plot of the effect size (Cohen's d) and the p-value of each term
- Groups variable menu: the methylation-expression links and each set of numeric dictionary terms are rows of the table of the samples with data, with the number of samples of each group

Fixes:
- Groups variable menu: the numbers of samples with data of a two-group analysis count the "Not in" group of a variable by the samples that it stands for, as the analysis does, and not by the samples of the other group
- GDC: after the server refreshes the GDC dictionary for a new data release, it keeps the supported chart types and the other settings that it derives from the dictionary, instead of responding to each termdb config request with an error until a restart
- Groups: the "Not in" group of a variable made from one group of a single condition, such as a group added from a chart, has the samples that are not in the group. The negation of such a filter was dropped when the filter was joined or normalized
- Filter: a negated list of conditions inside another negated list with the same join stays nested when the filter is normalized. It was merged into the outer list, which changed the samples that the filter keeps


## 2.241.0

General:
- IDC image viewer: get the patients and the imaging studies from the IDC REST API, and match them to GDC cases by project and submitter id, instead of downloading the GDC-IDC mapping file of IDC. A portal that embeds the viewer must allow requests to https://api.imaging.datacommons.cancer.gov

Features:
- Sample view: a patient that only groups its samples is shown above them, with the sample type of each, also when the samples are of one level or the patient has a single sample.
- Sample view: the patient of the samples is a sample to choose in the switcher, to show the tiles of the patient itself. A patient that is opened still starts with its first sample.
- Sample view: a tile for a grid of numeric dictionary terms that a dataset defines, such as the level of each protein in each cell type of a sample. It shows the values of the sample as a heatmap, each compared with those of the other samples, and lists the values of a column or row that is clicked.

Fixes:
- Single-cell sample table: with a filter or a cohort, it lists only the samples that have a plot or a result of their own, and no longer a sample that only has cells in a meta analysis result


## 2.240.0

Features:
- Sample aliases: a sample of a dataset can have other names, from the aliases column of the sampleidmap table of its db, as a JSON array of names. A sample is found by an alias in the search box of the app and in the sample picker of sample view. The aliases are shown in an Alias column of a table of samples (mutation track, the sample list of a bar, violin or box plot), under the sample name in the menu of one sample (mutation track, matrix), and after the sample name in the search results and in sample view

Fixes:
- Matrix: the automatic column width is based on the widths of the labels on the left and right of the cells, so that the plot fits its sandbox without a horizontal scroll that hides its right edge; there is less empty space on the left of wide row labels; the legend wraps within the plot width
- Matrix: the tooltip of a cell no longer flickers when the cursor is near the right edge and in the lower half of the window, where the tooltip was shown over the cursor

## 2.239.0

General:
- The dsCredentials entry type 'open' is no longer supported: the server stops at startup when an entry has that type; remove the entry, or replace it with a jwt, basic, or forbidden entry. An embedder that matches no entry of a route with entries is forbidden

Features:
- The name of a sample in a click menu or in a table of samples (mutation track, the sample list of a bar, violin or box plot, sample scatter, matrix) is a button that opens the sample in sample view, in a dataset with sample view; the separate buttons of the plots of one sample, such as Disco, are then not shown, as these are tiles of sample view. In a dataset without sample view, the name is a link when the dataset has a url of a sample, and the Disco button is shown as before
- Sample view: the disco plot tile of a sample that was assayed for genomic alterations and has none is shown as a blank tile that names its assays, instead of being left out
- Added more tutorials for the about tab: launching the sample scatter, running a cox regression, creating and summarizing a custom variable, and launching the sample matrix.
- Added a tutorial for the about tab: plotting a survival curve, reading it and comparing groups.
- Added a tutorial for the about tab: exploring the genomic alterations of a gene in the genome browser, from the Genome Browser chart button to its mutations, their samples and the legend.

Fixes:
- Sample view: in a dataset with cohorts, the variables listed for a sample are those of the selected cohort, instead of those of the first cohort
- Sample scatter: the chart button launches a prebuilt plot with the variables that the dataset sets for it, also when a plot of the same name was opened with other variables, such as from a URL or a session
- Methylation track: the columns are the CpGs or array probes that have data in the samples shown, each by itself when they fit and in bins when not, so that array data over a gene with few probes is no longer mostly gray; a missing value of array data reads "no data"


## 2.238.0

Features:
- The DNA methylation menu of a groups variable opens the isoform starburst plot, also when a DMR scan calls no DMR
- Each starburst panel downloads on its own, with its own legend, and its axis titles wrap to fit long group names
- A DMR scan and the isoform starburst run faster the first time, with the same results; serverconfig.dmrcateThreads sets the compute threads of a run (1 by default; 3 is about twice as fast as before)

Fixes:
- PDF downloads draw Greek letters, math symbols, subscripts and outlined labels as on screen, and wrap a long chart name
- A DMR scan with no DMR to plot says whether no CpG passed the FDR cutoff or no DMR met the CpG floor
- A DMR or methylation element over several genes offers methylation and expression at each of them, not only the first


## 2.237.0

Features:
- Sample view: ssGSEA and gene expression tiles show how similar the sample is to each group of the chosen term, by correlation with each group's average (nearest centroid).
- Users can select custom genes or gene sets.
- The Dictionary tile shows the dataset's key terms on its cover, and one sample when expanded.


## 2.236.0

Features:
- GSEA: search box over the gene set table, to filter its rows by gene set name

Fixes:
- GSEA: a click on a row of the gene set table selects that gene set after the table is sorted by a column
- methylation starburst: the log2 fold change axis is labeled on both panels, so a picture of the gene body panel alone keeps its label
- sample scatter: a numeric term collection, such as mutation signature, can be selected to color the samples, as the fraction of its members


## 2.235.0

Features:
- Tutorial feature added to the About tab in the mass UI. The tutorial cards launches a guide tour of the component or plot within the mass UI. The tutorials are configurable in the dataset file. See the README in `client/mass/tutorial`.
- Disco plot: a clicked SV or fusion offers, under its graph, the mutations of the sample around each of its two breakends, in a genome browser under the plot
- search for a gene in the gene expression tile of sample view, to show its rank among all genes
- scatter plot of two numeric terms: option to show the Pearson (R²) or Spearman correlation and its p-value below each chart
- scatter plot: linear regression option, for the straight line that the Pearson R² is of
- a gene searched for in the gene expression tile of sample view has an axis of its values over its box

Fixes:
- a vcf variant annotated as transcript_ablation is a snvindel
- a recovered session has the sc sample table shown or folded as saved
- scatter plot regression curve is fitted on the samples that are shown, without those hidden from the legend, and on their values when a min or max is set for an axis
- genome browser search does not turn on the methylation track


## 2.234.0

Features:
- Differential cell-cell communication: two sample groups of the groups tab can be compared by a rank-sum test of each ligand-receptor feature (an interaction, a pathway, or the totals) between the cell groups of a sample, on a dataset with ligand-receptor matrices (ds.queries.singleCell.LR). The volcano has controls for the feature type, the level of the cell groups, the sender and the receiver, and a dot opens the violin or box plot of its feature by the two groups
- Cell-cell communication variables: the variable search has a "Cell-Cell Communication" tab on a dataset with ligand-receptor matrices (ds.queries.singleCell.LR). A sender, a receiver and a feature type list the pathways, interactions or totals between the two cell groups, with the number of samples in which each is detected, and choosing one makes a variable for summary, scatter and survival plots, the sample matrix, the facet table, regression, data download and filters
- Sample view shows a tile for each term collection of a dataset, numeric or categorical, in place of the mutation signature tile
- Mass nav: the user tab of a dataset that requires authorization is labeled ACCESS/SESSION, so that it names the session options, and its middle row shows the access of the user: the phrase from the dataset, or the sign-in status. A dataset no longer sets the rows of this tab
- Methylation-Expression Links chart: a dataset's links between the methylation of a region and the expression of a nearby gene along the genome, with the strongest genes named on the plot, each opening the methylation track or a scatter of the two per sample (methylation as a fraction, expression on a log scale, two groups in their colors); an explanation, closed until asked for, of how the links are found and of what the score is; links of both directions where the dataset has them, negative and positive, with a choice of either and where the region of each lies for its gene (promoter, internal start site, gene body, outside the gene), which the links can be colored by, with over the plot the number of links at each place by direction, and a button per place for only its links; under a cohort filter, the links that hold in the cohort; where a dataset supports it, a new scan for links in the cohort or in two groups of the Groups tab, of either direction or both, links to the use of a gene's start sites, the links that only a few samples carry, the other genes that a link's region is linked to, and a survival plot by a linked region's methylation
- Methylation track: samples can be sorted by the use of one of the gene's start sites, and the height of the statistics rows can be preset, as the heatmap's can
- BrainImaging plot:
- Single-cell cell type fractions: a meta analysis plot of a dataset can have more than one cell type column (plot.cellTypeColumns[], in place of cellTypeColumn and cellType2label), and the fraction of each cell type of each column among the cells of a sample is a dictionary term. A column without labels gives a term for each of its cell types. A sample without cells of a cell type now has a fraction of 0, in place of no value

Fixes:
- Groups of samples listed by name (sample lists) now apply to a term of another sample type of the same specimen, e.g. tumor groups against a microenvironment term
- Sample view: the custom reference group of the gene set and gene expression outlier tiles works on a dataset without a sample db
- genome browser search does not turn on the methylation track


## 2.233.0

General:
- Server: updated the token signing and verification options

Features:
- New ligandReceptor term type: a cell-cell communication value of each sample for a pair of cell groups (an interaction, a pathway, or the number or sum over all interactions), read from the matrix files of ds.queries.singleCell.LR. It works in summary, scatter and survival plots and in filters when set in the plot state; it is not in the term search yet
- DMR scan: the confounding factors of the differential methylation volcano now apply to the scan, for a dataset with a CpG matrix of read counts; the model, the Δβ and the region view are adjusted for them, and a sample with no value of a factor is left out
- Methylation and expression by isoform: the isoform differential expression now runs the Wilcoxon test, which is faster than edgeR on large groups; a dataset's preferred method for transcripts still applies

Fixes:
- Differential expression: the Wilcoxon method now applies the CPM cutoff, as edgeR and limma do, so it no longer reports genes or transcripts below it
- Groups tab: on a dataset with patients and samples, a group whose filter joins a patient-level variable and a sample-level one, such as a translocation and gene expression, showed 0 samples and was left out of a new variable; its samples are now counted

DevOps:
- Run the Merge Change Log workflow on a push that changes release.txt


## 2.232.0

General:
- The serverconfig.jwt option and the runpp({jwt}) argument are no longer supported: the server stops at startup when serverconfig.jwt is set, and runpp() throws for a jwt argument
- A dsCredentials '*' entry is no longer the default credential of the datasets that do not match another key, and must have only a '*' route with jwt, forbidden, or open credentials that use the default header key, otherwise the server stops at startup

Features:
- Cell-cell communication: for a dataset with ligand-receptor results of single-cell RNA-seq samples (queries.singleCell.LR, e.g. from CellChat), a chord plot of a sample shows the significant interactions between its cell groups, by lineage or by subtype, with pathway and signaling filters and a table of the interactions of each sender and receiver pair. It opens from the "Cell-cell communication" button of the single-cell app and from a tile of the same name in sample view
- Sunburst: allow to adjust the number of rings shown on sunburst
- Server: a dsCredentials '*' entry is a server-wide credential that every request except the login routes must meet, with the embedder token from runpp({getDatasetAccessToken}) or an active dataset session, see server/src/auth/README.md; it replaces the serverconfig.jwt option


## 2.231.0

General:
- GRIN2: the grin2 binary also writes the table of every gene beside the cached result; cached GRIN2 results recompute once

Features:
- GRIN2: the download icon of the top-genes table opens a menu with a second line, "Download all N genes in output (TSV)", that downloads every gene of the analysis with the same columns as the table
- GRIN2: the top-genes table is now a TableBase (GRIN2TopGenesTable), so every column can be filtered as well as sorted, e.g. ">=10" in a subject count; its download no longer has an empty first column and follows the filters
- The methylation track shows each sample's isoform share of the gene (its top 5 isoforms and the rest) next to its expression
- The methylation track's statistics are two rows: mean β of each group with the gap between them shaded by direction, and the correlation with the gene's expression, within the groups when there are groups (each group's ρ pooled), faded where not significant
- The methylation track draws the DMRs of a two-group scan at their genomic length in a row under the heatmap, colored by direction, and cuts long column labels to fit with the whole label on hover
- Sunburst: selected wedges can be explored together or compared as groups of one or more wedges, regrouped by dragging, and saved as a custom variable,
- Sunburst and custome variable share the same menu of available data and analyses
- Methylation track: with two groups, the isoforms shown are those whose share of the gene differs the most between the groups, each with a Wilcoxon q (BH across the isoforms), and each has a gene-model row with a violin of its share per group
- Methylation track: a variable chosen in the track's menu annotates the samples as a column beside the heatmap and can sort them
- Methylation track: DMRs are shaded by the size of their Δβ, and the legend shows only the directions of the DMRs in view
- Methylation track: a group with fewer than 5 samples whose isoforms reach 1 TPM shows no isoform shares, and the legend says why; a sample under 1 TPM is a pale row of the share column
- Methylation track: an isoform's name can be selected and copied
- Splice junction track: with two groups, its own or those of the methylation track, each junction's share of its gene's junction reads is compared by a Wilcoxon test, BH-adjusted over the junctions of the locus the browser was opened on, and the legend explains the test in plain language
- Splice junction track: Details of a tested junction opens a violin of its share of the gene's junction reads beside the one of its read count
- Genome browser: "Export SVG with legend" in the More menu draws the block's legend under the tracks as SVG text and shapes
- Sample view: a Mutation signature tile, for a dataset with a mutation signature term collection such as ASH, shows the signature values of the sample as horizontal bars, the most abundant on top; expanded, it lists every signature with its full name left of its bar, its share of the sum, and those of value 0

Fixes:
- GRIN2: the top-genes table no longer shows a "GRIN2 top genes" label wherever the mouse hovers over it
- GRIN2: the top-genes table's "Restore row order" button is now "Reset table"; it appears when the table is sorted or filtered and clears both
- Barchart: hiding an overlay value from the bar click menu no longer shows an error, including for a term collection overlay
- do not call renderGSEA() when the subtab is hidden
- Custom variable menu: a row of the available data that only one group has data for no longer opens a plot; the samples with DNA methylation data of each group are counted in every element class, not only in the default one, so a group whose samples have methylation data in another class no longer shows 0; Differential DNA Methylation Analysis" is offered only when both groups have samples with methylation data


## 2.230.0

General:
- DMR scan: removed the genome-wide DMR plot and methylome profile, the genes/expression/literature panel, the gene-body loss expression test, and the matched-background correction; cached scans and gene-body results recompute once

Features:
- Add a drug sensitivity chart: select a sample from the chart button to see a radial bar chart; click a bar to see the drug's molecule structure and dose-response curves, or shift-click bars to overlay the dose-response curves of several drugs
- Methylation starburst plots one point per transcript, each against its own promoter and body methylation, on datasets with transcript expression counts; it has no gene-level mode
- DMR scan: a "Methylation vs expression by isoform" button shows the isoform starburst beside the volcano, with the volcano's axis style, plot height and colors
- Methylation starburst: highlight genes or transcripts by search, and a click menu with the methylation track and an isoform expression plot


## 2.229.0

General:
- hg38 gene set db: MSigDB 2026.2.Hs (anno/msigdb/db_2026.2.Hs) replaces 2023.2.Hs. Copy db_2026.2.Hs to anno/msigdb/ on every server, and to ppSupport/msigdb/ for the support-file download scripts and the container install, before deploying; db_2023.2.Hs is no longer used
- GSEA results are cached per gene set db file, so a result computed on one MSigDB release is not served for another

Features:
- Removed UI for AI chatbot in mass UI. Only the search functionality will remain in the search tab.
- Redesign sample view as showing a sample's data as a grid of tiles: Dictionary, Disco, methylation array, Brain imaging, Swimmer, Genome browser, Single cell, Whole slide images, ssGSEA, Gene expression, and prebuilt scatter plots that highlight the sample.
- Gene set analyses and the gene set browser use MSigDB 2026.2.Hs: Reactome 97, WikiPathways, GO and HPO updated in October 2026, and the new C9 computational perturbation collection
- GSEA and ORA requests record the MSigDB release they ran on

Fixes:
- A genome-level gene set db built by the current buildTermdb no longer stops the server from starting
- gene set enrichment with blitzgsea: the null distribution follows its fitted values, so the number of significant gene sets swings much less between runs of one analysis, and random scores give far fewer significant sets


## 2.228.0

General:
- GRIN2: a run now plans for 150 MB + 0.6 MB per 1,000 lesions (was 380 MB + 2.6 MB), so the per-run ceiling rises from 641,538 to 3,163,333 lesions. features.grin2maxLesions (default 250,000) still sets the cap; raise it to analyze more samples of large cohorts
- GRIN2: a run now plans for 170 MB + 0.45 MB per 1,000 lesions (was 150 MB + 0.6 MB), since the statistics step now peaks at about a quarter of its earlier memory on large cohorts, so the per-run ceiling rises to 4,173,333 lesions

Features:
- Allow selecting sample types in the genome browser, for every track of sample-level data
- Offer a search that opens a genome browser when no splice junction has been selected yet
- DMR volcano, with background correction: DMRs are also matched to background on their share of solo-WCGW CpGs, scored against a fitted null for each stratum, and called at FDR < 0.05 across the whole scan instead of at an unadjusted p < 0.05. The summary reports how well the null fits the background. Gene set enrichment of a corrected scan ranks gene bodies with the same matching.
- DMR region views, block tracks and aggregated downloads stay vector and keep every chart in SVG exports. Heatmaps get a Blue-White-Orange color scale.
- Methylation track in the genome browser: per-sample DNA methylation over the view range, with samples as rows and bins of equal CpG count as columns linked to their genomic position. The bins shrink on zooming in, down to single CpGs. With a gene, each bin is correlated with the gene's expression, and samples can be sorted by expression, group or mean methylation. With two groups, it shows the mean methylation of each and their difference. Opened from a DMR scan, it marks the bins inside a DMR that the scan called. Clicking a bin shows the gene's expression split by that bin's methylation. For datasets with CpG-level methylation: opened from a DE or DM volcano dot, on the region of a methylation hit that names no gene, and from the Genome browser chart, where it is shown after a gene or position search and turned off in the new Methylation tab.
- Junction track: an option in its CONFIG menu shows a heatmap of samples by the 20 most frequent junctions in view, above the junction discs.
- Methylation vs expression starburst: one point per gene, plotting the core-promoter and gene-body methylation change against the expression change between a volcano's two groups. With a gene set group selected, it also shows the gene sets enriched in expression, in gene-body methylation, and in the two merged when they move in the same direction. Opened from the DM volcano with "Methylation vs expression by gene".
- GRIN2 statistics run in Rust instead of Python, several times faster and with a fraction of the memory

Fixes:
- Show a genome browser track again at its earlier place when it is unchecked and checked again
- Show the mutations of the samples of filtered cases in the genome browser mutation track, when the filter is on a case-level term
- CERNO gene set enrichment no longer drops the gene sets that contain the top-ranked gene.
- GRIN2: p-values and q-values below about 1e-305 are reported, and rank their gene, instead of being left blank
- GRIN2: the constellation test (genes hit by 1, 2, ... lesion types) uses the order-statistic distribution of the GRIN2 R package, so its p-values are no longer too large
- GRIN2: the top-gene table shows exact subject counts, which were rounded to 3 significant digits above 999
- GRIN2: when one lesion type's last chromosome with a hit was the next type's first, the second type's genes on it are tested instead of being left at p = 1
- GRIN2: genes that share a name are counted separately, as in the GRIN2 R package, instead of all their hits going to one of them


## 2.227.1

Fixes:
- A disco plot of custom data, from the app drawer or runpp({disco}), renders again, instead of showing "this.app.vocabApi.create is not a function"


## 2.227.0

Features:
- Allow selecting sample types for splice junction terms, as for gene expression and DNA methylation terms
- The server reads bigWig files in process, with @gmod/bbi, instead of running python/src/bigWigSummary.py with pyBigWig, which is removed from python/requirements.txt
- A bigWig track shows "no data in view range" when no region in view has data, including a region on a chromosome that is not in the file or past its end, which was an error
- Add leafcutter as a method of differential splicing analysis, along with edgeR
- Aggregate matrix: draw a pie in each cell where a gene variant term meets a term of another type. A pie shows the variant classes of the samples in the cell. Its area follows the number of samples. Clicking a legend entry shows or hides a slice, shows only that slice, or shows all slices. The default pie sizes are fitted to the window when the plot is created. A matrix of only pies needs no gradient method and has no color scale. Additional work is planned.


## 2.226.0

Features:
- Allow selecting sample types for DNA methylation terms, as for gene expression terms


## 2.225.0

Features:
- Read bcf files in the server process, instead of with bcftools, which the server no longer requires
- Compute the pairwise Wilcoxon tests of a violin or box plot chart for its largest plots only, 8 by default: the number is a control menu input, from 2 to 30, sent as maxPairwiseTestGroups in the request; serverconfig.features.maxPairwiseTestGroups sets the default of a request without it. A message in the last row of the table says when plots are left out. The tests run in chunks of pairs
- The DMR scan calls DMRs in one genome-wide DMRcate run, which matches DMRcate 3.6.0. Choosing a chromosome filters the cached run, so switching chromosomes no longer refits the scan, but the first scan of a comparison, even of one chromosome, waits for the genome-wide run
- The DMR scan's y axis can show min smoothed FDR (the default), HMFDR, Stouffer, or Fisher
- The DMR scan applies the volcano's Min Δβ to its counts, Manhattan plot, browser track, and gene links. In the region view, DMRs below it and DMRs in artifact-prone regions are drawn in gray, with a note saying why
- The DMR scan's Statistics list each group's mean reads per CpG, with a warning when they differ by more than 1.5×
- The DMR scan's Manhattan plot and methylation profile can be downloaded, and a scan of one chromosome has a position axis in Mb
- A region view opened from the scan shows the same DMRs as the volcano, and shows an elapsed-time counter while loading
- Genome browsers opened from a methylation or splicing volcano open in genomic mode; promoter and cCRE hits open the genome browser instead of a region view
- The Groups menu no longer has a separate DNA methylation "Region (DMR) Analysis" option; open a region from a DMR scan hit instead
- The DMR scan hides its expression follow-ups on a dataset without RNA-seq gene counts
- A DMR analysis is stopped after 5 minutes, with a message saying what to change; serverconfig.dmrcateTimeoutMs sets another limit
- Support displaying SAK reports as PNG on lollipop and disco plots

Fixes:
- Removed unused Python code
- DMRs with p = 0 are counted as significant and drawn at the top of the volcano
- DMRs with no Δβ are left out of the scan's rows and counts


## 2.224.1

Features:
- After the server starts listening, its routes, middlewares, settings, and request handling are locked, so that none can be added or replaced
- When a child process is not allowed, the fisher and wilcoxon rust code runs in the server process as a wasm module, with its input and output in memory
- When a child process is not allowed, a dataset query that needs an HDF5, python, or R tool to validate is removed with a warning, instead of failing the dataset init
- Add serverconfig.features.disableFileCache, so that the server writes no file
- Add serverconfig.features.disableFeature_hictk, so that the hicdata, hicgenome, and hicstat routes are not set up
- Add serverconfig.features.disableFeature_custombedjfile, so that a bedj track reads only the track files of a genome
- Move the remaining server routes into route modules; the mds3 track requests termdb/mds3 instead of mds3

Fixes:
- More checks of request parameters, and route responses have a private Cache-Control header
- bump dompurify to 3.4.17 to resolve a dependabot alert


## 2.224.0

Features:
- Updated memory measurement tool to support custom memory fractions
- Allow memory measurement tool to simply report avaialble and used memory
- The violin plot and the numeric term summary of mds3 track samples compute the density curve in the server process instead of starting an R process for each request


## 2.223.0

Features:
- Remove the TF motif analysis that used FIMO: the runpp({fimo}) app, the TF motif tab of the legacy mds svcnv track, and the /fimo and /mdsgenevalueonesample routes; the genome fimo_motif setting, serverconfig.fimo, and the HOCOMOCO motif files are not used


## 2.222.0

Features:
- The server encodes bigwig, bedgraph, mds3 cnv density, sample genome-wide quantification, single cell plot, allelic imbalance (aicheck), bam pileup, bam track, LD track, bed and gene track, and violin plot rug and bean images with skia-canvas, off the main thread, so other requests are not blocked while an image is encoded
- Remove the unused node-canvas (`canvas`) dependency from the server and container deps, now that all server rendering uses skia-canvas
- Upgrade skia-canvas to 4.0.0, which installs its prebuilt binary from npm instead of downloading it from GitHub
- The server reads bigBed files in process, with @gmod/bbi, instead of running bigBedToBed, bigBedNamedItems, and bigBedInfo
- The server and its Docker image do not need the ucsc bigBed tools; serverconfig.bigBedToBed, bigBedNamedItems, and bigBedInfo are not used

Fixes:
- Adjacent bars of bigwig, bam pileup, and LD tracks do not show faint seams at a fractional devicePixelRatio
- Text that the server draws vertically centered, such as track names and "No data in view range", is placed as in a browser, about 1 pixel higher than before
- A server-rendered image that is too large for its devicePixelRatio is rendered at a lower one, instead of failing
- When the min and max of a bigwig track are the same, such as when the view range has only 0 values, the axis shows a single tick, such as 0 instead of two 0.000000 ticks, and the track label does not overlap it


## 2.221.0

Features:
- Mass UI now shows a `User` tab. Functions for saving, sharing, opening, and deleting sessions are now within the User tab. The tab also displays information about the accessible data per role.
- Added a generalzied memory measurement tool
- The server reads bam files in process, with @gmod/bam, instead of running samtools view, depth, and quickcheck; a gdc bam slice is read whole and is not indexed
- The server and its Docker image do not need samtools; serverconfig.samtools is not used

Fixes:
- The reads and coverage of a truncated gdc bam slice are of the shown region, not of the whole slice


## 2.220.0

General:
- Removed the unused bedgraphdot track type, with its bedgraphdotfile url parameter and /tkbedgraphdot route

Features:
- The server reads bgzipped, tabix-indexed files, the header of bcf files, and the genome fasta in process, with @gmod/tabix and @gmod/indexedfasta, instead of running tabix, bcftools view -h, and samtools faidx, so the tabix tool is no longer needed

Fixes:
- GRIN2 sizes its lesion cap from the memory limit of the container it runs in, instead of the host memory


## 2.219.1

Fixes:
- The /healthcheck response reads public/rev.txt and public/host-image.txt, and the /genomes response reads public/rev.txt, when requested instead of once at server startup, so pkgver and /healthcheck's hostImage match the files that a host rollout copies into a mounted public dir after the server has started

DevOps:
- Only the client package is published to the npm registry. The other workspace packages are private: the release workflow packs them as tarballs, which the ppserver and ppfull images install instead of the published packages. A host that installs @sjcrh/proteinpaint-server or @sjcrh/proteinpaint-front from npm will not get newer versions; use the ppserver or ppfull image.


## 2.219.0

General:
- support switching among different time origins on the swimmer plot
- a custom variable made from groups in the Groups tab, and the groups of the differential analysis input form, are defined by the filters of the groups; the server resolves the samples of each group and caches them
- a group made from a bar of a barchart or from cells of a facet table, and a filter added from a bar of grouped categories, are defined by the conditions of the bar or cells; no sample list is requested for them
- a saved session is marked with the form of its sample groups; a session saved before this version that lists the samples of a group is not opened, and its groups and plots have to be made again
- serverconfig.dsCredentials, as an object or as a credentials file path in serverconfig.json, is no longer supported and stops the server at startup; set process.env.PP_CREDS to the credentials JSON instead, or set PP_CREDS_FILE to a credentials file path and start the server with container/envHelpers.mjs

Features:
- dnaMethylation excludeSampleNamesMatching accepts a list of substrings, to withhold individual samples from differential methylation
- The volcano's wait message counts the elapsed time while a DNA methylation analysis runs
- Differential DNA methylation: the element class, the scan's chromosome and its background correction can be chosen before the first run


## 2.218.0

Features:
- add TableBase, an extendable table with sort, filter, paging, row selection and cell editing; the SC sample table is now built on it
- all server cache subdirs are declared in one cacheRegistry in CacheManager.ts, each with a type that sets its eviction defaults; every subdir is created at server launch, even when the feature that uses it is disabled
- serverconfig.features.cacheMonitor.subdirs is validated at launch: a subdir that is not in the registry, a subdir set to undefined, or an option other than maxAge, maxSize, skipMs, moveTo or fileExtensions now fails the launch instead of being used or ignored
- the daAnalysis cache subdir is no longer created or swept; a leftover daAnalysis dir may be deleted
- the extApiResponse cache subdir is declared in cacheRegistry and evicted by CacheManager after 365 days, which serverconfig.features.cacheMonitor.subdirs.extApiResponse may override; cached responses are now written directly under extApiResponse/, and the serverconfig.features.extApiCache values are no longer used as subdir names, so previously cached responses are not reused and the old subdirs may be deleted
- the snpgt cache subdir is declared in cacheRegistry and evicted by CacheManager after 30 days, which serverconfig.features.cacheMonitor.subdirs.snpgt may override

Fixes:
- the DMR plot shows the R backend toggle only in debugmode, and the server accepts the R backend only in debugmode
- differential methylation: a violin plot opened from a volcano hit shows the element that was tested, instead of the elements of another matrix that overlap it
- gene set enrichment on a differential methylation result ranks each gene by the mean of its promoters, instead of by its highest one
- differential methylation: a violin plot opened from a volcano hit is labelled with the unit of the values it shows, on a dataset whose promoter matrix and methylation terms use different units
- differential methylation runs on an element matrix that gives its chromosomes as a chrom_lengths attribute, as a CpG-level matrix does, instead of a chromosome per row
- serverconfig.cache_snpgt is no longer used, and may be removed from a serverconfig.json; snp genotype cache files are always written under [cachedir]/snpgt


## 2.217.0

Features:
- more dirs in the server startup check
- Add support for swimmer plot


## 2.216.1

Fixes:
- the server serves index.html and the cards from the proteinpaint-front package when they are missing from public/, and the front init logs a warning instead of exiting when it cannot add them to public/


## 2.216.0

Features:
- serverconfig.features.massSessionMaxBytes limits the size of a saved session, default 1MB
- a zero cacheMonitor.subdirs.massSession maxAge or maxSize disables the /massSession route
- use content-hashed bundle chunk filenames and notify when the loaded client code is outdated
- add container/runtimePosture.mjs, a CLI that reports on the container runtime settings
- in a container, envHelpers.mjs logs the runtimePosture.mjs report
- an optional env setting, see envHelpers.mjs, makes envHelpers.mjs exit before starting the server when the runtimePosture.mjs report does not pass
- envHelpers.mjs passes the node permission model settings as --permission and --allow-* flags, and logs the allowed paths, so that a node command does not need a writable node.config.json; a tsx command still uses node.config.json, in ./ or in the optional PP_NODE_CONFIG_DIR
- runtimePosture.mjs also reports on the app files

Fixes:
- refactor the user-keyed object maps, including the nested patient2st buckets and the step_gene() per-event sample buckets
- move the /massSession route setup to src/routes/massSession.ts
- save a mass session whose state has an embedder{} object
- minor rendering adjustment in scatterplot legend
- report a declared sjcrh package entry in the /healthcheck versionInfo.deps, without throwing when that package is not installed
- DNA methylation promoter, gene, and enhancer terms read the matrix named by elementForTerms instead of a CpG shard; only region terms, such as scan DMRs, read the shard
- a dataset whose CpG shard directory is missing or empty initializes and falls back to its element matrices
- the helm chart, the kubernetes and compose examples, and container/run.sh mount serverconfig.json read-only, and the helm chart and compose example default to the v2.215.0 images; the helm chart mounts its config map at serverconfig.json instead of copying it at startup, and runs as the image's app user
- run Rscript with --vanilla and python with -E -s, to use only the interpreter defaults
- the deps image build checks the permissions of the interpreter and tool dirs
- the full image generates the client bundle at build time instead of at startup, and the server and full image builds verify the app dir file modes


## 2.215.0

Features:
- New custom download menu includes options to download the descriptive stats and association tests in the bar chart, violin, and box plot.

Fixes:
- refactor the /bamnochr cache dir handling, and handle spawn errors
- remove run_fdr temporary files when Rscript fails


## 2.214.0

Features:
- Combine the `/termdb/rootterm` and `/termdb/termchildren` server routes, so that a `/termdb/termchildren` request without a `tid` returns the root terms

Fixes:
- A Slack notification from a server that was started with the `validate` argument, such as a pre-deploy trial run, is prefixed with `[validation run only]`, so that it is not mistaken for a startup error of the live server that it names
- A fatal dataset init error or exhausted init retries no longer throw a `ReferenceError` instead of posting the Slack notification, since `initGenomesDs.js` did not import `sendMessageToSlack`


## 2.213.0

Features:
- The `ppserver` and `ppfull` images, and any image built on them, run as the unprivileged `app` user (UID/GID 1000) instead of root. Bind-mounted files and dirs, such as the `tp` dir, `serverconfig.json` or a CA certificate for `NODE_EXTRA_CA_CERTS`, must be readable by UID 1000 (or by others), and a mounted cache dir must be writable by it. Another UID, such as the owner of the bind-mounted files, may run the images with `docker run --user <uid>:0`. With rootless podman, use `--userns=keep-id:uid=1000,gid=1000`. A Dockerfile that builds on these images and installs packages must switch to `USER root` for those steps, and back to `USER app` for the runtime. Kubernetes can use `runAsUser: 1000` and `fsGroup: 1000`, see `container/helm/values.yaml`
- The container `app-server.mjs` and `app-full.mjs` no longer rewrite the mounted `serverconfig.json`, which may now be mounted read-only; the derived settings are passed to the server with `PP_SERVERCONFIG_OVERRIDES`
- The url hosts for a spawned tool (straw, bigBedToBed, pyBigWig, samtools/tabix) can be configured with the optional `serverconfig.urlHosts[]`
- CI, the dev container and the request test server set `sqlCheck: 'throw'`, so a plain sql string fails tests instead of only logging a warning
- New `sql/no-unbound-sql` ESLint rule flags sql that is built outside of the `sql` tag from `server/src/sql.ts`; ruff S608 does the same for python, and rust sqlite statements are prepared from a `&'static str`
- Remote files by URL (e.g. custom tracks by URL) are disabled by default; set serverconfig.features.ALLOW_remotefilefromurl=true to allow them. When disabled, the custom track inputs only take a server-side file path and show "Remote file not supported on this server."
- A `"ssl": false` in serverconfig.json skips loading a local `./.ssl` dir when `allow_env_overrides` or `debugmode` is enabled

Fixes:
- Matrix: the streamed refs follow the sample ID display setting
- Facet: sample selection from table cells follows `termdbConfig.displaySampleIds`
- Hi-C: check the hicdata and hicgenome request parameters, including for a nochr file, and report straw errors per chromosome pair
- cache_index() and download_index() use the url host check, which handles more url forms
- The genesetEnrichment and genesetOverrepresentation routes check the geneSetGroup and num_permutations parameters, and use bound parameters in their sqlite queries
- The client-side `copyMerge()`, both the shared utility and `StoreBase.copyMerge()`, skips the reserved object keys
- Store the auth in-memory sessions in a Map keyed by dslabel and session id
- Check the keys and values of a request payload, and refactor the genome and dataset lookup
- The `encoding=json` URL query parameter no longer causes an error, and correctly JSON-parses all other query parameter values
- Check the format of a snplst or snplocus term cache id, and of a /termdb/barsql `ssid`
- In the test data response cache, only use a plain `get<word>` request key as a subroute name


## 2.212.0

Features:
- Lollipop: when a breakpoint has multiple partner breakpoints, clicking the disc would first show breakpoints diagram for users to select range, and below it show the corresponding fusion diagram and fusion event table.
- When no color term of coordinate terms are provided for the single cell scatter plot, the plot will still render with every data point as the reference instead of showing an error message.

Fixes:
- The SC app no longer scrolls to the top of the page when there is a state change within one of the subplots.


## 2.211.0

Features:
- Gene/isoform names carried by a request are validated against the genome gene db in an app middleware, before any route handler can query data with them, locally or against a remote api (gdc). Covers geneVariant (term wrapper, filter tvs, and a dt term tvs via its parentTerm), geneExpression, isoformExpression, pseudobulk and singleCellGeneExpression. A dataset whose data declares names outside the gene db opts out with `cohort.termdb.skipGeneNameValidation` (TermdbTest does so for geneExpression, since the hg38-test gene db is a stub)
- Gene db name/alias/isoform lookups are loaded into maps at server init and served from memory: `getnamebynameorisoform`, `getnamebyisoform`, `getNameByAlias`, `getAliasByName` and `get_gene2canonicalisoform` keep their statement shape but no longer query sqlite, so the per-request gene name check does not block the event loop. The genemodel json, the name prefix search and the coord/ideogram tables stay in sqlite. Costs ~1.1s and ~78MB per genome with a full gene db (hg38: 81.5k genes, 506k isoforms, 145k aliases)
- Descriptive stats for the overlay term appear in the violin and box plot legends.
- New README for the violin plot

Fixes:
- Restored violin label menu option to hide individual plots.
- refactor the cache_index() file paths
- Auth: the `termdb` credential sign-in requirement applies to more sample-level requests
- Auth: `/termdb/chat` sample search uses the same dataset access check as other routes
- Auth: consistent matching of the protected routes
- Mass session: fix deleting server-saved sessions, and check the session file path
- dofetch3: a request with a too-long URL is converted to POST only if it is a GET; a DELETE or PUT throws instead
- SQL: use bound parameters or checked names in constructed sql statements
- check the request chr, coord and url parameters


## 2.210.1

Fixes:
- The DMR scan track is served from the bedj cache like any other block track, instead of via DMR-specific server logic. The scan writes DMRs to a bgzipped, tabix-indexed BED and the volcano passes it as a plain `{type:'bedj', isCache:true, file}` track, removing `getScanDmrTrack()`, the module-level item cache, the per-chromosome reload, and the `termdb/dmrScanTrack` route.
- The bedj cache track index is published before its data file (in both write paths), and a competing writer's already-published file is never unlinked, closing races where a reader could see a data file with a missing/stale index.


## 2.210.0

Features:
- MAF filter: `value` mafFilterMode to filter on any numerical FORMAT field read as-is (e.g. a precomputed allele fraction, or matched-normal read depth); ds init now rejects a count-based MAF term pointed at a single-value numeric field
- MAF filter: mafFilterMode is now required on every dataset-declared maf filter term (ds init throws without it); a tvs saved before the requirement is still read as maf mode. The tvs UI keys on the term's mode, so the filterInit isMafFilter option is removed and GRIN2 and geneVariant render maf terms identically


## 2.209.0

General:
- MMRF requires files/hg38/mmrf/methylation/cpg/{chr}.h5 on the target host (~40GB), built by
- The cCRE track needs anno/encodeCCREtrack.hg38.gz (+ .tbi), ~11MB, built by

Features:
- DMR region analysis runs on datasets with no genome-wide CpG matrix, via per-chromosome CpG
- DMR analysis can be launched from the group menu, not only by clicking a volcano hit. The picker's
- dmrcate is 40% faster and uses 5x less memory on a genome-wide scan, with byte-identical output.
- The genome-wide DMR scan is an element class of the differential-methylation volcano: pick "DMRs
- A scan draws two figures beside the volcano, on one x axis: a Manhattan plot of every kept DMR,
- Both figures put the top 1,000 per direction on a hover-and-click layer. A profile bin reports its
- Hovering a DMR or bin on any of the scan's three figures rings what overlaps it on the other two:
- The genome browser opened from a scan keeps the scan's DMRs as a track wherever the reader goes,
- DMRcate's lambda, C and per-CpG FDR cutoff are exposed in the volcano controls for a scan, with
- "Genes, expression and literature" on a scan links every DMR to the genes it touches by
- Clicking a DMR opens a violin of that region per sample, or a genome browser on the DMR with the
- Three expression follow-ups, on the samples the methylation was measured on rather than everyone
- Scan controls: chromosome, background correction, and "Min CpGs per DMR" (default 5; 2-CpG calls

Fixes:
- dmrcate no longer emits thousands of false DMRs on a chromosome where NO probe passes per-CpG
- The element methylation getter returns values on the unit it advertises; a beta-unit entry was
- The DMR region view's errors are visible. It wrote them into a div the rx update loop empties
- DMR analysis no longer reports "Group 1 needs at least 3 samples" on datasets whose sample groups
- GSEA on a scan ranks the chromosomes the scan ran on. It ranked the whole genome regardless, so a
- Differential methylation works on a dataset whose only methylation backing is a CpG matrix; the
- GSEA's 500-gene ceiling applies only to a scan's gene-body ranking. It had been lowered from
- A proteome DAP volcano calls its single p-value an FDR again. The label is read off the term type,
- A genome-wide analysis refuses a chromosome whose CpG matrix shard is missing, naming it, rather
- The new routes check a chromosome list in a request
- consider filter0 when flattening GDC case-level data with multiple values such as age_at_diagnosis and primary_diagnosis


## 2.208.0

Features:
- The available aggregate methods for "size" and "gradient" are now dynamically fetched based on the selected column terms. Method selectors are only shown when valid terms are selected, and incompatible selections are disabled. User feedback is provided if methods cannot be loaded or are incompatible.
- The aggregate matrix route is no longer pseudobulk dependent and processes dictionary terms as well.
- The aggregate matrix plot renders dictionary terms as a section, displaying the bins or categories as the rows and the section name as the term name.
- Enabled new single cell numeric value termType for numeric color column terms. This new termType appears similarly to the scct termTypeGroup: within the SC app or when usecase.specialCase.type == 'singleCell'.

Fixes:
- reliably compute the codedate in healthcheck response
- avoid clobbered shared public/bin in a multi-instance setup, by making each instance generate and serve its own active/bin bundles

## 2.207.1

Fixes:
- do not show sample IDs in /termdb/sampleScatter route


## 2.207.0

General:
- Requires a rebuilt dependencies image. The matplotlib bump only reaches production once "Publish Dependencies Image" has run, and that workflow does not trigger on a merge to master: it fires on pushes to the deps-image branch, and requirements.txt matches its '**.txt' paths-ignore in any case. Start it manually with workflow_dispatch, then cut the release once it has committed the new deps tag into container/server/Dockerfile.

Features:
- Pseudobulk termdb handler allows selecting multiple terms at a time. Terms are displayed like pills and works with '.submit_lst()`
- This new handler functionality allows the aggMatrixInput and GeneExpInput transient plots to work with pseudobulk data as intended.

Fixes:
- GDC gene set enrichment: clicking a pathway returned a long RecursionError instead of the running-sum image. matplotlib 3.10.3 recurses forever in Path.__deepcopy__ on python 3.14, which breaks every savefig, not just this one; pinned to 3.10.7, where the in-progress copy is registered in the memo dict before recursing (matplotlib #29157, fixed by #30198). 3.10.3 also ships no cp314 wheel and was being built from source, so the image build stayed green and it failed at runtime instead.
- differential expression failed inside R with "'DE_method' must be 'edgeR' or 'limma'" when a wilcoxon run was forced onto the edgeR engine by having 8 or fewer samples in both groups, and with a missing-argument error when no method was supplied at all. The server now sends R the engine it actually selected.

DevOps:
- container/deps/Dockerfile now pins python3, python3-dev, python3-venv and python3-pip again, to the 3.14.6-1 / 26.1.2+dfsg-1 that r-base:4.5.0 currently resolves. r-base tracks debian testing/sid, so an unpinned python3 floats: it floated 3.13 -> 3.14 and broke matplotlib at runtime, after floating once before and breaking the hdf5 soname the rust binaries link against. Drift now fails the deps build instead of reaching production. These versions do rotate out of the archive; the comment above the pins carries the one-liner for reading the current ones, and the fix is to re-pin rather than to drop the pins.
- Local python venvs should be rebuilt on 3.14 to match. The gsea bug reproduced in production only because local dev was still on 3.13, so a 3.14-only failure could not be hit while developing. All of python/requirements.txt installs and imports on 3.14.6 (blitzgsea, pandas, pyBigWig and statsmodels build from source, no wheels yet): rm -rf ~/pppython && python3.14 -m venv ~/pppython && ~/pppython/bin/pip install -r python/requirements.txt


## 2.206.1

Fixes:
- in routes/termdb.config.ts, revert the change to sturcturedClone() from JSON.parse(JSON.stringify())


## 2.206.0

Features:
- GDC: Added detailed reporting to DE pre-analysis panel

Fixes:
- GDC differential expression with the wilcoxon method failed with a 502. The server image now installs libhdf5-310, the HDF5 runtime the rust binaries are linked against; its base image (r-base) tracks Debian sid, where libhdf5-dev has moved on to HDF5 2.x and no longer provides that soname.

DevOps:
- The rust build now fails if any extracted binary has unresolved shared libraries, instead of shipping one that cannot load.


## 2.205.1

Fixes:
- Improve run_rust so server error gets reported


## 2.205.0

General:
- the mmrf dataset keeps its own copy of the numeric filter code because it has no sqlite termdb, and is fixed separately in the sjpp repo; both changes must ship together or mmrf and the db-backed datasets will disagree about whether a complement group works

Features:
- Differential methylation has a group-building submission UI. DEinput is parameterized by config.termType, defaulting to geneExpression so every existing caller is unchanged; only the ds query that proves the assay is configured, the route the pre-analysis posts to, and the bulk/pseudobulk tabs differ between the two assays. Previously DM could only be reached from the Groups menu, since differentialAnalysis is the results view and requires groups to already exist, leaving an embedder with nothing to launch.
- Downloaded p-value tables contain every significant row rather than the most-significant maxInteractiveDots. The interactive table stays capped because the dot overlay does not scale past it, but a file has no such constraint, and a truncated export cannot answer "how many were significant". The download re-requests with the cap lifted; volcanoRender is not part of the differential-analysis cache key, so this reuses the cached analysis and only pays for a re-render.
- The delta-beta axis names the two groups, e.g. "delta-beta (NSD2 Higher - NSD2 Lower)" rather than "delta-beta (case - control)". Case and control are positional slots, so the old label gave the size of an effect but not its direction unless the reader already knew which group landed in which slot -- and the direction flips every biological conclusion drawn from the plot.

Fixes:
- tvs.isnot is honored for non-dictionary numeric filters, which covers geneExpression, isoformExpression, metaboliteIntensity, proteomeAbundance, ssGSEA, dnaMethylation, junction and pseudobulk. A negated filter previously selected the same samples as the un-negated one, so the auto-generated complement group built by flipping that flag came back identical to the group it complements, and a two-group analysis reported every sample as belonging to both. A sample with no value for the term joins neither side, since missing data is unknown rather than out-of-range.
- Prebuilt groups passed to the differential-analysis submission UI as config.groups[] are no longer silently dropped on any dataset offering both bulk and single-cell pseudobulk. The expression-source tabs render during init and fire their active tab's callback before the component's state is assigned, and the group-seeding step marked itself done before throwing on that missing state, so the seeded groups never appeared and no error surfaced.
- Element and gene counts in the volcano action bar and statistics panel are thousands-separated, so five- and six-figure counts are legible at a glance. The percentage in that panel is left alone rather than re-rounded.
- GDC: Enable hier clustering in volcano


## 2.204.0

Features:
- support rendering matrix sample ancestor label and line spans across descendant sample labels
- New input form for aggregate matrix. This input form will be expanded in later iterations to handle more term types and usecases.
- Differential methylation runs on any regulatory element class, not just promoters. ds.queries.dnaMethylation gains an elements{} map keyed by what the client sends as element_type, and several classes may share one HDF5 by declaring element_class, so offering cCRE promoters and enhancer classes costs no extra files. The legacy .promoter key still works and stays the default when element_type is absent.
- Volcano run provenance in downloaded p-value tables now records the element class, alongside group sizes and every statistical setting. Hit counts are not comparable across classes -- the same contrast gives ~2,300 significant elements on ENCODE cCRE promoters and ~78,000 on TSS windows -- so a count without its class cannot be reproduced.
- dnaMethylation platform flag: platform:'wgbs' disables the group-mean imputation the array path relies on. WGBS missingness is a read-depth threshold rather than a probe-set mismatch, so imputing a group mean where the truth is "not sequenced deeply enough here" fabricates signal.
- dnaMethylation terms can be served from an element matrix when a dataset has no CpG-level .file. A promoter-only WGBS cohort could previously run differential methylation but had no way to read one element's value for one sample, so no violin by subgroup and no scatter against expression, even though the numbers were already in the element HDF5.
- Differential methylation plots per-element delta-beta by default, and the log2 fold-change controls are hidden for it. fold_change on M-values is a difference of logits: it ranks elements correctly but says nothing interpretable about how much methylation changed, so a log2 cutoff would set a limit in units the plot never shows. The effect-size cutoff applies to delta-beta instead (default 0.1, a 10-percentage-point change).
- Datasets choose which element class differential methylation opens on, via ds.queries.dnaMethylation.defaultElementType. Without it the volcano starts on the legacy promoter matrix regardless of what else the dataset offers.
- elementForTerms nominates which element matrix answers dnaMethylation term queries. A term carries coordinates but no element class, so a dataset serving several classes has to say which matrix a coordinate lookup should read.
- excludeSampleNamesMatching withholds non-comparable specimen types from differential methylation at the single eligibility gate every DM path already filters through, and is loud about a pattern that matches nothing.
- dnaMethylation is accepted as a correlationVolcano feature type.

Fixes:
- bump esbuild to 0.28.2 to resolve arbitrary file read alert
- bump dompurify to 3.4.14 to resolve 2 dependabot alerts
- bump js-yaml to 4.3.1 to resolve quadratic CPU DoS alert (#240)
- bump postcss to 8.5.26 to resolve 2 dependabot alerts
- Region-based dnaMethylation terms take their unit from the matrix that serves them. An element matrix holding M-values was labelled "Average Beta Value", plotting values near -6 on an axis claiming a 0-1 scale.
- Differential analysis and scatter chart availability gate on the dnaMethylation getter rather than on a CpG-level .file, so a dataset offering only element matrices is no longer fully configured and unreachable.


## 2.203.1

Fixes:
- Fixes a false-positive cohort-change message on initial matrix render and corrects the message placement.
- matrix row-label editing is re-enabled. for geneVariant rows, allow per-row tw.q customizaton
- reduce test plan count for geneVariant survival term test
- cut down geneVariant tw size in state using trimGvTermsForSave as chokepoint
- remove unused concurrently devDependency
- bump fast-uri to resolve 2 dependabot alerts


## 2.203.0

Features:
- improve sv/fusion tw and tvs edit ui to show geneA-geneB breakpoint diagram
- Scatter hover now runs the shared cover/quadtree pipeline (client/dom/dataPointInteractions) that manhattan, GRIN2 and the volcano plots already use. The cursor picks the nearest dot rather than whichever one happens to be painted on top, hover rings mark exactly which dots the tooltip is reporting, and a click opens the standard action menu (Sample view / Disco / Met Array / Lollipop) instead of buttons injected into the tooltip body. The nested coordinate/color/shape/scale tooltip tree is replaced by the module's flat table, so a multi-dot hover lists one row per sample rather than counts per category; single-dot content is unchanged. settings.sampleScatter.maxTooltipRows (default 5) caps that table
- DataPointInteractionsOpts gains an optional toLocalCoords hook for plots whose points live inside a zoomed or panned <g>. Scatter passes pointer(event, serie.node()), which inverts the full screen CTM and lands in the untransformed space the quadtree was built in, so the tree is built once and never rebuilt on zoom or pan. Existing callers are unaffected
- DataPointInteractions gains destroy(), which detaches and then disposes of its click Menu. detach() alone leaves the Menu's div and its body-level listener behind, which matters for any caller that builds a new instance per render rather than reusing one

Fixes:
- GDC differential expression: a full cache pool (CACHE_BUSY) now actually fails the run. mapConcurrent has allSettled semantics, so the throw only ended its own chunk and the affected cases were written to the counts matrix as all-zero columns, then cached under the cohort hash.
- GDC differential expression: raised the gdcCounts cache pool from 100 to 200 pending entries, so a second concurrent DE run cannot exhaust it against a download concurrency of 60.
- GDC differential expression: a counts-matrix cache hit now reports the cases actually in the h5, read from the build report, instead of the pre-drop list. A run that dropped a case previously made every later run of that cohort fail in edgeR, or overstate its group sizes in wilcoxon.
- GDC differential expression: the bulk-download tar reader handles ustar prefix-split paths and skips pax/gnu metadata entries, and logs when a tarball yields fewer files than requested instead of silently falling back to one GET per file.
- Differential expression (wilcoxon): the counts matrix is read over only the selected sample columns rather than whole, so a small comparison against a large static counts file no longer allocates the entire genes x samples matrix.
- Volcano: the "others" sample group is scoped by the GDC portal cohort filter. vocabApi.getFilteredSampleList() now defaults filter0 from state, matching getFilteredSampleCount().
- termdb getsamplecount/getsamplelist call authApi.mayAdjustFilter() on the dataset-supplied filterSamples path, so a ds getAdditionalFilter() applies there too.
- Dataset uiLabels entries may be either a string or {label}; a shared uiLabel() accessor replaces direct lookups that would render [object Object] or throw.
- Volcano: the wilcoxon small-group caveat uses the dataset's own word for samples (GDC: cases).
- Table download: an empty download.fileName falls back to the date-stamped default name again.
- GSEA: the P value column is populated again. Both engines name the field `pval` — blitzgsea's dataframe column and cerno's output_struct — while the client and the response type read `pvalue`, so every gene set showed an empty P value cell in both blitzgsea and cerno mode.
- GSEA: the FDR column is populated again. blitzgsea's gamma fit does not converge for every gene-set size, and it hands the resulting NaN p-values to multipletests(..., 'fdr_bh') along with the rest; Benjamini-Hochberg sorts and takes a running minimum, so a single NaN makes every FDR NaN. On a 7309-set GO BP run over a GDC cohort, 185 NaN p-values blanked the FDR for all 7309 — and FDR is what the results table sorts and filters on, so the ordering was arbitrary too. gsea.py now recomputes the correction over the finite p-values only (354 gene sets in that run are below FDR 0.05); gene sets with no p-value were not tests, so they stay blank and stay out of the denominator.
- GSEA: a normalized enrichment score that is off the scale now reads ±∞ instead of an empty cell. blitzgsea computes nes as the normal quantile of the permutation p-value, so a p-value that underflows its gamma fit returns ±inf; pandas' to_json() writes null for inf and NaN alike, which made "beyond the null distribution" indistinguishable from "not computed". gsea.py now sends those two as strings, and the column header explains what the symbol means.
- dom/table: a barplot column renders the cell text when a value cannot be drawn as a bar (±Infinity, or a label such as 'NA'), instead of leaving the cell blank.
- geneVariant tw and tvs allows selecting aachange as refinement of class
- server getCategories apply opts.withMnames to gate mname returning to cutdown matrix payload
- GDC BAM slice download will not save 403 error text as a .bam file
- don't let a non-EXIF APP1 segment clear a found orientation
- tighten svgAttribute regex to a real attribute boundary
- Scatter: a geneVariant color term in groupset mode discarded the colors assigned in its edit menu. Those categories are keyed by group name, which matches nothing in term.values, so termdb.sampleScatter fell through to an ordinal scale and both the dots and the legend showed arbitrary colors — the predefined groupsets lost their meaning too (#e75480 mutated, mclass WT wildtype). The route now resolves the active groupset with get_active_groupset(), the same helper that produced those group names upstream in mds3.init. A recolor from the plot legend still wins over the groupset color. snp and categorical groupsets broke identically through the same line and are fixed with it. The lookup is wrapped, since get_active_groupset() validates and throws on a malformed groupset and nothing calls it upstream on the queries.snvindel.byisoform path — a color-only defect must not fail the whole scatter request
- Scatter: the hover neighbourhood reported dots that were nowhere near the cursor. Distances were measured after clamping both points into a box derived from xAxisScale.invert(0)..invert(svgw), but the axis range starts at the 80px axis gutter, so every sample in the rightmost 80px collapsed onto one x and the bottom 30px onto one y. The threshold was also a fixed 5/zoom with no relation to the rendered dot size: zoomed out it reached about 12 dot radii, zoomed in it caught only exactly coincident dots. A dot is now a neighbour when its rendered circle overlaps the hovered one, using the actual radius (8 * getScale), which is zoom-invariant and already accounts for scaleDotTW sizing, refSize and the search-match enlargement
- Scatter: a dot hidden by a legend click no longer opens a tooltip. SVG hit-testing ignores fill-opacity, so hovering an invisible dot used to report its visible neighbours
- Scatter: the cursor's forgiveness margin around a dot is a constant 3 screen px, and the hover ring a constant 2 screen px, at every zoom level. Both were previously measured in the plot's own coordinate space, so zooming in inflated them along with the dots — at 10x that is 30px of grab area around every dot and a ring that reads as a halo rather than an outline
- Scatter: the lasso's sample table pads the Info cell on rows that have no info. The header was appended once for the whole table while the cell was only pushed for rows that had the field, so any row without it came out one cell short and its values shifted left under the wrong headers. That table also formats its values now (geneVariant mname, dates, numeric rounding), matching the hover table, since both are built from one shared function
- dom/Menu: show2() flips the menu above the anchor point when it does not fit below, which show() already did. Without it a menu opened near the bottom of the window ran off-screen with no way to scroll to it on a page that does not itself scroll. This affects every show2() caller — the manhattan/GRIN2, volcano and cohort-volcano hover tooltips as well as scatter
- dom/Menu: destroy() removes the uniquely-namespaced mousedown listener the constructor registers on <body>. It previously removed only the menu's div, so every discarded Menu left a listener behind that outlived it

DevOps:
- ppgdc unit tests cover the STAR-Counts tsv parser and the tar reader in dataset/gdc/geneCounts.ts.
- gsea.py gains an offline selftest (python/test/gsea.unit.spec.js) pinning the infinity wire spelling and the FDR recomputation, and the client GSEAViewModel spec covers the reading half. The two are a cross-language contract whose failure mode is a silently blank column, not an error.
- dropped the `image-size` dependency, which has a published vulnerability, in favor of an in-house header decoder (server/src/utils/imageSize.ts) for the png/jpeg/gif/svg dimensions the img and regression routes report. Both call sites already hold the file as a Buffer, so the dimensions are now read from that instead of re-reading the file from disk.
- Scatter hover precomputes each dot's projected center and rendered radius once per attach, rather than recomputing them through the d3 scales on every mousemove. The broad-query radius scanned every sample per event and the cluster step scanned them again per hit, which put an O(n) sweep over up to 20000 samples on plain cursor movement
- scatterTooltip.unit.spec is rebuilt around the real axis geometry, with the range offset by xAxisOffSet. Its predecessor exercised the now-deleted distance() through a mock whose range started at 0, which is exactly what hid the edge-clamping bug above; the new cases pin the neighbourhood radius, the per-dot scaleDotTW radius, and the constant screen-pixel cursor margin and hover ring across four zoom levels. Both margins are asserted against their constants rather than literals, so the property under test is that they do not change with zoom. scatter.integration now asserts groupset fill colors instead of category labels alone


## 2.202.0

General:
- the GDC dataset (ppgdc) must be deployed together with this server release: the DE counts module in ppgdc depends on four new server helpers injected through refs.dsHelpers (run_python, cacheOrRecompute, cacheFilePath, generateHash), so a newer ppgdc image on an older server would come up unable to build its counts matrix. In the other direction an older ppgdc image is harmless — it simply does not declare rnaseqGeneCount, and the differential expression UI does not appear
- GDC differential expression is gated behind serverconfig.features.gdcDE and is off unless that flag is set, so this release changes nothing for GDC until an instance opts in. When it is on, three further flags tune it: gdcDEmaxCases (default 1500, bounded by matrix memory), gdcDEconcurrency (default 60 concurrent bulk requests, up from an effective 20) and gdcDEbulkChunk (default 3 files per bulk request, set to 1 to disable bulk fetching). The concurrency default triples request load on the GDC API relative to the previous per-file download path and can be dialed back per instance

Features:
- Differential expression now works for datasets that have no static counts HDF5. ds.queries.rnaseqGeneCount may supply buildCountsFile(samples, q) instead of .file, and termdb/DE calls it after the sample groups are resolved — the matrix is built for exactly the samples being compared, and only after the group validation that would otherwise reject the request. Samples whose counts could not be fetched are dropped from both group name arrays, since edge_newh5.R fails hard on a requested sample missing from the HDF5. This is what lets the GDC dataset assemble a raw-counts matrix on demand from its open-access STAR-Counts files; ds.queries.geneExpression cannot be used for DE because it serves uqFPKM, already normalized, while edgeR and the rust wilcoxon pipeline both need raw counts
- ds.queries.rnaseqGeneCount may declare defaultMethod to preselect a DE method in the client's method radio. It only reorders the options, so every method stays selectable and the small-cohort branch (which does not offer wilcoxon below 8 samples per group) is untouched. Datasets that do not declare one are unchanged on the wire: termdbConfig.queries.rnaseqGeneCount stays `true` and only becomes an object when a preference exists. GDC sets wilcoxon, which takes a 1370-case cohort from 119.5s to 4.7s — edgeR's cost grows super-linearly on lopsided groups because filterByExpr keys its CPM cutoff off the smaller group, so at 1356 vs 14 roughly twice as many genes reach estimateDisp
- Cut the cold build of an on-demand counts matrix roughly in half, measured over 300 cases: 16.6s of download and parse with per-file GETs at concurrency 20, versus 8.3s with bulk fetching at concurrency 60. Two changes that only work together — GDC serves single files uncompressed but POST /data with two or more ids returns a gzipped tarball at about 4x fewer bytes, and that compression is what moved the bottleneck off the wire so concurrency could scale again. Raising concurrency alone used to make throughput worse (55 to 47 MB/s from 20 to 80 connections). A third of the gain is a rewritten STAR-Counts parser: only two of the nine columns are needed, so it scans for the tabs it wants rather than splitting every line into nine strings, 28.8ms to 9.3ms per file with output verified identical
- New gdcCounts subdir in cacheJobPolicies, holding per-case counts vectors keyed on the file id and a digest of the gene axis they are aligned to, so a data release that changes the gene model misses rather than serving a vector aligned to the wrong axis. Unlike the existing analysis subdirs these are many small fetches rather than a few heavy computes, so maxPending is set above the download concurrency and the real throttle is mapConcurrent; eviction is registered automatically by CacheManager as for any other entry

Fixes:
- Reading the counts matrix in the rust DEanalysis pipeline was doing one strided HDF5 read per sample. The matrix is stored genes-by-samples and contiguous, so each per-sample slice scattered roughly 59k tiny reads across the dataset — 28.8s of system time on a 1370-sample cohort, against 0.03s to read the same matrix whole. Combined with an O(n^2) sample lookup that allocated two Strings per comparison, and a build-then-transpose that copied the whole matrix a second time in f64, this made the engine 33.4s where the statistics themselves account for about 3s. It now does one bulk read, a HashMap lookup and builds the output directly in the orientation the caller wants: 33.4s to 3.0s with bit-identical output, and CPU utilization rising from 114% to 258% because the work was I/O-blocked and its own threading never engaged
- /termdb?getsamplecount=1 dispatched straight into the sqlite implementation and threw "Cannot read properties of undefined (reading 'tableColumns')" for any dataset without ds.cohort.db, leaving group sample counts stuck on "Loading..." for GDC and MMRF. It now branches on ds.cohort.termdb.filterSamples the same way getSampleList already did, and reports the count using the dataset's own uiLabels vocabulary
- buildGroupValues discarded every sample supplied by a dataset without a sqlite termdb. Those datasets key samples by uuid string, which getSampleList already returns for them, but the Number.isInteger guard skipped them all — so a two-group comparison resolved to zero samples on both sides. A string sample id is now taken as the sample name itself. Sqlite datasets are unaffected: a string still has to survive the allSampleSet membership check, and non-integer numbers are still skipped. Diff-methylation shares this resolver and gains the same capability
- The mass groups tab did not pass filter0 when resolving group membership or counts, so datasets that scope every query by a portal cohort filter enumerated the entire dataset instead of the active cohort. On a GDC breast cohort a group filter returned 25,759 cases in 37.9s where the correct answer was 2,802 in 4.8s — both wrong numbers on screen and a needless full-dataset scan on every group edit
- Sample counts in the groups table, the custom-variable menu and the differential expression pre-analysis panel were hardcoded to say "samples" where a dataset's uiLabels calls them cases, and the pre-analysis panel had no header in the groups-menu path — only the DEinput path had one. Its counts are a subset of the group sizes, covering only samples that actually have expression data, so without the header a GDC group of 1570 cases showing as 626 read as a bug. The header now lives in renderPreAnalysisData so both entry points get it
- Restore the #SAMPLE column in the differential expression group builder, disabled behind a TODO pending sample counts for non-sqlite datasets. It is filled asynchronously so one slow count does not hold up the table
- A dataset-level failure while assembling an on-demand counts matrix was absorbed by the per-case skip path, which is meant for the occasional unavailable file: a cache directory problem silently produced a one-column matrix from a 36-case request and wrote a perfectly valid HDF5 that the engines would have analyzed. The run now fails once more than 10% of cases cannot be loaded, and reports the underlying errors rather than only the sample ids. A full cache compute pool is likewise treated as a reason to fail the run rather than to drop cases, since dropping them quietly changes which samples the comparison ran on
- edge_newh5.R reported per-step timings that did not sum to the wall time, because estimateDisp — the dominant cost, 39.7s of a 64s run at 1370 samples — was the one major step without a timer. Instrumentation only; results are unchanged
- stopping unrelated mass actions (like closing a sandbox) from aborting in-flight plot requests


## 2.201.0

General:
- ds.queries.singleCell.geneExpression.get() now takes (q, sample, gene) instead of a single reconstructed object, so callers forward their own request and the getter can read auth and abort off it. The GDC dataset (ppgdc) supplies this getter, so its deployed image must be updated together with this server release — an older ppgdc image would come up with a getter of the wrong shape and single-cell gene expression would break. As a consequence GDC now sends sessionid/token on the scrna gene-expression request where it previously sent none; that endpoint is open-access today so behavior is unchanged, but this is the path that would carry credentials for controlled-access data

Features:
- New aggregate matrix plot and route. The aggregate matrix is a data- and term-type-agnostic visualization that renders aggregate values for term × term combinations, encoding each value by either color or dot size. The current prototype is suited for pseudobulk data with the architecture to support more data sources. Additional features will be added later.

Fixes:
- Screen the sample id in the built-in single-cell getters before it is used to build a file path: /termdb/singlecellData accepted any non-empty string as q.sample.sID/.eID, which is not sufficient validation for a value that becomes part of a path under tpmasterdir. It is now screened with illegalpath(), matching how termdb.singleSampleMutation already screens its sample name, and the check sits at the getters so every caller is covered rather than only the HTTP route
- Add the missing request validator for /termdb/singleSampleMutation: the declared string|number sample is normalized to a non-empty string at the route boundary, so a missing or repeated ?sample= returns a 400 instead of a TypeError 500, and per-getter input handling no longer diverges between the native and GDC getters

DevOps:
- A dataset entry may now be a folder holding an index.ts (dataset/<name>/index.ts) as well as the existing dataset/<name>.ts form; emitImports.js collects both, so a folder-form entry stays in the dev server's tsx watch restart graph


## 2.200.0

General:
- the GDC dataset (ppgdc) must be deployed together with this server release: the server no longer wires any GDC query behind a .gdcapi or src='gdcapi' flag, so every GDC query getter — including single-cell gene expression — is now supplied entirely by the ppgdc dataset, and an older ppgdc image would come up missing them
- this release also moves GDC's remaining client-side behaviors and its launch-time caching gate onto dataset-declared flags (termdb.limitDictTermSamplesToMutated / .hidePlotDocumentation / .gbRecreateBlock, matrix.removeEmptySamples / .sortDictTermsFirst, init.notReadyMessage). These are declared in ppgdc's gdc.hg38.ts and ppmmrf's mmrf.hg38.ts, so an older ppgdc/ppmmrf image on this server would silently lose those behaviors — most importantly the "server has not finished caching the case IDs" gate

Features:
- Relocate the last GDC-specific query logic remaining in the server — the single-cell gene-expression getter (gdc_validateGeneExpression) — into the ppgdc dataset, and drop all remaining .gdcapi / src='gdcapi' flag dispatch from the server, so GDC is now a pure hook-based dataset like MMRF with no GDC branch left in server/src outside comments
- Retire the redundant GDC useFilter0 assay-availability path: sample scoping now falls through to the same generic ds.cohort.termdb.filterSamples hook the MMRF dataset uses, removing a GDC-specific branch and a duplicate filter conversion from shared server code
- Delete the bespoke GDC types from shared/types: SingleCellDataGdc, SingleCellGeneExpressionGdc, SingleCellDEgeneGdc, GDCSingleCellPlot and the GdcApi flag mixin are gone, merged into plain SingleCellData / SingleCellGeneExpression / SingleCellDEgenes. The src:'native'|'gdcapi' discriminant is removed from singleCell.data, singleCell.geneExpression and singleSampleMutation — every one of these now dispatches purely on whether the dataset supplied a get(), and the folder/plots requirements the union used to encode are enforced at init with clear errors instead
- Replace the last dslabel=='GDC' branches on the client with dataset-declared termdbConfig flags, following the existing maxAnnoTermsPerClientRequest precedent, so no plot special-cases a dataset by name

Fixes:
- Single-cell app: restore the experiment-ID link in the sample table to the generic termdbConfig.urlTemplates.scrnaExperimentId template used by the legacy single-cell plot, instead of a hardcoded portal.gdc.cancer.gov URL behind a dslabel check
- Seed singleCell.geneExpression.sample2gene2expressionBins for datasets that supply their own getter; termdb.getDefaultBins reads it unconditionally and only the built-in getter used to create it
- reorder error handling and improve data processing in MassCumInc class


## 2.199.0

General:
- the GDC dataset now supplies its own query getters; a deployed GDC image (ppgdc) must be updated together with this server release
- the GDC and MMRF datasets (ppgdc, ppmmrf) now declare their chart lists via isSupportedChartOverride{} and rely on this centralized step; their deployed images must be updated together with this server release

Features:
- Untangle the GDC querySamples_gdcapi() server path: split the getData/dictionary-term and variant2samples sample-query entry points so getData calls queryDictTermData_gdcapi instead of the mutation-oriented querySamples_gdcapi, drop a shared-request mutation, and extract a unit-tested ssm-occurrence field builder
- Centralize sample-id-to-display resolution on ds.cohort.termdb.q.id2sampleRefs() with a uniform native/GDC implementation, removing the GDC-specific __gdc coupling from termdb.matrix.js and termdb.cluster.ts
- Move GDC-specific server code out of the server package and into the GDC dataset (ppgdc), wiring each GDC query through a dataset-supplied getter — the same hook pattern the MMRF dataset uses — instead of hardcoded gdcapi branches
- Add a shared flattenCase helper as the single flattenCaseByFields definition used by both the GDC and MMRF datasets, replacing three divergent copies
- Centralize supported chart-type setup into a dataset-agnostic setSupportedChartTypes() step, extracted out of server_init_db_queries() and run from mds3.init.js validate_termdb() so every dataset — including non-sqlite ones (GDC, MMRF) — flows through the shared ds.isSupportedChartOverride{} mechanism
- Add allowlist mode via the new Mds3 supportedChartsFromOverrideOnly flag: curated datasets opt out of the shared defaultCommonCharts and declare their complete chart list through isSupportedChartOverride{}

Fixes:
- select a deterministic diagnosis entry for GDC CNV views (matching the matrix and summary plots) and reduce multi-valued case fields to a single value so they no longer serialize to an empty object for the client
- fix the GDC term total-size query treating integer/float terms as categorical, which built the wrong aggregation query for numeric terms
- de-duplicate the GDC pp-filter to GDC-filter converter, correcting OR-joined root filters, multi-range numeric filters, and terms carrying both values and ranges
- remove unused private class members in numeric tw handlers


## 2.198.0

Features:
- Implemented new 'pseudobulk' termType.

Fixes:
- Reorg GDC termdb dictionary init to use the ds.termdb.dictionary.build() hook, moving the builder from server/src into the ppgdc dataset
- Unify dataset init recoverable-error handling: retry now keys off ds.init.recoverableError alone, removing the GDC-specific ds.init.step === 'gdcBuildDictionary()' special-case from shared server code
- Keep dataset .ts sources alongside generated .js (dedupjs.sh) and drop the dedup step from the cjs script, so split dataset modules survive SJ-host deploys (Node 24 runs .ts directly)
- Move dataset launch-time case-sample caching into a uniform ds.preInit.cacheSamples() hook: mds3 init now dispatches caching generically (dropping the ds.label=='GDC' hardcode in mds3.init.nonblocking.js), so each API-based dataset owns its own caching (GDC's gdc.initCache relocated to the ppgdc dataset)
- Route GDC dictionary term data through the ds.cohort.termdb.dictionary.get() hook, removing the GDC-specific getSampleData_dictionaryTerms_v2s path (and its variant2samples fallback) from shared server code
- accept a GDC_API argument for IDCViewer to avoid CORS error in prod when requesting /cases data


## 2.197.0

Features:
- GSEA plot refactored into the MVVM pattern for improved maintainability and scalability.
- GRIN2 - ITD (internal tandem duplication) support: a new ITD data-type checkbox, per-sample lesion conversion, and Manhattan/table rendering. Enabled automatically for any dataset that declares an itd query; unchecked by default like fusion/SV.

Fixes:
- ensure that zero is not duplicated in the getInterpolatedDomainRange() color scale helper
- correctly handle key events in max sample input in matrix controls
- GRIN2 - Manhattan plot rendered no dots for lesion types outside the built-in gain/loss/mutation/fusion/sv set (e.g. ITD): lesion types are now discovered from the result columns and colors derive from the shared dt2lesion map, so any current or future data type renders.
- GRIN2 - Manhattan plot clipped the most-significant (q=0) genes above the plot area; the y-axis maximum now accounts for the zero-q placement so top hits stay visible.
- Reorg GDC termdb dictionary init to use the ds.termdb.dictionary.build() hook, moving the builder from server/src into the ppgdc dataset
- Unify dataset init recoverable-error handling: retry now keys off ds.init.recoverableError alone, removing the GDC-specific ds.init.step === 'gdcBuildDictionary()' special-case from shared server code
- Keep dataset .ts sources alongside generated .js (dedupjs.sh) and drop the dedup step from the cjs script, so split dataset modules survive SJ-host deploys (Node 24 runs .ts directly)


## 2.196.0

Features:
- Single cell scatter plot now accepts two single cell gene expression terms for plotting. The option to add a color term is disabled if an overlay term is present.
- New client unit and integration tests for the single cell scatter were added. New server unit tests for the plot route were also added.
- GRIN2 - MAF filter (tumor VAF / total-depth / alt-depth) support for GDC, matching non-GDC datasets
- GRIN2 - hypermutator per-sample cutoff for SNV/indel and CNV, excluding a sample from a data type when its raw record count exceeds the cutoff
- GRIN2 - CNV classification unified across log2ratio, segmean, copyNumber, and categorical quantification, with per-type thresholds for mixed cohorts
- GRIN2 - CNV-segment controls: multi cnv-type selection, categorical class checkboxes, and clearer reporting; clearing all consequences/classes now sends "none" of that data type
- GRIN2 - refactored the general route (main.ts split into lesions.ts and memory.ts; typed processing summary)

Fixes:
- GRIN2 - CNV hypermutator cutoff now defaults to off; the previous default silently dropped whole-sample CNV on dense native segmentation data
- GRIN2 - MAF validation resolves the FORMAT definition from q.format so the filter runs on GDC (whose FORMAT is not under byrange._tk)
- GRIN2 - client hypermutator inputs guard against a cleared field (NaN), falling back to the configured default instead of disabling the cutoff server-side
- GRIN2 - Linux available-memory parsing tolerates free -m format shifts, falling back to os.freemem instead of producing NaN in the lesion-cap math


## 2.195.0

Features:
- Improved GRIN2 snvindel fetch performance and reporting by pre-filtering to open access only projects. Bounded concurrency with concurrencyLimiter.ts
- Ported gdc.mafBuild from Rust to TypeScript and bounded it with the concurrencyLimiter fixed-size logic
- CohortMAF: Removed old Rust code and ported the rust watchdog timer to typescript


## 2.194.0

Features:
- Using ssm batch get in GRIN2 to speed up GDC fetch performance


## 2.193.0

Features:
- The single cell routes were reorganized into server/src/singleCell (see server/src/singleCell/README). Each route includes the new validation method, checker, to match ongoing efforts to improve route stability and maintainability.
- Filtering cohort level terms in the SC app (i.e. parent header) is applied to all meta result subplots. This ensures the data in the plot matches the samples found in the sample table.
- New integration tests in the barchart and box plot for single cell cell type and single cell gene expression terms.
- 'cells' instead of 'samples' will appear in the barchart title when a single cell term is present by default.
- Imroved GRIN2 CNV support by allowing datasets to declare the way their CNV data is quantified via type
- GRIN2: Adding support for GDC sample querying
- concurrencyLimiter.ts: Added support for a bounded, fixed list case
- GRIN2: Enable skipping of specific dt types in both GDC and non-GDC fetches
- GRIN2: per-type CNV selection with drop reporting

Fixes:
- combine tid2value with pp filter for mds3 tk bug fix


## 2.192.0

Features:
- The plot filter in the SC app is enabled, allowing users to filter samples by cohort level terms
- In meta analysis results subplots in the SC app, users may use cohort level terms to overlay, divide by and/or filter the cells. The server routes now ingest global and local filters for this purpose.
- All single cell, sample scatter, and descriptive stats routes were converted into the new server/src/route code pattern
- Extended MAF filter to support allelic-depth filtering

Fixes:
- aarange=[a,b] to zoom in on block protein mode


## 2.191.9

Fixes:
- send x-forwarded-* headers in the request for GDC MAF data


## 2.191.8

Fixes:
- forward the end user's real User-Agent (x-forwarded-agent, else the request user-agent) onto the GDC cohort MAF file downloads instead of a hardcoded browser User-Agent


## 2.191.7

Fixes:
- fix GDC cohort MAF multi-file download failures against stricter GDC environments (e.g. qa-int): send only auth and a User-Agent on the file downloads, reuse keep-alive connections, retry mid-download connection drops, and make download concurrency configurable via serverconfig.features.gdcMafConcurrency
- improve GDC MAF per-file download error reporting to surface the real HTTP status and transport-level cause
- make the gdcmaf process watchdog timeout configurable via serverconfig.features.gdcMafMaxElapsed


## 2.191.6

Fixes:
- fix the GDC MAF rust code to limit HTTP connection reuse and improve error handling


## 2.191.5

Fixes:
- make the fatal error message consistent on initial validation and retries
- do not show regression chart buttons in the Correlation Plot tool


## 2.191.4

Fixes:
- stop mds3 init retry for any validation step error that is non-recoverable


## 2.191.3

Fixes:
- tk.hiddenMclassDt to streamline handling of special flags for snv-/cnv-only views


## 2.191.2

Fixes:
- render control inputs even when there is a correlation plot error, to allow a user to fix a config/setting error
- avoid showing stale numeric edit input values by always resetting the referenced tw and q objects in a numeric edit handler instance


## 2.191.1

Fixes:
- force a rust version bump


## 2.191.0

Features:
- GRIN2: Refactored client code into MVVM pattern. Removed custom cache handling logic and used cacheOrRecompute module instead
- Covered server/src/utils/test/sampleGroups.ts and closed gaps in server/src/utils/test/cacheOrRecompute unit tests
- Moved volcano rendering from Rust to Node.js skia-canvas
- Generalized concurrency limiter and covered it with unit tests.
- Improved unit test coverage of renderVolcano.ts

Fixes:
- enable cubic spline for gdc numeric terms


## 2.190.2

Fixes:
- add type definition to support getter function in ds.assayAvailability{}


## 2.190.1

Fixes:
- implement a unique plot-level vocabApi to cancel fetch requests only for affected charts and child components
- compute the currBin.label and stopunbounded when the number of bin entries exceeds the maxNumBins
- show the barchart legend even when there are no rendered visible chart data


## 2.190.0

Features:
- Added data-agnostic json-based caching framework
- Added a limit for the number of pending cache requests.
- For large-scale single cell plots, the server now renders the image. The scatter and single cell plot server requests were decoupled. Decoupling is the first step in future plans to allow cohort level filtering via local plot filter.
- Buttons for shown plots appear in the sample table of the SC app when a plot button is clicked. This allows users to see what plots are available. On click, the page scrolls to that plot.

Fixes:
- show Loading on selecting a term into regression ui
- non-dict numeric terms now defaults to mode=discrete with median cutoff as regression input terms
- Refactored the SC app SectionRenderer code to detach and reattach plots when groupBy changes. This optimization prevents unnecessary dispatches and state changes.
- Now properly display non-PMIDs or non-DOIs in sampletable.js


## 2.189.0

Features:
- Enabled tooltip hover, GSEA support, and nicer group labels in GDC SCCT


## 2.188.1

Fixes:
- Make sameLegend optional


## 2.188.0

Features:
- Meta analysis results are incorporated into the SC app. The results appear in the first row(s) of the sample table.
- Added quadtree hover support to cohort volcano. Added support for different shapes in quadtree hover
- Improved diffMeth.R performance dramatically by removing slow h5 file reading option. Added ability to close Volcano p-value table

Fixes:
- prevent loading unauthorized prebuild scatterplot
- quick fix to hardcode to pull sample-level values for mds3 tk sample table to work with patient terms


## 2.187.0

Features:
- Added support for cache id in the promoter volcano. Scatter plot now uses same hover detection as other plots. Other improvements

Fixes:
- bug fix to display actual breakpoints in mds3 tk sample table, for samples with multiple fusion events


## 2.186.0

Features:
- Now using common quadtree approach in volcano and manhattan plot
- In the SC app, dataset defined sample images now appear as an optional plot. The plot button will either appear as 'Image' or the dataset defined label.
- The functionality of the 'Differential expression' plot button is restored. The recent changes to the server response prevented the dropdown from rendering. New methods re-enabled the dropdown.
- The differential expression option is re-enabled in the GeneExpInput plot. A new tab for gene set expression is available as well. Selecting a gene set launches the summary chart.
- AI chat bot recreated as a mass navigation tab. This ensures the chat is always open to the user, if desired, and in a fixed location on the page.


## 2.185.0

Features:
- Updated volcano plot to use a serverside rendered png + top interactive points approach
- Added cache id for GSEA analysis. Allows it to work with new DA Volcano
- Several updates for the SC app: The flyout menu for the Gene expression button is replaced with the transient GeneExpInput plot. The blue plot buttons now correspond to plots with available data. Users may group plots by samples, plot type, or not at all. New units are available for the PlotButtons and SectionRenderer.

Fixes:
- Adjusted the caching to allow re-run if missing cache hit and to have a deterministic cache name based on parameters


## 2.184.0

Features:
- SC: Sample sections in the SC app include action buttons: 'X' to destroy the section and an arrow to show/hide the section.
- SC: Header text is passed to the subplots to show the sample to avoid confusion.
- New GeneExpInput plot is a transient plot for spawning plots with gene expression or single cell gene expression data. Plot options, available as tabs, are termType specific. Integration tests available for this plot.
- New GeneExpInput plot replaces the GeneExpChartMenu in the mass UI 'Gene Expression' chart button.

Fixes:
- SC: Sample sections and subplots within sample sections are added to the DOM in descending order.
- DA volcano: The click events in the volcano now show appropriately per termType and launch the appropriate plot.
- DA: Showing or hiding the p value table is tracked in the state; fixing the issue of the table disappearing on state change.
- restore option to replace survival series colors via legend click menu
- darken wildtype gray color to pass Section 508 contrast requirement
- Support custom numeric term collection filtering
- Fix single-position DNA methylation queries using exact coordinates instead of 400bp window


## 2.183.1

Fixes:
- restore option to replace survival series colors via legend click menu
- darken willdtype gray color to pass Section 508 contrast requirement
- darken wildtype gray color to pass Section 508 contrast requirement
- correctly handle undefined item.tvs in filterSamples4assayAvailability


## 2.183.0

Features:
- Various cleanups to further unify violin and boxplot route code
- Support numeric termCollection natively in violinBox route
- New SC app allows users to launch summary plot from a new 'Summary' plot tab. Users may select a single cell term from the dictionary to open the summary plot. The term selections within the summary plot are restricted to single cell terms when config.term is a single cell term.
- New unit tests for SC app, specifically for the SCModel and SCViewModel. /plots/sc/README.md expanded with more technical details and usage explanation.
- Adding custom non-dictionary termCollection support
- SC gene expression plot button now launches the gene expression chart menu for launching either the violin, scatter, or hierarchical cluster.
- New unit tests for the gene expression chart menu dom component.

Fixes:
- show the persisted top mutated genes message in matrix plot when starting with no cohort filter and after switching cohorts
- improve the message wording when non-primary diagnoses data is not rendered for a sample or case
- Regenerated termdbtest file to support differential DNA meth in termdbtest. Now using getDNAMethUnit. Fixed launchViolin to allow launching violin from the promoter volcano
- avoid having a gene exp cluster width that is too small, by preventing the use of colwSpaced with s.colspace=0
- in mds3 tk, svgraph will display correct set of isoforms specified in custom fusion data


## 2.182.0

Features:
- Extracted isoform switching code to its own DOM component and moved it to TypeScript

Fixes:
- re-render bin lines when switching between tabs in numeric termsetting edit menu
- hierCluster option to always hide sample labels or auto-show them based on column width
- use arg.dslabel for oncomatrix topMutatedGenes request and not hardcoded to gdcDslabel


## 2.181.1

Fixes
- include repository entry in augen/package.json


## 2.181.0

Features:
- DNA Meth: Added R and Rust DMRCate implementations for region level DMR analysis
- DNA Meth: Added support for isoform expression term type. Improvements to DMR region viewer

Fixes:
- always set the tooltip top position instead of bottom to make it more reliable when an embedder's body position=relative
- improved logic when hiding a tooltip after the first clickable element is blurred
- prevent the unexpected closure of the parent GenesetEdit menu while clicking on a child MSigDb menu
- list the correct samples when selecting a violin area with a numeric overlay
- filter and sort GDC diagnoses entries to prioritize diagnosis_is_primary_disease entries
- hide CNV legend for GDC ssm lollipop


## 2.180.1

Fixes:
- fix the launching of genome brwoser lollipop from a disco plot label click


## 2.180.0

Features:
- Additional unit tests for scatterModel.tests


## 2.179.0

Features:
- New unit tests for recently created termwrappers, singleCellCellType and singleCellGeneExpression.
- DNA Meth: Initial support for region-level DMR analysis


## 2.178.0

Features:
- DNA Meth: Removed NA imputation, added unit tests, and other miscellaneous cleanups
- Added support for passing AbortSignal to run_python and run_rust

Fixes:
- do not immediately unset the ComponentApi.#abortController within the same update cycle


## 2.177.0

Features:
- Changing CNV cutoffs from the color scale in the matrix label is enabled. Click on the color scale and a new menu will appear with options on how to change the CNV values. Clicking on the color scale label shows the menu to hide or show the copy number loss or gain.


## 2.176.0

Features:
- LLM: Adding support for UMAP/t-SNE plots and variable overlay
- restore geneORA by passing gene names but not tw.$id

Fixes:
- restore geneORA by passing gene names but not tw.$id


## 2.175.0

Features:
- LLM: Adding support for multiple chart types within the summary type. Adding testing of the LLM.
- LLM: Adding support for matrix in the chatbot.
- Table.ts: Support for restoring original row order of table


## 2.174.1
- throttle the number of concurrent by-term queries for sample data as triggered by getData()
- revert to using memFetch to avoid redundant GDC API `/cases` request/responses across different genes that adds up to minutes of delayed response
- prevent crashing the server due to unhandled exceptions when aborting GDC API fetch requests


Fixes:
- apply fixes from release-2.170 branch patch version .6
- remove add-to-filter option from correlation plot selection of rendered data; fix the returned GDC API  bins from getData()


## 2.174.0

Features:
- GRIN2: Increased max lesion cap to 250,000. Refactored per lesion type cap to a single overall cap. Introduced memory profilling and dynamic lesion cap generation based on available memory in a particular environment. Other improvements.
- GRIN2: Simplified several stats related outputs under a much concise stats object. Now displaying all memory usage information as new table

Fixes:
- Now fetching clustalo binary from PP instead of defunct URL
- convert legacy qualitative q.mode='values' to discrete
- Deleted GRIN2 concurrency testing script as it has been moved to sjpp repo
- GRIN2: Removed unnecessary data copy. Now using dynamic lesion types sent by client
- apply fixes from release-2.170 branch patch versions .4 and .5 


## 2.173.0

Features:
- Decoupled the filter helper class, ListSamples, from the box plot into a reusable component for all summary plots. Implemented in both the violin and box plot. Included in this improvement is new unit and integration tests. The implementation centralizes all use-case logic, improving scalability and maintainability.

Fixes:
- do not create menu tip until after runpp() call, to prevent errors with missing document.body or arg.holder


## 2.172.0

Features:
- GRIN2: Sped up multiple core GRIN2 functions through various optimizations and improvements


## 2.171.0

Features:
- Grin2 will now display a link to the wiki in the top left hand corner.

Fixes:
- GDC lollipop now displays ssm=2000 for TTN rather than 1999; the limit is applied to both ssm & sv
- restore old singlecell gene exp violin by supplying q.mode=continuous
- skip most GDC dict terms under "diagnoses." branch due to diagnoses__days_to_hiv_diagnosis breaking grapqhl in qa-yellow
- stream matrix response data to prevent RangeError during json-encoding
- do not join to global filter in getTreeFilter() if the join argument is 'or', so that the edit menu will list all applicable categories
- show loading and error messages when switching to barchart tab in summary plot


## 2.170.28

Fixes:
- detect more GDC-specific parameters when setting dslabel in the server app middleware


## 2.170.27

Fixes:
- include x-forwarded-* headers in requests to GDC API


## 2.170.26

Fixes
- call ds.trackReqHeaders() as needed in app middleware


## 2.170.25

Fixes:
- wrap uncaught termdb route handler errors in try-catch to avoid server crash


## 2.170.24

Fixes:
- do not immediately unset the ComponentApi.#abortController within the same update cycle

## 2.170.23

Fixes:
- supply an abort signal to the descriptive stats data request in barchart
- limit pre-emptive aborts of previous actions in app.dispatch() so that unaffected plots may continue rendering


## 2.170.22

Fixes:
- make an OncoMatrix-launched lollipop react to GDC cohort change


## 2.170.21

Fixes:
- add gdc cohort filter0 to gb data request and tklst entries
- dofetch3(), when called as a Vocab method, will set an AbortSignal option if it's missing


## 2.170.20

Fixes:
- do not show a geneset option when selecting CNV as mutation type


## 2.170.19

Fixes:
- skip GDC diagnoses variables that may have multiple values per case, and throw an error when this situation is detected for any variable at runtime


## 2.170.18

Fixes:
- improve the error message when there is no numeric data for a variable or filter edit menu


## 2.170.17

Fixes:
- limit divide-by terms to discrete mode in the input menu before a correlation plot is rendered


## 2.170.16

Fixes:
- persist a correlation plot filter after submitting to create the plot
- always include a range input in a numeric filter edit menu


## 2.170.15

Fixes:
- limit divide-by terms to discrete mode to avoid a nonsensical one rendered chart per unique float/integer value


## 2.170.14

Fixes:
- use optional chaining when checking for ds.assayAvailability?.useFilter0


## 2.170.13

Fixes:
- set protected sessionid even when there are no dsCredentials
- Ensure the genome browser plots launches regardless of the holder
- detect if the inputs option exists before using it to detect which terms to disable
- include WT/Not Tested in summary plot data requests that use the termdb?for=matrix route
- also render divide-by variable data when listing samples in barchart
- sample list should work when dragging a violin range


## 2.170.12

Fixes:
- prevent excessive memory usage during OncoMatrix data requests
- do not allow repeated term id for correlation plot primary, correlation, and Fdivide-by variables
- hide survival terms in dictionary tree for violin and boxplot
- do not allow hiding all chart serieses/overlay, there should at least be one visible rendered data 
- restore geneORA by passing gene names but not tw.$id
- set __protected__.sessionid even when there are no dsCredentials


## 2.170.11

Fixes:
- throttle the number of active sample data queries across all users


## 2.170.10

Fixes:
- throttle the number of active sample data queries across all users


## 2.170.9

Fixes:

- fix violin plot not loading due to unsynchronized q.dtLst[] and q.predefined_groupset_idx
- improve fault tolerance by retrying failed GDC API requests


## 2.170.8

Fixes:
- supply abort signal option to getDefaultBins and getpercentile requests when filling-in term wrappers


## 2.170.7

Fixes:
- support correlation plot triggerAbort() to cancel stale network requests; detect component triggerAbort() as a prototype method


## 2.170.6

Fixes:
- correctly translate tvs.ranges into the expected GDC API filter shape
- remove all untagged html text in menu.clear(), previously only tagged children were removed
- hide not-fully functional undo-redo buttons in plot and summary components
- make the case count limit message applicable to both correlation plot and gene exp clustering
- remove 5K case limit when doing hiercluster; avoid 1min /cases/ query on empty cohort filter
- lessen GDC API requests by generating sample filter only once in mayGetGeneVariantData()
- add max limit to number of genes supplied to geneVariant gene set
- prevent the submission of plot edits while input variable data is still being loaded
- downgrade missing plot config into a warning, instead of displaying an irrelevant error message
- remove add-to-filter option from correlation plot selection of rendered data; fix the returned GDC API  bins from getData()


## 2.170.5

Fixes:
- only allow searching by gene, and not coordinate, for geneVariant term
- fix the visibility of chart button menu when there is a footer div with overflow-y: 'clip'
- handle missing data for divideBy term in survival plot
- disable the chart-specific download option in survival plot


## 2.170.4

Fixes:
- may detect the end of matrix data streaming using sampleIndex instead of the lastSampleId, which may not have data


## 2.170.3

Fixes
- display a more user-friendly error message instead of an obscure bin-related error, when there is no numeric data by GDC cohort to compute bins
- do not allow a user to double-click on gene search while loading the coordinate


## 2.170.2

Fixes:
- show loading and error messages when switching to barchart tab in summary plot


## 2.170.1

Fixes:
- GDC lollipop now displays ssm=2000 for TTN rather than 1999; the limit is applied to both ssm & sv
- restore old singlecell gene exp violin by supplying q.mode=continuous
- skip most GDC dict terms under "diagnoses." branch due to diagnoses__days_to_hiv_diagnosis breaking grapqhl in qa-yellow
- stream matrix response data to prevent RangeError during json-encoding
- new unit tests for ListSamples, now under #dom/summary
- The list samples menu option in the box plot is fixed and includes logic to handle the divide by term. The values are now shown under term headings as well.
- do not join to global filter in getTreeFilter() if the join argument is 'or', so that the edit menu will list all applicable categories
- Implemented new ListSamples into violin plot. Clickable menu from plot label now correctly list samples and apply filters. Implemented for the brush menu as well.
- ListSamples filters for samplelst terms correctly with new integration test


## 2.170.0

General:
- support sorting a termCollection term

Features:
- GRIN2: Add constant for -log10(q-value) cutoff in Manhattan plot
- GRIN2: Added additional integration test for top genes table
- GRIN2: Enable local filter
- Implemented Mutation vs. CNV plot in GDC correlation plot

Fixes:
- fix the handling of undefined ref argument to deepCopyFreeze()
- GRIN2: Fixing display of 0 q-values in manhattan plot
- correctly handle the case of rawFilter == global filter in getFilterExcludingPill()
- show a no data error message in numeric tvs edit menu
- detect if a global filter exists for a new tvs edit menu and handle similar to an existing tvs pill edit menu


## 2.169.0

Features:
- GRIN2: Using renderTable's buttons parameter for tooltip and top gene table
- Added mutation count setting to geneVariant term
- New unit tests for the expanded box plot view model code.
- GRIN2: Now displaying q-values in tooltips instead of scaled values. Limited the number of genes allowed for matrix to 100

Fixes:
- GRIN2: Improved rust plotting logic to not filter out q-value = 0 values
- GRIN2: Fixed top gene table sorting logic to keep genes if any lesion data type meets the significance threshold
- increase the contrast of chart sandbox title and legend header text colors
- supply genome and dslabel to topMutatedGenes request for OncoMatrix
- The box plot tooltips show the correct descriptive stats for the individual plot. The descriptive stats for the entire chart is shown in the legend.
- attach menu div to sticky-positioned ancestor element, instead of body, to prevent confusing scroll behavior
- GRIN2: Improved quadtree hover search. Now fully searches tree for co-occurring points
- use 365.25 instead of 365 for converting days to years


## 2.168.0

Features:
- support different levels of IP check in dsCredentials


## 2.167.2

Fixes:
- do not hardcode the signed ip address in the `/demoToken` handler


## 2.167.1

Fixes:
- Genevariant tvs edit menu no longer auto-scrolls to selected row that causes page to scroll


## 2.167.0

Features:
- GRIN2: New gene tooltip display and logic
- New plot length control in barchart.
- GRIN2: Added gene table click event for multi-gene tooltip
- A new table for wilcoxon association test results appears by default when an overlay term is applied in the box plot. The table can be hidden by clicking "Show association tests" checkbox in the burger menu controls.
- The "Remove outliers" box plot control is hidden unless defined by the dataset.

Fixes:
- mds3 tk sample table, format field values are properly aligned with ssm name, and indicate cnv from ssm_id in density mode


## 2.166.0

Features:
- Create a new termType called "compositePercentage", which is generated by selecting multiple numeric terms and it displays each numeric term as a percentage of the sum of the numeric terms.
- Add a chart button for "Mutation Signature".
- Add skip prediction option for ai histo annotation labeler.

Fixes:
- mass groups ui will not hang when recovering session with large/complex filter
- detect navigable svg text and g elements in lollipop SSM and matrix plots, to include in navigation by keyboard


## 2.165.0

Features:
- Added hg38 v32 public support files download script.


## 2.164.1

Fixes:
- GDC replace gender with sex in term name per executive directive


## 2.164.0

Features:
- GRIN2: Added citation for GRIN2

Fixes:
- support runpp({hidegenelegend})


## 2.163.1

Fixes:
- GRIN2: Now capturing all of Manhattan plot when saving. Other minor improvements


## 2.163.0

Features:
- GRIN2: Improved precision of reported time for GRIN2 steps


## 2.162.0

Features:
- GRIN2: Refactored grin2PpWrapper.py

Fixes:
- quick fix for lollipop to be showing under 2K disks to avoid crashing browser with GDC TTN
- Restored GDCGRIN2
- prevent race condition issues in correlation plots
- show menu when clicking on a hierCluster row label


## 2.161.0

Features:
- New menu for gene expression chart buttons, for the mass UI. Provides user three preset options to launch gene expression data and additional options for varying use cases. Replaces logic in charts.js
- New flyout component to support nested submenus appearing in flyout divs. This reusable, rendering component is stateless and does not rely on mass API methods.
- GRIN2: Now have a unified mapping for dt types to relevant GRIN2 ui elements and data structures

Fixes:
- GRIN2: Additional place  dt-lesion mapping can be used
- bar chart: add option to click and add as group.
- bar chart: for terms with custom groups, support click and add as filter (samplelst)


## 2.160.0

Features:
- GRIN2: Added cloaking of UI controls while analysis is running

Fixes:
- ensure tooltips work for out-of-bounds samples when custom ranges applied in dynamic scatter


## 2.159.0

Features:
- GRIN2: Saving filter settings to state. Other minor cleanups
- GRIN2: Now displaying lesion stats horizontally instead of vertically
- New axis capping controls for the dynamic scatter plot. Users are able to input the min and max value for both axis from the burger menu.


## 2.158.0

Features:
- GRIN2: Adding lesion significance indicators. Other minor cleanups

Fixes:
- GRIN2: Now sorting top gene table by lesion p-values instead of number of subjects


## 2.157.0

Features:
- Implemented prototype differential single cell cell type analysis in the DA app. This functionality is also accessible through the SC app (in development) and independently in the Volcano plot.
- GRIN2: Replaced python matplotlib based manhattan plot with rust plotters based implementation. Other relevant changes to client code to suppor the change. Other misc cleanups


## 2.156.0

Features:
- GRIN2: Adding more integration tests for the lesion datatype checkboxes


## 2.155.0

Features:
- GRIN2: Refactored data type and consequences checkbox logic. Moved them to align with existing pattern. Other cleanups
- GRIN2: Enabled auto-running of analysis at live link

Fixes:
- GRIN2: Updated integration test to reference new location of run button


## 2.154.0

Features:
- GRIN2: Now calling dispatch only during run button click
- support GDC correlation plot demo mode by handling state override


## 2.153.0

Features:
- GRIN2: Added detailed processing summary stats for each lesion type

Fixes
- Allow the case.diagnoses.age_at_diagnosis variable to be loaded in GDC correlation plot


## 2.152.0

Features:
- GRIN2: Added lollipop button for top gene table


## 2.151.0

Features:
- GRIN2: Made top gene table column names user friendly with label mapping. Reworked column display logic for constellation test. Improved defaults for ASHOP portal
- GRIN2: Improved cacheFile output with pos column


## 2.150.0

Features:
- GRIN2: Adding support for fusion and sv data types. Allowo user selection of data types via checkboxes
- DE analysis: At groups custom term menu, on clicking DE option show a submenu that shows: 1. actual number of samples with expression data. 2. Alerts about the DE analysis such as group size is above/below limit. 3. options for DE methods that will be used. 4. Run Differential Gene Expression button.
- DE volcano UI improvement: rename Genes button to Highlight genes; before P Value Table button, display text N DE genes then follow with two buttons Show P Value Table & Hierarchical Clustering Up to 100 Genes that are clear the latter two buttons apply to DE genes
- GRIN2: Adding plot download and genomebrowser click functionality for genes
- GRIN2: Added creation of cache file that save results for future plotting changes
- GRIN2: Now determining data types available to python  cache file table from request data types. Returning cacheFileName in response. Made top gene table number of genes displayed a parameter sent by the request
- GRIN2: Improved gene hover tooltip with chromosome position info
- GRIN2: Improved cap reached message logic to account for high numbers of failed files
- GRIN2: Made top gene table genes selectable. Now can open matrix view with user-selected genes
- Added numba version to requirements.txt

Fixes:
- replace empty string bin label
- Survival plot: allows users to set default time units and switch among time units: years, months, weeks, days
- Table sorting now correctly detects and sorts numeric values stored as strings, preventing issues in components that use mixed string types (e.g., datasets with both numeric and alphanumeric IDs).


## 2.149.0

Features:
- New unit tests for adhoc dictionary build helpers.

Fixes:
- in gene search on hitting Enter and found a hit, cancel debouncer to prevent gene tip showing up
- apply a user-assigned custom bin label if present
- currentGeneNames[] from matrix query supports coord string so not to break getData
- In DE deleted sloppily hardcoded cpm filters and added user-controllable gene CPM filter; BCV is now displayed on volcano stats UI


## 2.148.2

Fixes:
- tw "add new" icon appears identical to tw pill without visual difference


## 2.148.1

Fixes:
- rename utils, git hooks js scripts to cjs
- mass group fully declare menu and submenus, and tidy up options


## 2.148.0

Features:
- GRIN2: Added lesion cap to route

Fixes:
- bug fix to enable listing samples from geneexp & ssgsea bar/violin


## 2.147.1

Fixes:
- improve violin item value plot quality and clean up


## 2.147.0

Features:
- Numeric dictionary term cluster: add a button to control panel to allow batch edit the terms in the clustering group.


## 2.146.3

Fixes:
- mds3 tk custom data with INFO field support legend rendering and filtering


## 2.146.2

Fixes:
- closure plot api.triggerAbort() to avoid issues with private App property access


## 2.146.1

Fixes:
- When using custom variable as global filter, show both groups and allow to check all samples in the custom variable
- When launching DEGs hierCluster, cluster the samples and show custom variable as annotation row


## 2.146.0

Features:
- Working prototype of new sc app. Gene expression subplots launch within item segements.

Fixes:
- delete "lazy" dependency, improve /textfile, unit test for illegalpath()


## 2.145.2

Fixes:
- hierCluster: if the genes are not clustered, after users reorder the genes, the submit button should not be disabled.


## 2.145.1

Fixes:
- basic integration test to cover bedj and bw block tracks
- add integration test for block bam tk


## 2.145.0

Features:
- Volcano plot: add a button called "DEGs hierarchical clustering" to launch hiercluster for DEGs


## 2.144.0

Features:
- GRIN2 Manhattan Plot: Fixed svg points overlapping plot axes


## 2.143.0

Features:
- Adding interactive GRIN2 plot

Fixes:
- label legend title when both colorTW and shapeTW are used in scatter


## 2.142.1

Fixes:
- use common table ui for bam file case/tumor/assay list


## 2.142.0

Features:
- Add custom protein domain example to the additional track features appcard.


## 2.141.0

Features:
- Generate report pdf
- Allow different download options in the plots. Supported in the scatter, runchart, frequencyChart, barchart and survival plots.

Fixes:
- runpp({geneDomains[]}) to supply custom domains
- corrvol supports ssgsea as featureTw


## 2.140.2

Fixes:
- fix divide-by error by passing app argument to initByInput in matrix.controls


## 2.140.1

Fixes:
- in Msigdb dictionary tree, the search prompt will say "geneset" but not "dictionary term"


## 2.140.0

Features:
- Added display of GRIN2 processing stats


## 2.139.1

Fixes:
- Simplified the GRIN2 UI and route code


## 2.139.0

Features:
- GRIN2 general route working. UI to be added in next commits
- GRIN2 general route and plot


## 2.138.2

Fixes:
- clear the plot or summary error div on each component update
- matrix/hierCluster: allow to change color for groups created by brushing cells or clicking dendro


## 2.138.1

Fixes:
- lollipop tk on panning will properly render previously expanded data elements and allow clickable


## 2.138.0

Features:
- handle a dataset minimum sample size option  before returning data


## 2.137.3

Fixes:
- do not bubble down/bubble up events from elements above/below the sja_root_holder


## 2.137.2

Fixes:
- hierCluster: remove geneset edit ui from "Clustering" panel. Show "N Genes" as name for the "Genes" button, and add to it Hierarchical Cluster Gene Set Edit UI and Genomic Alteration Gene Set Edit UI.
- Survival plot: when overlaying with a geneExpression term, create a new group "missing data" for the samples have survival data but lack gene expression data.


## 2.137.1

Fixes:
- workaround for mds3 sampletable to show a column of either pmid or doi links


## 2.137.0

Features:
- GRIN2: Added general GRIN2 run route request/response definitions; Made initial run route with TODOs


## 2.136.0

Features:
- support a serverconfig.allowedEmbedders option to improve access control; improve code layout of auth code

Fixes:
- improve appearance of delete button in mass groups table
- cleanup singlecell route and type def


## 2.135.2

Fixes:
- do not block server validation when a dataset encounters a recoverable error


## 2.135.1

Fixes:
- transitive exports in shared/utils/src/index.js should include file extension


## 2.135.0

Features:
- GDC-GRIN2: Improved plot background visual. Removed chrM from plot. Added y-axis scaling cap to make values easier to see. Center aligned chromosome labels
- GDC-GRIN2: Removed plot filter on insignificant points

Fixes:
- adhoc set gdc assay availability during caching, and support getting cases by filter in runtime
- bedj/gencode track item category legend is server generated based on rendered items


## 2.134.0

Features:
- We now support the report plot that shows an aggregation of plots embedded, according to the dataset configuration for the plot. If specified this plot shows country and site filters. This plot was developed to build the carereg report.

Fixes:
- distinguish by term.id, instead of term.name, in multi-select term tree menu


## 2.133.5

Fixes:
- clear all fetched server data when the username has changed in bindProteinPaint()
- Fix the sample type missing error when calling getSampleType for a samplelst term


## 2.133.4

Fixes:
- Fix index.ts import issue

## 2.133.3

Fixes:
- Fix SessionManager import issue 

## 2.133.2

Fixes:
- GDC-GRIN2: Now adding rounded timing values to fix minor difference


## 2.133.1

Fixes:
- GDC-GRIN2: Made timing report to just seconds instead of hundredths of a second


## 2.133.0

General:
- Adding timming information to UI analysis report; Adding case by case records summary; Updated run route response definition; Added table reporting MAF and CNV records included/excluded by analysis; Updated MAF options default checkbox behavior and labeling; Fixed top gene table sorting.

Features:
- Made legend keys bigger. Made table rounding more precise

Fixes:
- Fixed incorrect reporting of timing and total records included information


## 2.132.0

Features:
- Adding better reporting for included vs. excluded files in the analysis summary


## 2.131.0

Features:
- N ew cnv examples in the lollipop card; new search terms for card

Fixes:
- genome browser preserves order of tracks as specified in url string


## 2.130.0

Features:
- GDC-GRIN2 improvements: When both MAF and CNV data types are selected, the interface now displays only cases with complete file sets; Cancer-specific cohort filtering: Extended GDC cohort filter support to CNV file listings via URL parameters, enabling targeted analysis of specific cancer types and study populations; Automated data type detection: Implemented prototype method for programmatically identifying CNV file data types; Streamlined deduplication interface: Replaced popup-based file exclusion details with an intuitive inline expandable view; Dynamic request optimization: Implemented conditional GRIN2 request structure that includes only selected data types reducing payload size; Streamlined mutation type handling: Simplified mclass mutation type management by eliminating redundant mappings and utilizing native classification keys directly; Extended top genes table: Added statistical significance indicators (p-values and q-values) for specific mutation types, along with patient impact counts; Comprehensive filtering metrics: The Analysis Summary now displays detailed counts of filtered MAF and CNV records based on user-specified parameters; Consolidated analysis dashboard: Integrated file download statistics directly into the Analysis Summary panel for a unified view of the analysis

Fixes:
- allow to customize font for many parts of block and mds3 tk
- cnv.get() returns {cnvs[], cnvMsg} to include server generated msg on exceeding limit


## 2.129.6

Fixes:
- Beginning refactor of UI
- Include genome in hicstraw req for security purposes


## 2.129.5

Fixes:
- fix cardsjson to validate client input before running tabix
- singlecell sample table allows showing "termid" as is


## 2.129.5-c5a0eaea6.1

Fixes:
- Fix the missing "load gene sets" from oncoMatrix gene set edit UI


## 2.129.5-c5a0eaea6.0

Fixes:
- on clicking a gene model from gene track, launch new protein view in a sandbox instead of floating pane


## 2.129.4

Fixes:
- remove delete option for hierCluster term group; remove sort option from term group menu
- disable cohortsize check to avoid breaking sunburst for controlled lollipop view, also fix a minor sunburst rendering issue


## 2.129.3

Fixes:
- loosen gdc recoverableError handling, including clearing it to allow a subsequent recache attempt to complete
- catch fimo error in server code


## 2.129.2

Fixes:
- Added logic to remove duplicate MAF files for the same case and report them to console.log and to the user
- Added reporting of files that have been excluded due to file size to console.log and to the user
- Added top genes table in addition to GRIN2 plot. Genes table is filtered by p-value
- Added initial UI elements for CNV options
- Added somatic filterinng options for MAF files in UI and payload information
- strictly validate rglst chr name using genome obj for all legacy routes


## 2.129.1

Fixes:
- mds3 tk variant leftlabel will not break in cnv density mode
- mds3 tk cnv density switching will show/hide category legend div
- validate rglst data before calling tabix


## 2.129.0

Features:
- mds3 tk cnv piles up as density plot when too many

Fixes:
- cancel a stale gdc cache fetch loop to prevent race condition issues
- apply ds specific cutoffs of maxReturnCutoff densityViewCutoff for cnv view


## 2.128.2

Fixes:
- properly display cnv entries in mds3 tk sample table, support cnv data download


## 2.128.1

Fixes:
- allow to filter cnv segments by cnv class category
- Additional refactoring of GRIN2 prototype. Now using new payload structure
- pass fusion breakpoints as sample property for correct display in mds3 tk sample table


## 2.128.0

Features:
- Added several miscellaneous minor cleanups and improvements to the GRIN2 prototype

Fixes:
- simplify error handling by logging more non-sensitive information and moving non-blocking dataset initialization at the end of mds3 init
- Addressing additional issues from previous pr
- use new data_type value "Allele-specific Copy Number Segment" when looking for cnv seg txt file from gdc, so cnv can show in disco


## 2.127.0

Features:
- add option upon clicking custom variable to launch both pre-built and new matrix

Fixes:
- add "Top variably expressed genes" to geneset edit UI of hiercluster launced from custom variable
- server cache manager must allow validate step to exit immediately
- create bam cache dir as needed


## 2.126.2

Fixes:
- force a release of workspaces that were updated in a prerelease branch instead of master


## 2.126.1

Fixes:
- use ds.label instead of ds.__gdc to correctly detect when to display incomplete cache message


## 2.126.0

Features:
- Initial prototype of GRIN2 tool (https://cran.r-project.org/web/packages/GRIN2/vignettes/GRIN2.html)

Fixes:
- mds3 tk cnvonly mode, leftlabel shows #CNVs but not variants
- mds3 tk variant List menu will not show CNV tab when no cnv loaded
- simplify error handling by logging more non-sensitive information and moving non-blocking dataset initialization at the end of mds3 init
- backend always return 0-based start & stop for BED-based gene coord


## 2.125.0

Features:
- Build the pp docker image by using an R image as the base image.
- Use cached steps across ppbase, ppserver, and ppfull build jobs.
- Recompiling Rust binaries when Rust code changes and adding to Docker container
- Add Rust detection and build to CI integration workflow for docker image
- Files in cache subdirectories are cleared every minute unless otherwise set by the serverconfig. New unit tests are available for initializing the cache subdirectories and clearing old or large files.
- Added Runchart and Event count plots that can be used in any dataset with date annotations
- Added date annotations to TermdbTest

Fixes:
- avoid blank sunburst when samples are not annotated by sunburst terms; just show table view
- dictionary ui new option backToSelectionText avoids duplicating Back handle with geneVariant tvs
- handle geneVariant dtTerms in getFilterName()
- broken mds3 legend items will appear when skewer mode is `skewer`


## 2.124.1

Fixes:
- reload page on successful password login to fix bug when the password gets changed


## 2.124.0

Features:
- Added unit test rust/test/geneORA.unit.spec.js for rust/src/genesetORA.rs
- Upon clicking numeric CNV legend, show options for specifying criteria for a CNV alteration
- Improved Rust linting via clippy
- Improved PR checklist with Rust item. Fixed markdown violations

Fixes:
- improve gdcmaf ui not to show empty table and disable interactivity while downloading
- Disabled Rust linting on commit for now until can find a better solution for clippy-driver
- Create elements for marked values in the color scale after init rather than throwing
- Apply dataset level settings for genes from GenesetEditUi
- always follow the CNV cutoffs priority: customTwQByType.geneVariant.byGene > customTwQByType.geneVariant.default > queries.cnv
- validate term.type as used for anno_* table name, as additional protection sql injection beyond if-else/case branching against term.type's in request payload
- block visualizing multiple gdc bam tracks allows to download all bam slices
- Combine customTwQByType into queries.cnv and use queries.cnv for all numeric CNV default/byGene cutoffs
- use a saved jwt token from a previous successful password login, if available for a protected dataset route


## 2.123.0

Features:
- Migrated all R source code to a new R workspace.

Fixes:
- Skip any fusions from non major chromosomes


## 2.122.0

Features:
- Added unit tests for readHDF5.rs and validateHDF5.rs


## 2.121.0

Features:
- Converting Rust workspace to ESM and update of README to reflect that. Enabled Fisher and Wilcoxon Rust tests.


## 2.120.1

Fixes:
- Improved error messages of HDF5 validation to make clear when parts of file are improperly formatted. Added check to ensure rust binaries are downloaded


## 2.120.0

Features:
- Updated to reflect change to using gene_names and gene_ids instead of gene_symbols for HDF5 files


## 2.119.0

Features:
- new geneVariant tvs UI in global filter

Fixes:
- Added tabix support back for all non-HDF5 datasets
- Allow the app drawer to finish transition before loading the sandbox
- Remove the GFF "load gene sets" option from Gene set edit UI in unclustered genes panel.
- Toggle to Charts tab when active item button is clicked on the About tab in mass UI


## 2.118.2

Fixes:
- Removing hdf5file flag now that ds have been migrated. Removed the tabix handling code also. Removed some extraneous unused variables noticed by the liner
- putting back storage_type in dataset.ts to fix broken ds
- Do not show gene menu submenu content on load if input is not checked


## 2.118.1

Fixes:
- Upgraded canvas to v3.1.0
- Github Workflows maintenance


## 2.118.0

Features:
- New unit tests for mass groups.

Fixes:
- fix error from incorrectly computed zoom center cell


## 2.117.0

Features:
- Converted TermdbTest .gz file to HDF5 format
- Added multi-gene query support to dense HDF5 matrices. Used time.ts to format time taken to query HDF5 genes under various scenarios
- Used formatElapsedTime to handle formatting of time taken by top variably expressed genes code
- Support of date terms
- Added new plot runChart
- Allowed to show/hide terms data based on the user role and the dataset config

Fixes:
- bug fix for mds3 custom tk to work with bcf file with samples
- gsea table renders with new genesets on dropdown change
- Changing the gsea dropdown in GDC single cell loads the appropriate table


## 2.116.0

Features:
- Added HDF5 support to topGeneByExpressionVariance.rs


## 2.115.0

Features:
- Added unit to the time reported by correlation analysis. Made little helper function to format the time.

Fixes:
- fixed error when geneVariant term is added as either overlay or divideBy term


## 2.114.0

Features:
- geneVariant groupsetting is now performed using stateless filters
- hierCluster: add geneset edit ui in Clustering btn menu for geneExpression hierCluster. the geneset edit ui in "Genes" btn menu is only applicable to non-clustering row groups and could not edit clustering row group.

Fixes:
- #dom/table accounts for zeros when sorting
- Removed commented out code that called a rust function that we no longer use.


## 2.113.0

Features:
- hierCluster: Under Clustering control panel, add checkbox to cluster/unCluster terms, when terms are not clustered,
- In the differential analysis volcano plot, hovering over any row in the p value table highlights the data point in the volcano plot. Clicking on the row adds a persistent highlight.
- GSEA opens to a dropdown menu for selection instead of loading the entire controls menu
- Once a row is selected from the GSEA geneset table, a button to highlight the genes in the volcano plot appears.

Fixes:
- Data points in the differential analysis volcano plot appear inbounds when original p value is selected


## 2.112.0

Features:
- New differential analysis app. The app is under development to analyze various data types
- Toggling between wilcoxon and edgeR methods is enabled in the differential analysis volcano plot.

Fixes:
- Color shown in the track config menu is the correct
- Selected rows remain selected after table sort
- Show highlighted non significant genes in DA volcano plot


## 2.111.0

Features:
- Improved Violin by using R to calculate the density
- Fix barchart legend color bug: for numeric term2, after changing color of one bin, chaning another will revert the color of the first bin.

Fixes:
- protect against missing error payload or empty data when handling the maf multipart response


## 2.110.0

Features:
- Allow sorting on barplot columns in tables.
- New display mode options in the box plot. In addition to dark mode, users can render the plots filled and unfilled (default).

Fixes:
- Do not render a violin for plots with less than or equal to five samples.
- Show violin plot when summarizing nuermic term types for a custom term
- handle stderr from rust code in node js stream_rust() helper and route handler
- mds3 tk populate legend with predefined shapes


## 2.109.1

Fixes:
- allow DE to work for custom term based on a single group
- fix issues with custom term based on a single group: 'others' group has sample size of 0
- fix the incorrect sample count of 'others' group upon clicking the custom term based on a single group while global filter presents
- termdb.cluster: gene/terms present in request body but skipped by backend should be messaged to client


## 2.109.0

Features:
- Add new test for corr.R
- New control add to sort the violin plots by either the default or median values.

Fixes:
- mds3 tk cnv legend will handle case when no cnv data is present due to server error and not to crash


## 2.108.6-0

Fixes:
- correctly detect the boundary text between binary and json text in the same octet chunk
- make sure that server requests would timeout in rust code and optimize


## 2.108.5-0

Fixes:
- protect against missing error payload or empty data when handling the maf multipart response
- correctly detect the boundary text between binary and json text in the same octet chunk


## 2.108.4-0

Fixes:

- improve gdc maf rendering of failed/empty files to inform user about aggregation result
- cherry-pick fixes from master to handle stderr from rust code, node js stream_rust() helper and route handler


## 2.108.3-0

Fixes:
- handle stderr from rust code in node js stream_rust() helper and route handler
- improve gdc maf rendering of failed/empty files to inform user about aggregation result
- force gdc cache retries, assume that an initial caching fatal error is recoverable during startup


## 2.108.2-0

Fixes
- support gdc/singlecell state overrides, such as for demo mode


## 2.108.1-0

Fixes:

- Cleared single cell plot state related to the sample (jira-sv-2568)
- Passed download filename to the violin with more details (jira-sv-2569)
- Passed download filename to the GSEA. Updated GSEA download to download image on burguer menu download icon and download plot on table icon (jira-sv-2571)
- Updated labels requested on [JIRA] (FEAT-857)
- Fixed bug in the download image in GSEA
- hierCluster: remove term from hierCluster when no sample was tested for the term


## 2.108.0

Features:
- Added ability to visualize log2FC and NES scores as barplots within table columns

Fixes:
- HierCluster: should only cluster overlapping tested samples shared across all the selected genes/metabilites/terms
- Include filter0 in box plot server request args
- Update termsetting pill for gene expression terms
- mds3 tk sample summary can account for cnv-only mode and cnv filters


## 2.107.0

Features:
- Refactored showDownload/downloadFilename into a single function. Fixed bug with 0 values not being included in downloads


## 2.106.0

Features:
- On the SC plot:
- SC plot: Showed control settings only in Plots and Gene Expression. Showed Sample column after Case. Added download icon in the DE table. The downloaded plots now
- Table: Added download table option
- In the SC plot added tabs Differentially Expressed Genes and Gene Set Enrichment Analysis under Differential Expression

Fixes:
- at querying GDC cnv file, remove use of sample_type and adapt to new file format
- hide cases with 0 bam files in gdc bam ui bam table;
- mds3 tk bug fix for expanded skewers to be clickable


## 2.105.0

Features:
- Comprehensive test suite for maxLabelWidth.ts
- Added Violin tab to the SC plot
- On the SC plot sample info now shows on every plot at the top after the tab controls. Used yellow color as starting color in the color scale and

Fixes:
- Restored Diff Exp dropdown options; supported overriding UILabels on dataset; calculated plot size when
- improve navigation-by-keyboard of md3 leftlabel sample, variant buttons and lists; more text contrast in More menu
- GDC scrna UI shows sample submitter id


## 2.104.0

Features:
- scrna: allow to show extra properties in sample tab
- support fusion text file with missing coordinates or geneB
- Single Cell: Added legend menu upon click. Showed active sample on tab instead of moving samples table above

Fixes:
- address section 508 issues in single cell plot, mostly to label control inputs


## 2.103.0

Features:
- Added fixed and percentile modes to samplescatter when colorTW mode=continuous


## 2.102.0

Features:
- Users may change the size of the data points in the correlation volcano plot from the control panel or the legend. Clicking on the legend menu displays a menu to change the min and max radius in pixels.
- If featureTw isn't provided to the correlation volcano plot, the dictionary will render so user may select the feature of interest.
- Added fixed and percentile modes to samplescatter when colorTW mode=continuous


## 2.101.0

Features:
- Enable toggling between a linear and log axis scale in the mass box plot


## 2.100.0

Features:
- New component to show the difference in circle sizes across plots.


## 2.99.1

Fixes:
- Dynamically render scatter plot width with legend items and reduce the space between legend sections


## 2.99.0

Features:
- oncoMatrix: show white border for snvIndel cell in oncoPrint mode when CNV also presents
- oncoMatrix: exclude splice region consequence by default
- A new correlation volcano plot available through the mass UI. This plot depicts the correlation of gene features, like expression, and a predefined list of variables. The radii shown are proportionate to sample size. Plot controls include changing the feature, p value (adjusted or original), correlation method, statistical signficance, plot height, plot width, and colors. Hovering over the data points displays a tooltip with the variable name, sample size, p value, and correlation. Clicking on any data point launches the sample scatter plot. The plot is downloadable from the button in the controls.

Fixes:
- Condensed MaxLabelLength.ts into a single function for box and violin plots and updated relevant calls


## 2.98.1

Fixes:
- getFilterName ignores cohort tvs


## 2.98.0

Features:
- enable hot module replacement in dev


## 2.97.0


## 2.96.1

Fixes:
- Do not show hidden values in the barchart `List sample` label menu option results.


## 2.96.0

Features:
- Add tests for decimalPlacesUntilFirstNonZero
- Color picker for individual box plots and filter added. Click on the box plot label to see the new menu options.
- numericDictTermCluster: allows adding pre-built numericDictTermCluster plots
- New control to order box plots from smallest to highest median value
- Toggle between vertical and horizontal orientation of the box plot
- Added comprehensive test suite for parseRange() of numericRangeInput.ts

Fixes:
- improve mass nav header rendering to obey ds customization on tabs
- Restored 'List samples' label menu option in both the violin and box plot. The filter label menu option restored as well.
- barChart: when term1/2 has only 2 visible categories, only show one associate test result (cover both categories) in p-value table
- conditionally enable regression methods based on term type and show customized Regression chart button if a single method is available
- Change menu options to buttons for pre-built scatter/matrix/numericDictTerm plots. Show pre-built plot name in the sandbox header after clicking


## 2.95.0

General:
- GDC support 5-category cnv

Features:
- Added support for drawing contour maps on 3d plots
- Supported density contours for 2d scatter

Fixes:
- matrix: Remove text input option from mass chart button menu
- Matrix: matrix mass chart btn menu shows dict tree directly
- disco plot CancerGeneCensus filtering is now controlled by ds setting
- genome browser input box displays 1-based coordinate, resolves the issue that user inputted chr1:10000 will be shown as chr1:9999
- Portal ABOUT tab: show static total number of samples. FILTER tab: show number of samples only when filter applied


## 2.94.1

Fixes:
- clicking on a parent term in search results will no longer break and will allow user to view child terms


## 2.94.0

Features:
- brainImaging: enable divideBy and overlay with geneVariant terms.
- barchart: adding a checkbox for performing multiple testing correction
- Disco plot: users are able to change the cnv min and max as well as percentile from the color scale in the legend.


## 2.93.0

Features:
- Enabled additional percentile option in the dom ColorScale component.


## 2.92.0

Features:
- New color genomic features example in the JSON-BED card.

Fixes:
- allow to customize table header row style
- do not wrap scRNAseq plot div below its control div
- singleCellPlot should dispaly error message on ui


## 2.91.0

Features:
- prototype cnv-only mode using mds3 tk


## 2.90.0

Features:
- Matrix: allow user to modify colors on the legend

Fixes:
- Add twSpecificSettings to matrix config to replace tw.settings
- After convertting continuous terms from continuous mode to discrete mode, use default colors instead of reandom colors.
- mds3 "mutation" legend now shows CNV entry


## 2.89.1

Fixes:
- scrna gene exp violin disables brushing and label menu


## 2.89.0

Features:
- support MassNav.tabs.about.activeItems


## 2.88.2

Fixes:
- add roundValue2 to return rounded value with higher precision for computing
- add roundValue2 to return rounded value with higher precision to resolve tvs denisity brushing error


## 2.88.1

Fixes:
- mds3 tk will not commit subtk filter to state when it equals mass filter; fix filterJoin usage
- Fix error from launching violin plot in scRNAseq gene expression (GDC and native)


## 2.88.0

Features:
- matrix continuous row: clicking label to edit bar height and color

Fixes:
- matrix drag to select a small number of samples and zoom in, it still shows large number of samples
- fix tar error handling.
- survival plot enable 95CI by default
- launching matirx and hiercluster from custom term breaks


## 2.87.1

Fixes:
- Do not run a regression analysis multiple times after editing a variant locus variable
- after crossing out a matrix sandbox, resizing browser window will yield matrix err


## 2.87.0

Features:
- Box plot: new features include tooltips for the label and outliers, dark mode, list samples (when available), and hide/unhide plots.

Fixes:
- matrix/hiercluster: show value when it equals to 0 in hover over tooltip and click menu
- handle missing childType when launching gene exp summary plot


## 2.86.1

Fixes:
- updated brainImaging python script inside of server/utils


## 2.86.0

Features:
- BrainImaging: add color scale legend outside of image and add legend filters.

Fixes:
- barchart scale min should be zero even when unit='log', since a linear bar scale is still used


## 2.85.1

Fixes:
- Track proteinpaint-types as a prod dependency in server package.json so that it's installed in container.


## 2.85.0

Features:
- hiercluster: make zscore transformation a checkbox option in Clustering menu

Fixes:
- improve isNumeric() helper to not allow truncated alphanumeric parseFloat(), and create strictNumeric() helper


## 2.84.0

Features:
- New box plot available in the mass UI summary chart.


## 2.83.0

Features:
- allow hiercluster to work with numeric dictionary term data

Fixes:
- Removed cloneDeep import to fix bundling issue
- detect and set the gdc version first before caching


## 2.82.1

Fixes:
- Removed cloneDeep import to fix bundling issue


## 2.82.0

Features:
- Added example of the .mclassOverride argument in the Additional Track Features cards


## 2.81.6

Fixes:
- report genome name on samtools-fasta error


## 2.81.5

General:
- Phenotree parser accepts a new 'unit' column for numeric terms.

Fixes:
- create src/helper.ts with joinUrl()
- prototype cnv filter prompt to change cnvMaxLength
- handle genes that has no expression data for any sample in the gene exp clustering tool
- Add a footnote to the bottom of survival plot p-value table to explaine that pvalues are still computed with all survival data when Survival Time Cut-Off is set


## 2.81.4-0

Fixes:
- if a small number of radios, show in a single line by default
- do not allow <3 genes in the termdb/cluster request and instruct the user to do a page refresh to clear the error


## 2.81.3

Fixes:
- use string concat to preserve the apiHost.geneExp path that was being stripped by url.resolve()


## 2.81.2

Fixes:
- use url.resolve() for GDC gene_selection route URL


## 2.81.1

Fixes:
- matrix cnv: when cnv has quantification, cell tooltip should show it in addition to gain/loss


## 2.81.0

Features:
- Instead of the `code updated` date, the header displays the release version a link to the appropriate github release page.


## 2.80.0

Features:
- inclusion of univariate results in a multivariable regression analysis is now a user-controllable option that is enabled in all datasets


## 2.79.7

Fixes:
- wait for the genelookup request to return before detecting when to display genesearch errors


## 2.79.6

Fixes:
- fix geneSearchBox errors: 1. type a valid gene name and enter, see "Gene not found". 2. type a valid gene name and enter, see previous gene typed. 3. type a valid gene name and enter, gene hits still showing.
- BAM Slicing Download and Sequence Reads: Disable Submit button when 1. case/file is loading, 2. Under Variants tab, variant not selected, 3. Under Gene or position tab, no valid result from search box.


## 2.79.5

Fixes:
- pass unfrozen filter to launch mds3 tk from Disco


## 2.79.4

Fixes:
- reset highlighted top/left dendrogram to black when data changed


## 2.79.3

Fixes:
- fix the workspace directory detection/loop when publishing packages


## 2.79.2

Fixes:
- fix the order of workspace entries, which affects order of publishing


## 2.79.1

Fixes:
- fix CI-related scripts to include shared workspace versioning and packing


## 2.79.0

Features:
- Survival plot: add a control "Survival Time Cut-Off" to filter out all the survival data with Time-to-Event longer than Survival Time Cut-Off

Fixes:
- section 508 issues in singleCellPlot controls: aria-label should be on element with roles
- wip fix to limit cnv track to under 200px for lots of cnv segments
- support new GDC /status api return in stale cache check
- survival plot: use pre-defined order in db for overlay and divideby
- scatter plot: use pre-defined order in db for divideby


## 2.78.0

Features:
- compute both univariate and multivariate analyses by default in multivariate regression analysis for Neuro-Oncology datasets
- Support GDC scrna gene exp API (only in qa-int) for GDC scRNA-seq plot

Fixes:
- address section 508 issues for GDC Sequence Read and BAM slicing download apps
- initialize optional matrix tw props in TwBase constructor


## 2.77.1

Fixes:
- genome browser plot now saves mds3 subtracks in state and recover from session


## 2.77.0

Features:
- May change the shape of lollipop skewers when the track is filtered or a subtrack.


## 2.76.2

Fixes:
- Address section 508 issues in OncoMatrix and Gene Expression Clustering tools
- fetch genomes supporting specific datasets from a specified host
- allow q.mode=continuous for q.type=custom-bin to fix numeric edit UI toggling


## 2.76.1

Fixes:
- At mass summary plot header, when there's only one subtype tab, do not show the toggle


## 2.76.0

Features:
- Support scRNAseq analysis tool in GFF

Fixes:
- improve text color contrast in PP SSM lollipop view


## 2.75.0

Features:
- wsiviewer - load files and metadata from db
- Add brain imaging as individual chart type, use a sample table to select samples to plot on template.
- Able to open an app card on an example with new `example` URL parameter.
- Integration tests for the sample view plot in the mass app.
- Prototype for about tab in mass ui. Intended to build out per dataset.
- display WSI metadata

Fixes:
- Disable sample view download data button when an invalid sample id is entered.
- revert opacity=0 on hidden legend items so they are always shown
- matrix groups should be sorted based on order defined in divideby term
- allow empty categorical term.values
- shouldn't show multiple testing correction when association test skipped due to limited sample size
- fix sample view WSI checkbox issue
- create a custom term with just one group the custom term has equal number of samples in each group
- At gdc bam slicing ui, replace outdated sample_type with new terms


## 2.74.2

Fixes:
- Mass app removes invalid plots from the state on init.


## 2.74.1

Fixes:
- always show Processing data... when a divideby term is selected for oncoMatrix and hierCluster
- Removed the host from the whole slide imaging card for testing


## 2.74.0

Features:
- WSIViewer launchable from runproteinpaint() as a mass plot.
- Example for the WSIViewer available from the app drawer.
- hierCluster: click left dendrogram to highlight selected cluster, and show options to list items (add link to GDC gene page for genes) and perform ORA

Fixes:
- At GDC lollipop subtrack, disable survival term when building the filter
- fix file-based session recovery of regression plot
- matrix divideby breaks when using gene exp


## 2.73.0

Features:
- From custom variable -> gene expression, submit one gene will launch violin plot overlayed by the custom variable, submit two genes will launch scatter plot colored by the custom variable.
- In the gene set edit UI: If available in the dataset, more controls are available to edit gene lists for top variably expressed genes.

Fixes:
- fix the error that when hiercluster is using divideBy, the tw will not show in Cases menu for gdc"
- from matrix term group edit menu, term group name submit button will close the term group edit menu.
- fix the error: from matrix term group edit menu, delete group name and submit still show the old name.
- Assign alive/dead labels to GDC survival exit codes
- add missing return in switch statement that breaks dual-term select ui
- when a term has no computable values, do not calculate descriptive stats that breaks
- Fix wsi request type issue


## 2.72.0

Features:
- support up to 1000 genes in GDC Gene Expression Clustering tool
- Add Whole Slide Images Viewer to the project


## 2.71.0

Features:
- In addition to launching the sample view, the user may also see a simplified list and/or create a group from selected samples from the facet table.
- Allow to divide hierCluster by a term
- Allow to launch geneExpression hierCluster from custom variable

Fixes:
- Proper pass case filter to GenesTable gdc query so ssm case count can correspond to filter


## 2.70.4

Fixes:
- Facet table renders for all datasets.
- oncomatrix and gene expression hiercluster genes menu: at editing a group, move the group selector from secondary menu to primary menu


## 2.70.3

Fixes:
- prototype to allow GDC dictionary terms to work for barchart and query data without any genomic filter


## 2.70.2

Fixes:
- on validating container, gdc logic will skip case caching and stale cache check
- improve getData() to handle missing bin config for gene exp term for better performance


## 2.70.1

Fixes:
- pp and gdc filter are passed to getDefaultBin request for gene exp terms etc. bins are always computed against cohort to be precise
- violin data request at gene exp termsetting ui observes filter0


## 2.70.0

Features:
- prototype periodic check if gdc case-id-cache is stale and re-cache

Fixes:
- Allow to add survival term to GDC gene expression clustering map


## 2.69.0

General:
- bug fix: when clicking labels on violin plot breaks on master

Features:
- matrix and hiercluster: allow to recompute term shown in continuous mode as zscore

Fixes:
- pass filter0 in barchart request to work for gdc data


## 2.68.0

Features:
- New Data Matrix and Gene Expression cards on the homepage
- Enable edit option for geneVariant terms in oncoMatrix
- New continuous variables scatter plot example available from the scatter plot card on the homepage.
- New GDC sample disco plot example available from the disco card on the homepage.
- implemented the "snp" term type for summarizing and analyzing sample genotypes for a given SNP
- allow the drag/drop of rows from non-clustered row groups
- Added Facet plot to the UI
- New gene expression example available from the scatter plot card on the homepage.
- In the gene set edit UI, user is able to choose returning all genes or compare against a predefined or custom gene set.
- Handle custom matrix geneset input option
- In GDC gene exp clustering, when screening user-defined gene sets, use a close-to-zero min_median_log2_uqfpkm parameter to keep more genes expressed at low level

Fixes:
- hierCluster group Add_Rows ui can only add compatible terms
- filter0 is passed to violin request and improve to enable type checking
- gene expression hierCluster group Add_Rows ui can only add gene expression terms
- pass filter0 at sampleScatter to enable gdc gene exp plot, remove duplicating backend call for gene exp data
- allow GDC gene exp scatter plot to show case name


## 2.67.1

Fixes:
- improve oncomatrix non-ci test to include gene expression and survival, and CNV-only cohort

DevOps:
- Trigger browser notiffications of dev events such as rebundling status


## 2.67.0

Features:
- Support inputing custom CNV segments in mds3 tk, improve cnv rendering
- Support overall survival data from gdc
- New Publications button in the ProteinPaint header. Results are searchable in the omnisearch.
- support drag-and-drop groupsetting for geneVariant term
- support geneVariant term in regression analysis

Fixes:
- provide null values to brush range if there is no selection on brushing
- hiercluster refactored not to pretend geneVariant term type
- Centralize filter rehydration
- hiercluster: set missing term type based on data type


## 2.66.0

Features:
- Added use case to open the single cell gene expression violin of a sample

Fixes:
- At oncomatrix, allow gene expression term to pull data on all cases
- matrix: hover/click menu over geneexp/metabolite rows should indicate term type, and do not show undefined for missing data
- singlecell native gene exp data is loaded from rds file; no longer grep
- Speed up top variably expressed genes query from gdc api, directly submit case filter and do not first retrieve list of cases
- fix definitions for termsbyid route


## 2.65.0

Features:
- Single cell plots support now color by gene if geneExpression data it is provided

Fixes:
- Handle json payload for requests that contain authentication token


## 2.64.0

Features:
- Allow switching to other color scheme for hierCluster

Fixes:
- getFilterName() treats geneExp and metabolite same as float terms
- use Mds3 ttype, to catch potential typescript errors, early in termdb/config route handler functions


## 2.63.6

Fixes:
- create minified msigdb and associate to hg38-test for CI
- set appropriate response headers for all responses


## 2.63.5

Fixes:
- bug fix to pass terms[] when filtering by metaboliteIntensity
- use diagnosis specific age cutoff for the CHC burden calculation
- mds3 tk assigns vocabApi.app.opts.genome in adhoc manner for gene search to work in stateless filter UI
- fix the detection of hierCluster term group when handling a gene expression cell click


## 2.63.4

Fixes:
- fix the generation of Function constructor arguments for dataset configured data getters and mappers


## 2.63.3

Fixes:
- make the matrix react to divide-by term edits from the label click


## 2.63.3-2

Features:
- Matrix plot survival term improvements: mouseover time-to-event and exit code info, color coding

## 2.63.3-1

Fixes:
- Replace "patients" with "samples" in barchart plots


## 2.63.3-0

Fixes:
- Fix termsetting scale for density plots

## 2.63.2

Fixes:
- bug fix to only apply niceNumLabels() when numeric tvs is not unbounded
- bug fix to allow for interactions with molecular variables in regression analysis
- test run on all genome tabix files on server launch to detect old index file issue early
- add missing jsonwebtoken import

DevOps:
- use esbuild in client unit and integration tests


## 2.63.1

Fixes:
- Fix setHostUrl function.

## 2.63.0

Features:
- Allow to add survival terms to oncoMatrix

Fixes:
- show a border on select dropdown elements, within sja scope

DevOps:
- replace client dev scripts and html to use esbuild-bundled code


## 2.62.0

Features:
- geneVariant term now supports grouping variants into predefined groups


## 2.61.2

Fixes:
- Limit the css reset to not conflict with embedder styles, by using scoped normalize css rules


## 2.61.1

Fixes:
- handle prebuilt matrix plots to work with the advanced sorter UI
- scope PP-specific css resets and styles to the root holder, such as the previously unscoped h2 style


## 2.61.0

Features:
- Adding sorting samples options for hierCluster


## 2.60.0

Features:
- Data for the hic whole genome view is cached for faster load. Additional UI improvements in the hic app.

Fixes:
- fixed rendering of barchart and violin when terms have uncomputable categories
- Fixed issues with the resolution in the hic detail view.


## 2.59.0

Features:
- GDC bam app can visualize truncated bam slice when streaming is terminated due to hitting max size
- Supported geneExpression filtering

Fixes:
- Mds3 backend reuse gene search helper to be able to find a gene by isoform access in addition to symbol


## 2.58.1

Fixes:
- import findParent in the groups component and create tests


## 2.58.0

General:
- Update custom mutation data instruction.

Features:
- Significant improvements to the whole genome hic app including: faster load, ability to launch the chromosome pair and detail view from runproteinpaint(), rendering fixes, additional min cutoff input, and change to reactive app.
- support dataset-specific healthcheck information
- In mds3 tk, add Point up/down option when in skewer mode

Fixes:
- Filter mutations checkbox is not shown for if there is no CGC
- Bcf url argument for mds3 tracks fixed.
- No empty gdc filter elements will be created when mapping pp filter to GDC format
- show the incomplete caching message in the gene expression app
- COSMIC mds3 track bug fix, number of variants will go down in subtrack with sample filtering


## 2.57.0

Features:
- enable 'lollipop' plot btn through tsne sample clicking for geneVariant terms

Fixes:
- GDC sequence reads viz no longer limits slicing range; the only limit is slice file size
- GDC bam slicing ui show actual number of available bam files which can be lower than 1000, fix scrollbar appearance
- Updated protein domain color is applied to all instances of this domain, not just first one
- replace 'view' with 'Sample view' on tsne sample label clicking


## 2.56.0

Features:
- Disco plot: added hambuger menu
- Disco plot: added option to render CNVs as heatmap and barchart
- Disco plot: added option to set percentile for CNV rendering


## 2.55.1

Fixes:
- prevent showing a blank CNV legend in the lolllipop app


## 2.55.0

Features:
- oncoMatrix: after hiding a category from divideBy term, add an option to divideBy button to bring it back

Fixes:
- numeric setdefaultq() will default to term's own default bin type rather than always hardcoding to regular-bin
- Pass request header containing session when querying arriba file which is controlled
- improve GDC cohortMAF ui to add case link and make scrollbar more apparent


## 2.54.0

Features:
- Click on protein domain legend to show menu options to toggle visibility and change color.

Fixes:
- email log bug fix


## 2.53.0

Features:
- Both mutation and sv/fusion data can be submitted in one ui to create custom mds3 tk
- New BCF card on the home page. See proteinpaint.stjude.org/?appcard=BCF.

Fixes:
- fix npm start
- address mds3 mclass legend error by not setting uninitiated flag to true


## 2.52.0

Features:
- enable downloading data for oncoMatrix


## 2.51.2

Fixes:
- fix position errors after oncoMatrix/hierCluster zooming in/out caused by outdated imgBox
- when parsing phenotree, enforce uncomputable categories are numbers also


## 2.51.1

Fixes:
- Oncomatrix do not allow to hide all the alteration groups


## 2.51.0

Features:
- Support survival term as outcome variable in regression analysis


## 2.50.0

Features:
- include auth test status in server healthcheck
- Hide synonymous mutations by default for GDC oncoMatrix
- Improve the matrix sorting options to easily toggle sorting by cnv and/or consequence

Fixes:
- fix the error from genomic alterations rendering when there are no mutations or CNV data
- In GDC query, do not supply empty "case_filters{content[]}" that will slow down API. lollipop and oncomatrix are now faster when there's no cohort
- at GDC bam slicing UI, the table listing available cases and bam files can be filtered by assay types
- Add to GDC oncoMatrix mutation/cnv buttons all available mutation/cnv classes in GDC instead of all available mutation/cnv classes in the current matrix


## 2.49.0

Features:
- Display hints about persisted matrix gene set and option to unhide CNV and mutations when there is no matrix data to render
- Stream data into and out of R using the run_R.js module
- Reenable the option to create a single sample cohort from a lollipop sample table/menu

Fixes:
- refactor to move all gdc plot launchers into a separate folder


## 2.48.1

Fixes:
- GDC bam slicing download app now calls gdc api directly from client without going through pp backend
- Group similar mutation class colors together when sorting matrix samples and if CNVs are displayed
- Add Single style for GDC oncoMatrix


## 2.48.0

Features:
- enable selecting individual mclasses upon clicking GDC oncomatrix mutation/cnv button

Fixes:
- Fix the timeout issues when using ky http client
- change the defination of trancating/protein-changing mutation, change oncomatrix mclasses sorting order
- Fix to unhide a survival series by clicking its corresponding legend entry
- Do not persist highlighted dendrogram branch selection when the hier. cluster data changes due to changes to cohort, clustering method, etc.
- Disable the geneset submit button when there there is less than a minNumGenes option (3 for hier cluster, 1 for matrix)


## 2.47.1

Fixes:
- Include gfClient to the pp deps image
- remove main menu renderer from disco plot


## 2.47.0

Features:
- Add Mutation and CNV control buttons for GDC. Hide CNV by default for GDC.

Fixes:
- Fix custom jwt processing by replacing the remaining webpack_require in auth code
- Do not force the sample table to be positioned relative to screen bottom after a sunburst click


## 2.46.4

Fixes:
- updated mclass definitions and rank for protein_altering_variant
- mds3 tk temporarily disables sample selection button in single sample table, to avoid creating single-case cohort in GDC
- deprecated term "sample_type" is dropped from GDC dictionary


## 2.46.3

Fixes:
- preliminary fix for mds3 tk using custom bcf file to pull mutated smples


## 2.46.2

Fixes:
- Dataset configuration should have limited access to server code


## 2.46.1

Fixes:
- when a term has only 2 categories, then only a single category needs to be tested in the association test
- Return early on server validation instead of proceeding with startup


## 2.46.0

Features:
- Migrate the CJS server workspace into an ESM package

Fixes:
- Fix disco plot width issue
- Restore drag to resize on legacy ds gene exp panel


## 2.45.0

Features:
- Add test-data-ids to enable mds3 e2e testing


## 2.44.0


## 2.43.2

Fixes:
- GDC BAM slicing will be terminated if slice file size exceeds a limit (user is informed)


## 2.43.1

Fixes:
- switching GDC mds3 track from gene to genomic mode it can properly display ssm now


## 2.43.0

Features:
- enable geneVariant legend group filter for hierCluster
- combine all dts (except for dt=4) into mutations/consequences legend group for dt without assay availability

Fixes:
- allow to use a simplified filterObj on mds3 tk that will be hydrated on launch


## 2.42.2

Fixes:
- mds3 tk sample summary table will scroll if too tall


## 2.42.1

Fixes:
- Replace require syntax with import to prevent bundling errors in client package bundlers


## 2.42.0

Features:
- upgrade node from v16 to v20

Fixes:
- Show user error message for an invalid genome provided in a URL. Error message contains the list of available genomes from that server.


## 2.41.1

Fixes:
- when downloading GDC bam slice (no caching), do not limit request region max size;
- Reload page while streaming/downloading gdc bam slice to client will not crash server
- GDC bam slice ui requires hitting Enter to search and no longer auto search to avoid showing duplicate ssm table
- support ?massnative=genome,dslabel url parameter shorthand


## 2.41.0

Features:
- adding geneset edit ui from Gene Expression chart button

Fixes:
- Bug fix to show correct category total size by passing a missing filter0
- profilegenevalue track reports subtrack file error in a legible way
- Bug fix for disco plot launched from sunburst shows aachange in sandbox header rather than undefined


## 2.40.8

Fixes:
- BAM track bug fix to handle reads with no sequence and not to break.
- BAM track bug fix to not to break by hide/show toggling at track menu
- In GDC BAM slicing, before creating new cache file, find out old enough ones to delete to free up storage
- Bug fix to convert "case." to "cases." in case_filters[] for GDC mds3 sunburst clicking to load sample table
- Bug fix for GDC mds3 category total sample count to respond/shrink with cohort change
- Prevent double-clicking on a sunburst ring so that same sample table will not appear duplicated


## 2.40.7

Fixes:
- Fix the detection of sorting-related updates in the matrix app, as distinct from the hier cluster
- Pass the cohort filter to the lollipop track from the matrix gene label click
- Pass the cohort filter to the lollipop track from the matrix and disco plot label click


## 2.40.6

Fixes:
- Refactor and improve backend GDC BAM slicing logic
- BAM track in variant-typing mode, read group header clicking is disabled due to known issue with GFF
- GDC BAM slicing will reject if range>=50kb to be safe
- reliably detect stale async results using a rx component api method
- Cancel stale fetch requests to unblock current geneset, matrix, and hierCluster requests that are being throttled by the browser's concurrent request limit
- Do not re-render the matrix controls as part of displaying a no data message when svg dimensions and layout have not been computed yet
- Do not assign a non-auth related error as a token verification message, which caused the matrix to not rerender even with subsequent valid data
- Do not display a mouseover over a hidden matrix or hier cluster svg
- an unrendered matrix or hierCluster should not react to window resize


## 2.40.5

Fixes:
- do not redispatch a plot_splice from the oncomatrix and gene expression launchers

## 2.40.4

Fixes:
- Hide the undo/redo buttons until a more thorough fix is implemented for the oncomatrix and gene expression

## 2.40.3

Fixes:
- Matrix must skip data processing steps after detecting stale action, to avoid confusing rerenders   

## 2.40.2

Fixes:
- Fix OncoMatrix and hierCluster brushing and list samples issue
- refresh the case count when there is no matching oncomatrix data
- pass opts.hierCluster in the launcher to handle create cohort
- hide the svg on error or matching data
- darken table2col row titles to meet Section 508 contrast requirements
- do not show the option to replace a gene expression/hierCluster term


## 2.40.1

Fixes:
- Return a defined adjusted state for the GDC matrix and gene expression tools, so that the undo/redo component can react
- Increase the contrast of the table header text in the BAM files and variants list
- Fix the geneFilter handling in the gdc tool launchers


## 2.40.0

Features:
- Hi-C whole genome view supports different matrix types (e.g. observed, expected, etc.). Users can select different matrix types from dropdown.
- The Hi-C whole genome view now calculates the cutoff on load and with user changes. Previously, the default was 5000.

Fixes:
- GDC bam slicing UI can still pull BAM files when experimental_strategy=Methylation Array filtering is used
- support navigation-by-keyboard of bam UI elements
- fix the display of no data error message and hiding of previously rendered heatmap in the hier cluster app
- For hierCluster, set left dendrogram position based on max gene label length, ignore variable labels.
- ignore the computed twlst of the hierCluster term group when tracking recoverable state
- Do not modify the hierCluster term group lst with server data, to avoid unnecessary state tracking and to prevent unwanted geneset edits
- Use the geneset edit UI when there is no initial computed geneset for hierCluster


## 2.39.6

Fixes:
- Do not show the "Edit" option when clicking a gene row label in matrix
- detect and handle race conditions in the matrix and hiercluster server data requests


## 2.39.5

Fixes:
- Use graphql query to replace /analysis/top_mutated_genes_by_project in GDC OncoMatrix
- Ensure that an embedder loading overlay gets triggered using the app callbacks.preDispatch option

## 2.39.4

Fixes:
- GDC bam slicing UI bug fix to forget previous coordinate input box search result
- Always trigger the closing of an embedder's loading overlay, even when there are no chart state changes
- Block track menu will not allow to hide a GDC bam tk, and no longer shows delete button for custom tracks


## 2.39.3

Fixes:
- Supply the missing api reference when launching a gdc matrix
- Option to override the matrix default of not rendering samples that are not annotated for any dictionary term, for more intuitive behavior in gene-centric use-cases
- Matrix should update when the filter0 changes while the geneset edit UI is displayed
- Ensure that the zoom controls has valid dimensions on update, in case it was initially rendered in an invisible div

DevOps:
- Detect unreleased notes in the CHANGELOG, in addition to the release.txt


## 2.39.2

Fixes:
- Detect empty hits before trying to render bam variants
- Reenable the handling of genome-level termdbs in the migrated server route
- Display an initial geneset edit UI when the GDC default matrix genes is empty
- Exclude embedder state in the standalone recover tracked state, for the matrix and hier cluster undo/redo


## 2.39.1

Fixes:
- Disable the term group menu for hierCluster gene expression term group, and remove the 'edit' and 'sort' options for other hier cluster term groups
- Fix the navigation of matrix and gene expression controls by keyboard


## 2.39.0

Features:
- GDC cohort-MAF tool: allow to customize output file columns
- Clicking matrix cell to show similar info table as hovering over the matrix cell.
- Mds3 track uses simpler radio buttons to toggle between view modes such as lollipop and occurrence

Fixes:
- Gene exp clustering will display an alert msg to inform user that a map is not doable when there is just one gene
- display total number of mutations on disco plot
- Fix oncomatrix error: adding dictionary term from row group menu
- Numeric termsetting edit UI allows a term to be default with custom bin config and will not switch to regular binning


## 2.38.1

Fixes:
- for hierCluster, nodejs always transform to zscore; use scaleLinear for improved heatmap rendering
- Fix the handling of multi-valued samples and group overlaps
- GDC gene exp clustering bug fix on querying data for dictionary variables and leads to speeding up


## 2.38.0

Features:
- Always show a menu after brushing matrix: Zoom in, List samples, and Add to a group/create cohort.

Fixes:
- Add clang missing dependency
- Fixed issues showing variable definition with termsetting instance, especially in chart edit menu.
- GDC OncoMatrix: use a more human-readable case ID as label instead of the UUID
- Fix the samplelst filter editor and auto-update of the pill label


## 2.37.0

Features:
- custom colors can now be assigned to custom groups

Fixes:
- Show a message about loading top gene in GDC hierCluster app


## 2.36.0

Features:
- show # of samples and add link for samples for dendrogram list sample menu option

Fixes:
- do not re-parse the already parsed result from cachedFetch
- Detect failure on GDC data caching and abort launch
- fix hierCluster gene dendrogram misaligned upon panning


## 2.35.1

Fixes:
- fix the toFixed error that randomly occurs when zoom on matrix.


## 2.35.0

Features:
- Click dendrogram to highlight sub-branches, zoom in and select cases underneath

Fixes:
- topVariablyExpressedGenes is changed from a GDC-specific route to general purpose route. Awaiting further work for non-gdc dataset


## 2.34.1

Fixes:
- GDC BAM slicing UI will reject non-BAM files.
- GDC BAM slicing UI now works with submitter or UUID of samples and aliquots, in addition to cases
- GDC BAM slicing UI shares a common route to retrieve ssm by case, reducing code duplication


## 2.34.0

Features:
- Disco plot UI now allows users to upload tab delimited data

Fixes:
- Use a urlTemplates.gene.defaultText option to make a gene external link more intuitive
- Allow ssm url to be supplied from both snvindel query and termdb, so termdb-less clinvar is able to link to ClinVar portal
- Hardcoded normalization methods replaced with values encoded in Hi-C files.
- Disco plot now detects and reports data issues from user submitted data.
- Gdc bam slice download handles case with no ssm; bam table changes to radio to force single-selection; table.js bug fix to use unique input name
- Fix the processing of hierCluster overrides


## 2.33.1

Fixes:
- Use a urlTemplates.gene.defaultText option to make a gene external link more intuitive

## 2.33.0

Features:
- GDC BAM slicing UI supports new "download mode", will directly download BAM slice to client, including unmapped reads.
- Click matrix cell to launch gene summary and case summary page, click row label to launch gene summary page, click case id to launch case summary


## 2.32.1

Fixes:
- Bug fix to allow mds3 track variant download to work again


## 2.32.0

Features:
- In mds3 track, new option allows to show/hide variant labels
- Support optional postRender and error callbacks from the embedded wrapper code

Fixes:
- Bug fix that creating mds3 subtrack with long filter name breaks


## 2.31.0

Features:
- highlight the row and column of the matrix cell when hovering over it, allow the users to select color for the highlighter
- profile plots now have filters to the left and the new data model is plotted
- Use the GDC gene expression API to request top variably expressed genes

Fixes:
- In genetic association analysis, principal component covariates now use actual term names from db, rather than hardcoded adhoc name


## 2.30.5

Fixes:
- After creating mds3 subtrack via filtering, term name may be printed with value if short enough
- Mutation AAchange showing in scatterplot and matrix are now based on canonical isoform
- Darken selected colors for gencode and sandbox title, to address Section 508 contrast issues


## 2.30.4

Fixes:
- skip the GDC aliquot caching when validating the server  configuration, data, and startup


## 2.30.3

Fixes:
- GDC maf ui indicates total size of selected files
- Bin default age ranges by 30 and 60 years for GDC age_at_diagnosis


## 2.30.2

Fixes:
- In mass sampleview, expanding tree branch everytime no longer triggers rerendering of disco/ssgq plots
- Disco: file name of downloaded svg preserves context including sample name and gene.
- Disco: by default it now prioritize CGC genes in hg38.
- Various scatterplot fixes: tooltip dot scale, divideBy bug
- Fix the session recovery within an embedder portal


## 2.30.1

Fixes:
- use a more specific class selector for detecting pill divs in the data download app


## 2.30.0

Features:
- Support clicking matrix legends and matrix legend group names to use as filters.

Fixes:
- Revert prev change that cause hic genome view to misalign


## 2.29.6

Fixes:
- Restore yellow highlight line when moving cursor over a genome browser block


## 2.29.5

Fixes:
- In GDC disco and bam slicing UI, detect when total number of SSM exceeds view limit and indicate such


## 2.29.4

Fixes:
- Supply the svg element as argument to the disco plot download handler
- in termsetting constructor option, getBodyParams() replaces getCurrentGeneNames() as a general and flexible solution

DevOps:
- fix the tp dir setup and package.json deps update for the integration test CI


## 2.29.3

Fixes:
- Bug fix to revert termdb/category route usage.
- search term with space character for genomic-equipped dataset should not break by gene search msg


## 2.29.2

Fixes:
- Use a jwt bearer auth to propagate basic session state to multiple PP server processes, beyond the server process that processed the /dslogin request
- Bug fix.


## 2.29.1
Fixes:
- Minor bug fixes.

## 2.29.0


## 2.28.0

Features:
- Added radar plots to the profile


## 2.27.2

- Correctly parse a null URL parameter value


## 2.27.1

Features:
- Disco plot UI with an example on the app drawer. Users can provide SNV, SV, and CNV data to create a disco plot.
- We can support now reading hic files for versions 7, 8 and 9
- Support different auth methods for the same dataset, by server route and app embedder.
- New button in geneset edit UI allowing to load top variably expressed genes in hierarchical clustering, for eligible datasets
- Support clicking matrix legends to use as filters.


## 2.27.0

Features:
- Prototyped single sample viewer
- Default bin configs for GDC numeric variables are determined on the fly and no longer hardcoded
- For matrix plot, when hovering over gene label, show the percentage of mutation (#mutated samples / #tested sample)
- Click the divide-by term at the top left corner of matrix plot to edit, replace, or delete
- Display average admix coefficient for filter-vs-population comparison in genome browser
- Prototyped a server route for cumulative burden estimates
- Prototyped support for disco plot to show adhoc data

Fixes:
- Fix for sorting the custom bin labels on numeric terms in violin plot
- Gracefully handle a Hi-C file with no frag resolutions
- Display Age at diagnosis in years instead of days for GDC
- Fix the GDC Days to birth axis issue
- Fix the issues results from term conversion between continous and discrete mode
- Indicate the original value unit in termsetting UI if the term value is converted; safety check on bin size to avoid crashes
- Add a safety check for the first bin stop and last bin start in numeric discrete termsetting, make the ui actually usable
- Bug fix for the broken single variant panel from mds3 tk, by requiring tooltipPrintValue() to return [{k,v}]
- Mds3 variant2samples.get() returns an object to wrap the optional bin labels
- Allow a sample to be missing files for disco and singleSampleGenomeQuantification data types and do not break server
- Display matrix cell tooltip as two column table, and group events of same dt under same heading
- Bug fix to not to print text when average admix value is missing; improve population item UI in genomebrowser controls
- Improve INFO field UI in genome browser group selection
- Option to disable switching GDC SSM lollipop track to genomic mode, due to issues with api query

DevOps:
- Support more release note section titles and their corresponding commit keywords
- Avoid unnecessarily running unit test CI, for pull requests with unaffected workspaces and on automated push
- Improve the release text detection and generator, to minimize potential conflicts when merging


## 2.26.1

Fix
- add a latest tag to the docker build
 
## 2.26.0

Features:
- For hg38-based datasets, Disco plot may prioritize gene labels by Cancer Gene Census genes.
- Numeric termsetting edit UI shows density curve at mode=continuous.
- Update gene filter to restrict filtering for multiple alteration groups.
- Unify click behavior for survival and cuminc legend items.
- Mds3 numeric axis (e.g. occurrence) y scale can be edited.
- PrOFILE polar and barchart bug fixes and improvements.
- Implemented at-risk count filter in mass cuminc plot
- GDC "Age at diagnosis" value by day is shown as "X years, Y days" in mds3 sample table.
- Prototype a hierarchical cluster plot using the matrix plot
- New Info fields from gnomAD added to clinvar datasets for mds3 track
- CancerHotspot hg19 data added for mds3 track
- Display sample and catergory numbers in each subgroup when hovering over term label in matrix plot


Fixes:
- Ignore hidden values when conducting association tests for mass barchart.
- Do not force a matrix barplot min scale to 0;
- Fix the missing tooltip when mousing over second+ continuous matrix barplot rows
- For matrix plot, when the "Group Samples By" variable has a predefined order, use that order for subgroups. 
- Fix the sessionid handling to allow more OncoMatrix data to be shown for a signed-in user.
- For SSM from GDC API, use consequence from canonical transcript designated by GDC.
- GDC SSM range query by graphql appropriately accounts for sample filtering from a subtrack.
- In GDC bam slicing block display, clicking on a transcript from native gene tk will disable the "View in protein" option.
- Improve the hierarchical clustering R script to include the scaling step.
- Add CNV information to label tooltips in disco plot.
- Fixed legend labels for continuous term and uncomputable categories in violin plot

 
## 2.25.0

Features:
- Display pairlst data, if available, for a fusion event on matrix cell mouseover
- Launch lollipop from a geneVariant row label of matrix
- User-controllable filter for at-risk counts in cumulative incidence plot
- Default binning improved for GDC numeric dictionary variables with stats{} from graphql query

Fixes:
- Bug fix to change cutoff grade for condition term
- Fix the matrix sample sorting by name, to use the display sampleName instead of sample ID
- Fix the matrux sample group sorting by group name, to use predefined or group name as applicable
- In lollipop tk, upon creating a subtk with a filtering criteria, sunburst generated from subtk will show correct total sample count for sunburst wedges by accounting for subtk filtering criteria. this fix works for both GDC and local TK
- Scatterplot bug fix to improve behavior upon filtering by gene mutation
- When filtering results in 0 eligible sample, big file query will not happen.

 
## 2.24.1

Devops:
- Fix the npm publish CI to use the list of changed workspace dirs as argument
- Fix the empty change detection in the version jump script

 
## 2.24.0

Features
- Profile plots have now filters and a download button
- Make disco plot rings width configurable
- Added to scatter plot scale dot option. Added also test for it.
- Support a reset button option for the rx recover component

Fixes:
- Selecting hundreds of samples from GDC lollipop no longer hangs or crashes (using a cached mapping to case uuid)
- Fix the numeric edit menu when violin plot data is requested for a GDC variable, which needs currentGeneNames
- Bug fix to show reduced sample summaries when creating sub-track from GDC lollipop (mds3) track
- Correctly handle special uncomputable numeric term values in a matrix row bar plot, when mode='continuous' 
- GDC OncoMatrix has switched to use case uuid but not case submitter id to align data, while still displaying submitter ids on UI; the latter is not unique between projects.

DevOps:
- Reuse a published dependencies image for releasing new image versions to improve build times and stability

 
## 2.19.2

Fixes
- Use import() instead of require() for dynamic import, so that rollup can bundle properly
 
## 2.19.1

Enhancements
- Display sample counts in matrix sample group labels, mouseovers, and legend.
- Option to toggle a matrix sample group visibility by clicking on the corresponding legend item

Fixes
- Cohort creation in the matrix plot, where sample atttribute mapping is required.
- Allow continuous variables to be added to GDC matrix without breaking. Next will support query of graphql API to retrieve min/max of the variables.
- Sort matrix samples by gene variant hits before grouping, then sort again within each group
- Reenable selecting samples from lollipop view for cohort creation. On the fly aliquote-to-case.case_id conversion is performed on
selected samples, allowing to create GDC cohort; next the conversion will be supported by caching to allow to work with large number of samples.

 
## 2.19.0

- Fusion event labels in disco plot are prioritized and displayed with a tooltip
- Various minor disco plot bug fixes
- Improved matrix sample sorting options and labels
- Option to truncate matrix labels for columns and rows
- Improved readme detection, sorting, and error handling
- Started type definitions for termwrapper and termsetting-related code
- Prototyped a custom profile barchart

 
## 2.18.3

- supported a matrix cell click option 
- added a dtsv case in the bulk.svjson parser
- prototyped new chart profileBarplot
- handled on the fly cnv call from genebody probe signals
- defaulted to truncate matrix samples against gene variant hits even when there are selected dictionary terms
- fixed the matrix rezoom-by-outline zooming out instead of zooming in
- fixed bugs found in 3d plot opened from the new dynamic scatter
 
## 2.18.2

- handle optional action.config in mass store.plot_edit()
- fix recover to not prematurely replace state
- fix LohArc import for rollup
 
## 2.18.1

- fix the rollup bundling error caused by the dynamic import of Disco.ts

 
## 2.18.0

- fixed the matrix sample grouping input lag, edit menu error, empty column bug
- contextualized the matrix row label mouseover title
- removed GDC terms that are IDs or cause server response errors
- removed the numeric axis in the matrix row label when switching from continuous to discrete mode 
- removed an empty matrix term group after its last remaining term gets moved to a different term 
- supported launching disco plot from a matrix sample label click
- improved the geneset edit UI by having group input and fixing bugs
- supported a standalone scatter plot button in the charts tab
- mds3 gdc convert to case.case_id on the fly for disco plot
- improved disco plot tooltip, ring logic, other features and bug fixes
- use typescript for genomes, dataset, termsetting code

 
## 2.17.0

- start using typescript in core code
- option to filter by survival data
- precompute intermediate cuminc data to improve server response
- reactivate the support for selecting samples in the matrix plot
- create an improved geneset edit UI that can be used in matrix and other plots
- disambiguate variant and testing status matrix data by alteration type and origin
- fix the matrix sorting by fusion data
- fix the GDC server-side data query for matrix data, using cnv_occurrences
- fix the barchart sort order
- option to customize the violin plot "thickeness"
- experimental: prototype more features in the new disco plot

 
## 2.16.0

- improve the matrix control layout, labels, and mouseover information
- option to display quantitative CNV data using a chromatic scale in the matrix plot
- support new flags to disable custom track ui to guard against html injection
- support divide-by term and regression curve fitting for sample scatter plot
- support downloading multiple charts as one svg image file for survival and sample scatter plots
- update the optional origin values for variant data
- improve wholegenome numeric data plotting

- fix epaint panel positioning
- manual info filtering due to bcftools not filtering multi-ALT
- fix violin plot bugs related to scales, uncomputable values, pvalue table, and condition terms
- detect missing sample vcf file

 
## 2.15.0

- pin the base node image version for the Docker build
- improved gene/variable search result logic and display
- more migrated disco plot features
- synchronize scatter groups with mass state.groups
- prototype sample scatter divide by variable
- fixed current and added new integration tests: regression, cuminc, search, matrix
- fixed the ordering of condition terms and added integration tests

GDC-related
- fix the missing gene isoform error, by allowing empty query result from the gdc genedb

 
## 2.14.4

- support a matrix sort filter for a multi-valued sample, where a non-targeted filter value may be used for sorting
- fix adding a gene term to the matrix plot, by including a unique termwrapper $id
- fix failing client-side integration tests
 
## 2.14.3

- use a null filter0 for the OncoMatrix
- use dataset-defined matrix settings in the GDC launcher
 
## 2.14.2

- fix the expected scope for local workspaces when bumping versions
- fix the serverconfig detection in the container app scripts
- cap cnv values in the disco plot
- use dissimilarity mesaure for computing y-axis of nodes
- test fixes

 
## 2.14.1

- fix the matrix zoom outline in firefox
- fix dom canvas scaling in browsers that do not support OffscreenCanvas
- fix unit and integration tests

GDC-related
- move the CGC filter input to the gene control menu
- label the OncoMatrix undo/redo buttons to address Section 508 errors
- fix and improve the zoom UI labels to address Section 508 warnings

 
## 2.14.0

- persisted custom terms in termdb-based charts and apps
- matrix zoom/pan/scrolling, canvas rendering
- customizable colors for overlays/legends in more charts
- improved termdb database schema, ETL scripts, and queries
- prototype dendograms and heatmap using rust
- reimplement disco plot in proteinpaint
- log-scale in violin plot
- more unit and integratin tests, inluding fixes and improvements

 
## 2.13.0

- matrix zoom and pan
- feature improvement and bug fixes for sampleScatter 
 
## 2.12.1

- Switch to npmjs registry for npm publishing.
 
## 2.11.2

- improved docker build and release
- sample lists when allowed for violin and sample scatter plots
 
## 2.11.2-1

- allow listing samples from rendered charts for authorized users
- improved gene variant filters
 
## 2.11.2-0

- added license
- simplified file requests
 
## 2.11.1

- copy the gdc.hg38.js file from sjpp/dataset for the gdc Docker build
- configure the gdc.hg38.js dataset to de-prioritize cnv data for matrix sorting

 
## 2.11.0

- check the user permission using session id when generating GDC BAM search results
- option to set a default geneSymbol for mds3 gene search
 
## 2.10.1

- fix the rollup bundling of client code that breaks GDC bundling
 
## 2.10.0

- option to select samples from mds3 track
- activated more integration and unit tests on CI

 
## 2.9.8-2

- Bundle all cards.
 
## 2.9.8-1

- Bundle spliceevent.prep.js, spliceevent.a53ss.js and spliceevent.exonskip.js
 
## 2.9.8-0

- Set a default cards directory ONLY if it exists.
 
## 2.9.7-0

- Bundle shared/vcf.js.
 
## 2.9.6-0

- Budle dictionary.parse.js.
 
## 2.9.5-0

- Bundle termdb initbinconfig.
 
## 2.9.4-0

- Bundle checkReadingFrame and bedj.parseBed to the server module
 
## 2.9.3-0

- fixed rollup bundle issue
 
## 2.9.2-0

- Add violin plot integration tests
- Bundle lines2R to server module

## 2.9.0

- Improved matrix sorting

GDC-related
- OncoMatrix analysis card prototyped

## 2.8.x

- Release testing only for continuous delivery

## 2.7.3

- Fix the duplicate rows in about:filesize in bam track 

## 2.7.2

GDC-related
- fit the gdc bam slice request by not using compression

## 2.7.1

- improve tvs and filter UIs, and fix the integration tests

GDC-related
- fix the alert visibility when submitting a BAM slice + variant selection

## 2.7.0

- samplelst edit UI
- bean plot over violin plot

GDC-related
- preliminary support for the GDC filter0 in the matrix plot 

## 2.6.1

- fixes to the summary plot toggling
- track integration test data including minimal reference data slices

GDC-related
- more checks for gdc bam slice download, indexing

## 2.6.0

- support a samplelst term-type
- Github Actions for unit tests

GDC-related
- launch a separate SSM lollipop track using a term/variable filter
- fix the package files list for the GDC build
- temporary fix to GDC permission check request

## 2.5.1

- fixes to server tests

GDC-related
- fix the handling of optional environment variable for GDC API URL

## 2.5.0

- support for MSigDb genesets
- violin and TSNE plot prototypes
- auto-column width and more sorting options for the matrix plot
- improvements to other MASS UI plots

GDC-related
- handle sessionid cookie for the portal.gdc.cancer.gov
- oncoprint-like prototype

## 2.4.0

- d3 upgrade to version 7
- prototype the sample scatter plot in the MASS UI

GDC-related
- Use the portal.gdc.* URL to handle the sessionid cookie, instead of api.gdc.* with X-Auth-Token

## 2.3.1

GDC-related
- fix the cohort filter handling for GDC case search and BAM slice
- input border for text and search input within sja_root div

Dev-related
- readme.html to easily navigate and view readme's in one place

## 2.3.0

- data download app in the MASS UI
- improvements to the cuminc plot
- app drawer refactor

GDC-related
- more customized mutation colors for Section 508 compliance

Dev-related
- Upgrade to Node 16 for development, non-breaking as transpilation still targets Node 12 for deployed builds,
until SJ servers are upgraded to have python3
- node-canvas 2.9.3, fixes hardcoded requirement for Node 12 fonts
- Support Apple Silicon for Docker builds
- Support developer containers

## 2.2.0

- option to easily override colors for mutation class and other styles
- Improvements to MASS UI plots, including a data downloader app
- Updates to the BAM sequence read app

## 2.1.5

- move all React wrapper code to the GDC frontend framework repo

## 2.1.4

- make the React wrapper work in the GDC frontend framework

## 2.1.3

- include utils/install.pp.js in the package 

## 2.1.2

- fix the Docker build and npm packing for pp-dist

## 2.1.1

- bug-fix for trailing comma in gencode bigbed
- BAM: determine by read width whether to clip arrowhead; clean up re-align logic

GDC-related
- alert if token is missing when doing GDC BAM slicing

## 2.1.0

- new regresssion options in MASS UI
- BAM track improvements
- started the MASS matrix prototype

## 2.0.0

### Breaking Changes

- Now uses bigbed dbsnp files
- Requires additional columns for termdb database tables: terms.[type, isleaf], subcohort_terms.[child_types, includes_types]

### Non-breaking features
- MASS UI: supersedes the dictionary tree-based UI as the default termdb portal app


## 1.10

- move targets/ contents under the build/ directory
- improve the app drawer and examples
- prototype cumulative incidence plots in the termdb app
- extract or synthesize data for testing  

### GDC-related

- Use the GDC API to view slices in the BAM track

## 1.9.1

- Synchronize the version update in client and server package.json
- Delete unneeded build scripts
- Fix the extraction of files from a clean git workspace

## 1.9.0

- Reorganize the code into a monorepo structure using NPM workspaces
- Split the build and packing scripts to handle each respective target
- TODO: improve SJ server and client builds 

### GDC-related

- Prototype a GDC-specific build script and Dockerfile 
- TODO: create tiny test data files to test GDc features while building a Docker image

## 1.8.3

- Export the base_zindex from client.js

## 1.8.2

- Selectively import and re-order code in mds3/makeTk to address bundling issues
in consumer apps or portal code that use Webpack v3

### GDC-related

- do not use the test/init.js and pp bundle for automated tests of gdc-related code

## 1.8.1

- Bug fix: use the webpack.config.client.js (renamed) in build/pack.sh

## 1.8.0

### GDC-related

- Support passing gene, filters, and ssm_id as props
(NOTE: URL parsed information will be deprecated when the gdc portal app switches to passing via props only)
- Highlight a lolliplot disc when ssm_id is available
- Link to sample aliquot information from a sample details table
