// The subset mode of linkScan: links carried by a few samples. A correlation across all samples is weak when a few of
// them carry the change, so this mode looks for a region whose methylation sets a small subset of the samples apart,
// and tests whether a feature near it, such as the expression of a gene, is moved the other way in those samples.
// The idea is EpiMix's (Zheng et al., Cell Rep Methods 2023), with a fixed outlier rule in place of its mixture model.
//
// Same scan file, samples, covariates and pairs as the correlation scan (see linkScan.rs). Per region:
//   Subset    methylation is adjusted for the covariates, as they are, and for the region's domain, by least squares.
//             A sample is in the low subset when its adjusted value is under the region's median by more than
//             MIN_DIFF and by more than MIN_SD robust standard deviations (1.4826 x the median absolute deviation);
//             the high subset likewise. A subset is tested when it has MIN_MEMBERS samples to MAX_SHARE of them:
//             a larger one is what the correlation scan is for.
//   Test      each feature is ranked across the samples and adjusted for the covariates. The sum of the subset's
//             adjusted ranks is taken as a z (sampling without replacement), signed so that above 0 is a link: low
//             methylation with a high feature, or high with low.
//   Per subset  its z with every feature on another chromosome is its own null: z is centered and scaled by their
//             mean and standard deviation, so that a subset that is a hidden subtype or a few odd samples, and
//             moves features everywhere, is not called for the features near its region.
//   Calling   the null z of all subsets are pooled. Per band of distance between region and feature (BANDS), the
//             threshold is the lowest z at which the pairs expected by chance, from the share of the null at or
//             above it, are at most `fdr` of the tested pairs of the band at or above it.
//   Left out  a called pair whose methylation difference as measured (subset minus the other samples, in the
//             subset's direction) is under MIN_RAW_DIFF: there the domain moved and not the region. And, when the
//             layer has copy_number (features x samples, log2 ratio, NaN where missing), a called pair where the
//             copy number of the feature differs between the subset and the others by more than COPY_DIFF (medians)
//             in the direction of the feature's difference, which a gain or a loss would give by itself.
//
//   Ranking   every tested feature also gets a score, for a test of sets of genes that needs no calling: its best z
//             over its pairs. A best z grows with the number of pairs, and a feature that varies more has more
//             room to move, so the score is the feature's rank by best z among the features like it, as a normal
//             quantile: those in the same fifth by number of pairs, by median and by median absolute deviation
//             of the feature (5 x 5 x 5 strata).
//
// Input: as linkScan.rs, with mode "subset"; file, layer, samples and fdr are used.
// Output: {samples, subsets, regions_with_subset, pairs, null_pairs, fdr, bands: [{from, to, pairs, z, fdr, calls}],
// calls, left_out: {copy_number, small_difference}, copy_number, links: [...], ranked: {features, genes, scores}}.
// ranked has the features with a pair, in the order of the file, with the gene and the score of each. z of a band is null without a
// threshold that holds its fdr. A link has what a link of the correlation scan has (rho and deltaBeta are that scan's
// own, in all the samples given; score is the z), and of its subset: subset ("low" or "high"), subsetSamples,
// subsetSampleNames, methDiff and featureDiff (the subset minus the other samples). Strongest first; a region and a
// feature are linked once, by the stronger subset.

use super::{
    CHUNK, dot, fifths_difference, ints, missing_as_median, missing_covariate, orthonormal, partial_correlation, ranks,
    residual, sample_columns, strings, unit,
};
use hdf5::File;
use rayon::prelude::*;
use serde_json::{Value, json};
use statrs::distribution::{ContinuousCDF, Normal};
use std::collections::{HashMap, HashSet};

/// a sample of a subset is at least this far from the region's median, as a methylation fraction, adjusted
const MIN_DIFF: f64 = 0.2;
/// and at least this many robust standard deviations
const MIN_SD: f64 = 3.0;
/// fewest samples in a subset
const MIN_MEMBERS: usize = 5;
/// largest share of the samples in a subset
const MAX_SHARE: f64 = 0.15;
/// smallest difference of a link's methylation as measured, subset against the others
const MIN_RAW_DIFF: f64 = 0.1;
/// a larger difference of the copy number (log2 ratio) of a feature, subset against the others, could explain a link
const COPY_DIFF: f64 = 0.2;
/// the bands of distance between a region and a feature, each with its own threshold
const BANDS: [f64; 6] = [0.0, 2e3, 2e4, 1e5, 1e6, f64::INFINITY];
/// the grid of z that the null is counted on and a threshold is one of
const Z_LOW: f64 = -30.0;
const Z_STEP: f64 = 0.02;
const Z_BINS: usize = 4500;

/// a tested pair: a subset of a region (direction -1 low, 1 high) and a feature
struct Pair {
    region: u32,
    sign: i8,
    feature: u32,
    distance: i32,
    z: f64,
}

/// what a chunk of regions gives
struct ChunkOut {
    subsets: usize,
    regions_with_subset: usize,
    /// the null z of the subsets, counted on the grid
    null: Vec<u64>,
    pairs: Vec<Pair>,
}

impl ChunkOut {
    fn new() -> Self {
        ChunkOut {
            subsets: 0,
            regions_with_subset: 0,
            null: vec![0; Z_BINS],
            pairs: vec![],
        }
    }
    fn add(mut self, mut other: ChunkOut) -> Self {
        self.subsets += other.subsets;
        self.regions_with_subset += other.regions_with_subset;
        for (a, b) in self.null.iter_mut().zip(&other.null) {
            *a += b;
        }
        self.pairs.append(&mut other.pairs);
        self
    }
}

pub fn scan(p: &Value) -> Result<Value, String> {
    let file = File::open(p["file"].as_str().ok_or("file is required")?).map_err(|e| format!("scan file: {}", e))?;
    let layer = p["layer"].as_str().ok_or("layer is required")?;
    let fdr = p["fdr"].as_f64().unwrap_or(0.05);
    if !(fdr > 0.0 && fdr < 1.0) {
        return Err("fdr must be between 0 and 1".into());
    }

    // ---- the samples ----
    let names = strings(&file, "samples")?;
    let cols: Vec<usize> = if p["samples"].is_array() {
        sample_columns(&names, &p["samples"])
    } else {
        (0..names.len()).collect()
    };
    let n = cols.len();
    let max_members = (MAX_SHARE * n as f64) as usize;
    if max_members < MIN_MEMBERS {
        return Err(format!(
            "{} of the scan's {} samples are given: a scan for links in a few samples takes at least {}",
            n,
            names.len(),
            (MIN_MEMBERS as f64 / MAX_SHARE).ceil()
        ));
    }
    let take = |row: &[f32]| -> Vec<f64> { cols.iter().map(|&c| row[c] as f64).collect() };

    // ---- what a value is adjusted for: the covariates as they are for the subsets and their test, ranked for the
    // correlation that a link reports ----
    let cov = file
        .dataset("covariates/values")
        .and_then(|d| d.read_2d::<f64>())
        .map_err(|e| format!("covariates: {}", e))?;
    let cov_rows: Vec<Vec<f64>> = cov.outer_iter().map(|r| cols.iter().map(|&c| r[c]).collect()).collect();
    if let Some(i) = missing_covariate(&cov_rows) {
        let names = strings(&file, "covariates/names").unwrap_or_default();
        return Err(format!(
            "covariate {} has no value for some samples; a scan file needs every covariate of every sample",
            names.get(i).cloned().unwrap_or_else(|| i.to_string())
        ));
    }
    let with_intercept = |rows: Vec<Vec<f64>>| -> Vec<Vec<f64>> {
        let mut columns = vec![vec![1.0; n]];
        columns.extend(rows);
        orthonormal(&columns)
    };
    let basis = with_intercept(cov_rows.clone());
    let basis_ranked = with_intercept(cov_rows.iter().map(|c| ranks(c)).collect());
    let residual_ranks = |raw: &[f64]| -> Option<Vec<f64>> {
        let filled = missing_as_median(raw)?;
        unit(residual(ranks(&filled), &basis_ranked))
    };

    // ---- the layer's features: adjusted ranks with a mean square of 1, None for a row that cannot be tested ----
    let g = format!("layers/{}", layer);
    let values = file
        .dataset(&format!("{}/values", g))
        .and_then(|d| d.read_2d::<f32>())
        .map_err(|e| format!("layer {}: {}", layer, e))?;
    let feature_raw: Vec<Vec<f64>> = values.outer_iter().map(|r| take(r.as_slice().unwrap())).collect();
    let feature_adj: Vec<Option<Vec<f64>>> = feature_raw
        .par_iter()
        .map(|r| {
            let v = unit(residual(ranks(&missing_as_median(r)?), &basis))?;
            Some(v.iter().map(|x| x * (n as f64).sqrt()).collect())
        })
        .collect();
    let n_features = feature_raw.len();
    let testable: Vec<bool> = feature_adj.iter().map(|f| f.is_some()).collect();
    // by sample, so that the z of a subset with every feature is the sum of its samples' rows
    let by_sample: Vec<Vec<f64>> = (0..n)
        .into_par_iter()
        .map(|i| feature_adj.iter().map(|f| f.as_ref().map_or(0.0, |v| v[i])).collect())
        .collect();
    drop(feature_adj);
    let feature_name = strings(&file, &format!("{}/name", g))?;
    let feature_gene = strings(&file, &format!("{}/gene", g))?;
    let feature_chr = strings(&file, &format!("{}/chr", g))?;
    let feature_pos = ints(&file, &format!("{}/pos", g))?;

    // ---- the domains: what is left of each beside the covariates, at length 1; all 0 for one they explain whole ----
    let bins = file
        .dataset("bins/beta")
        .and_then(|d| d.read_2d::<f32>())
        .map_err(|e| format!("bins: {}", e))?;
    let bin_rows: Vec<Vec<f64>> = bins.outer_iter().map(|r| take(r.as_slice().unwrap())).collect();
    let bin_adj: Vec<Option<Vec<f64>>> = bin_rows
        .par_iter()
        .map(|r| {
            let e = residual(missing_as_median(r)?, &basis);
            let norm2 = dot(&e, &e);
            Some(if norm2 > 1e-12 {
                e.iter().map(|x| x / norm2.sqrt()).collect()
            } else {
                vec![0.0; n]
            })
        })
        .collect();

    // ---- the regions and the pairs ----
    let region_chr = strings(&file, "regions/chr")?;
    let (start, stop, n_cpg, bin) = (
        ints(&file, "regions/start")?,
        ints(&file, "regions/stop")?,
        ints(&file, "regions/n_cpg")?,
        ints(&file, "regions/bin")?,
    );
    let ccre = file
        .dataset("regions/ccre")
        .and_then(|d| d.read_1d::<u8>())
        .map_err(|e| format!("regions/ccre: {}", e))?;
    let (pair_region, pair_feature, pair_distance) = (
        ints(&file, &format!("{}/pair_region", g))?,
        ints(&file, &format!("{}/pair_feature", g))?,
        ints(&file, &format!("{}/pair_distance", g))?,
    );
    let n_regions = start.len();
    // first[r]..first[r + 1]: the pairs of region r
    let mut first = vec![0usize; n_regions + 1];
    for &r in &pair_region {
        first[r as usize + 1] += 1;
    }
    for r in 0..n_regions {
        first[r + 1] += first[r];
    }
    // per chromosome of a region: the features that are its null, on other chromosomes
    let mut null_features: HashMap<&str, Vec<u32>> = HashMap::new();
    for c in &region_chr {
        null_features.entry(c.as_str()).or_insert_with(|| {
            (0..n_features)
                .filter(|&f| testable[f] && feature_chr[f] != *c)
                .map(|f| f as u32)
                .collect()
        });
    }

    // the adjusted methylation of a region, and its subsets
    let subsets_of_region = |r: usize, raw: &[f64]| -> Vec<(i8, Vec<usize>)> {
        let (Some(filled), Some(domain)) = (missing_as_median(raw), bin_adj[bin[r] as usize].as_ref()) else {
            return vec![];
        };
        let adjusted = residual(residual(filled, &basis), std::slice::from_ref(domain));
        subsets_of(&adjusted, raw, max_members)
    };

    // ---- every subset against every feature: its null, and its pairs ----
    let beta = file
        .dataset("regions/beta")
        .map_err(|e| format!("regions/beta: {}", e))?;
    let mut out = ChunkOut::new();
    for a in (0..n_regions).step_by(CHUNK) {
        let b = (a + CHUNK).min(n_regions);
        let rows = beta
            .read_slice_2d::<f32, _>(hdf5::Selection::from((a..b, ..)))
            .map_err(|e| format!("regions/beta: {}", e))?;
        let part = (a..b)
            .into_par_iter()
            .fold(ChunkOut::new, |mut acc, r| {
                let raw = take(rows.row(r - a).as_slice().unwrap());
                let found = subsets_of_region(r, &raw);
                acc.regions_with_subset += !found.is_empty() as usize;
                let null = &null_features[region_chr[r].as_str()];
                for (sign, members) in found {
                    let mut z = vec![0.0; n_features];
                    for &m in &members {
                        for (s, x) in z.iter_mut().zip(&by_sample[m]) {
                            *s += x;
                        }
                    }
                    let k = members.len() as f64;
                    let scale = -(sign as f64) / (k * (n as f64 - k) / (n as f64 - 1.0)).sqrt();
                    let (mut sum, mut squares) = (0.0, 0.0);
                    for &f in null {
                        let v = z[f as usize] * scale;
                        sum += v;
                        squares += v * v;
                    }
                    let mean = sum / null.len() as f64;
                    let sd = (squares / null.len() as f64 - mean * mean).sqrt();
                    if !(sd > 1e-9) {
                        continue; // no feature on another chromosome, or none that the subset moves apart
                    }
                    acc.subsets += 1;
                    for &f in null {
                        acc.null[grid_index((z[f as usize] * scale - mean) / sd)] += 1;
                    }
                    for i in first[r]..first[r + 1] {
                        let f = pair_feature[i] as usize;
                        if testable[f] {
                            acc.pairs.push(Pair {
                                region: r as u32,
                                sign,
                                feature: f as u32,
                                distance: pair_distance[i],
                                z: (z[f] * scale - mean) / sd,
                            });
                        }
                    }
                }
                acc
            })
            .reduce(ChunkOut::new, ChunkOut::add);
        out = out.add(part);
    }
    let null_pairs: u64 = out.null.iter().sum();
    if null_pairs == 0 {
        return Err("no subset of the samples to test: no pair to set the threshold with".into());
    }

    // ---- the threshold of each band of distance, and the pairs called ----
    let tail = null_tail(&out.null);
    let mut bands: Vec<Value> = Vec::new();
    let mut called: Vec<&Pair> = Vec::new();
    let mut fdr_at: f64 = 0.0;
    for w in BANDS.windows(2) {
        let within: Vec<&Pair> = out
            .pairs
            .iter()
            .filter(|p| (p.distance.abs() as f64) >= w[0] && (p.distance.abs() as f64) < w[1])
            .collect();
        let mut z: Vec<f64> = within.iter().map(|p| p.z).collect();
        z.sort_by(|a, b| a.total_cmp(b));
        let at = threshold(&z, &tail, fdr);
        let calls: Vec<&Pair> = match at {
            Some((t, _)) => within.into_iter().filter(|p| p.z >= t).collect(),
            None => vec![],
        };
        if let Some((_, rate)) = at {
            fdr_at = fdr_at.max(rate);
        }
        bands.push(json!({
            "from": w[0], "to": if w[1].is_finite() { json!(w[1]) } else { Value::Null }, "pairs": z.len(),
            "z": at.map(|x| x.0), "fdr": at.map(|x| x.1), "calls": calls.len()
        }));
        called.extend(calls);
    }
    called.sort_by(|a, b| {
        b.z.total_cmp(&a.z)
            .then(a.region.cmp(&b.region))
            .then(a.feature.cmp(&b.feature))
    });

    // ---- every tested feature by its best z, among the features like it ----
    let mut best = vec![f64::NEG_INFINITY; n_features];
    let mut tested = vec![0.0; n_features];
    for p in &out.pairs {
        best[p.feature as usize] = best[p.feature as usize].max(p.z);
        tested[p.feature as usize] += 1.0;
    }
    let with_pair: Vec<usize> = (0..n_features).filter(|&f| tested[f] > 0.0).collect();
    let of = |v: &[f64]| -> Vec<f64> { with_pair.iter().map(|&f| v[f]).collect() };
    let middle: Vec<f64> = with_pair.iter().map(|&f| median(feature_raw[f].clone())).collect();
    let spread: Vec<f64> = with_pair
        .iter()
        .zip(&middle)
        .map(|(&f, mid)| median(feature_raw[f].iter().map(|x| (x - mid).abs()).collect()))
        .collect();
    let scores = scores_among_alike(&of(&best), &[&of(&tested), &middle, &spread]);

    // ---- what a link reports, without the pairs left out ----
    // the copy number of each feature: only in a file that has it
    let copy_number = file
        .dataset(&format!("{}/copy_number", g))
        .ok()
        .map(|d| d.read_2d::<f32>().map_err(|e| format!("{}/copy_number: {}", g, e)))
        .transpose()?;
    if copy_number
        .as_ref()
        .is_some_and(|c| c.nrows() != n_features || c.ncols() != names.len())
    {
        return Err(format!(
            "{}/copy_number does not go with the features and the samples",
            g
        ));
    }
    let fifth = n / 5;
    let (mut by_copy_number, mut small_difference) = (0, 0);
    let mut linked: HashSet<(u32, u32)> = HashSet::new();
    let mut region_rows: HashMap<u32, Vec<f64>> = HashMap::new();
    let mut links: Vec<Value> = Vec::new();
    for c in &called {
        let (r, f) = (c.region as usize, c.feature as usize);
        if !region_rows.contains_key(&c.region) {
            let row = beta
                .read_slice_2d::<f32, _>(hdf5::Selection::from((r..r + 1, ..)))
                .map_err(|e| format!("regions/beta: {}", e))?;
            region_rows.insert(c.region, take(row.row(0).as_slice().unwrap()));
        }
        let raw = &region_rows[&c.region];
        let Some((_, members)) = subsets_of_region(r, raw).into_iter().find(|s| s.0 == c.sign) else {
            return Err("a called subset was not found again".into());
        };
        let meth_diff = difference(raw, &members, mean);
        let feature_diff = difference(&feature_raw[f], &members, mean);
        if let Some(cn) = &copy_number {
            let diff = difference(&take(cn.row(f).as_slice().unwrap()), &members, median);
            if (feature_diff > 0.0 && diff > COPY_DIFF) || (feature_diff <= 0.0 && diff < -COPY_DIFF) {
                by_copy_number += 1;
                continue;
            }
        }
        if !(meth_diff * c.sign as f64 >= MIN_RAW_DIFF) {
            small_difference += 1;
            continue;
        }
        if !linked.insert((c.region, c.feature)) {
            continue; // linked by a stronger subset of the region
        }
        // the correlation scan's own measures of the pair, in all the samples
        let (Some(x), Some(y), Some(l)) = (
            residual_ranks(raw),
            residual_ranks(&feature_raw[f]),
            residual_ranks(&bin_rows[bin[r] as usize]),
        ) else {
            continue;
        };
        let rho = partial_correlation(dot(&x, &y), dot(&x, &l), dot(&y, &l));
        let delta = fifths_difference(raw, &feature_raw[f], fifth);
        if !rho.is_finite() || !delta.is_finite() {
            continue;
        }
        links.push(json!({
            "chr": region_chr[r], "start": start[r], "stop": stop[r], "nCpg": n_cpg[r], "ccre": ccre[r] == 1,
            "feature": feature_name[f], "gene": feature_gene[f], "pos": feature_pos[f], "distance": c.distance,
            "rho": rho, "deltaBeta": delta, "score": c.z, "subset": if c.sign < 0 { "low" } else { "high" },
            "subsetSamples": members.len(), "methDiff": meth_diff, "featureDiff": feature_diff,
            "subsetSampleNames": members.iter().map(|&m| names[cols[m]].as_str()).collect::<Vec<&str>>()
        }));
    }
    Ok(json!({
        "samples": n,
        // the samples that were scanned: a subset's other samples are the rest of these
        "sampleNames": cols.iter().map(|&c| names[c].as_str()).collect::<Vec<&str>>(),
        "subsets": out.subsets, "regions_with_subset": out.regions_with_subset,
        "pairs": out.pairs.len(), "null_pairs": null_pairs, "fdr": fdr_at, "bands": bands, "calls": called.len(),
        "left_out": {"copy_number": by_copy_number, "small_difference": small_difference},
        "copy_number": copy_number.is_some(), "links": links,
        "ranked": {
            "features": with_pair.iter().map(|&f| feature_name[f].as_str()).collect::<Vec<&str>>(),
            "genes": with_pair.iter().map(|&f| feature_gene[f].as_str()).collect::<Vec<&str>>(),
            "scores": scores
        }
    }))
}

/// The subsets of a row of adjusted values, as (direction, samples): -1 for the samples far under the row's median,
/// 1 for those far above it. A sample without a value as measured (NaN in `raw`) is in no subset.
fn subsets_of(adjusted: &[f64], raw: &[f64], max_members: usize) -> Vec<(i8, Vec<usize>)> {
    let mid = median(adjusted.to_vec());
    let from_mid: Vec<f64> = adjusted.iter().map(|x| x - mid).collect();
    let cut = (MIN_SD * 1.4826 * median(from_mid.iter().map(|x| x.abs()).collect())).max(MIN_DIFF);
    [-1i8, 1]
        .iter()
        .copied()
        .filter_map(|sign| {
            let members: Vec<usize> = (0..from_mid.len())
                .filter(|&i| sign as f64 * from_mid[i] > cut && !raw[i].is_nan())
                .collect();
            (MIN_MEMBERS..=max_members)
                .contains(&members.len())
                .then_some((sign, members))
        })
        .collect()
}

/// The fifth that each value is in, 0 to 4, by its rank; equal values rank in the order given
fn fifths(v: &[f64]) -> Vec<usize> {
    let mut order: Vec<usize> = (0..v.len()).collect();
    order.sort_by(|&a, &b| v[a].total_cmp(&v[b]));
    let mut fifth = vec![0; v.len()];
    for (at, &i) in order.iter().enumerate() {
        // the cuts lie at the fifths of the ranks 1 to n, and a rank on a cut is under it
        let rank = at as f64 + 1.0;
        fifth[i] = (1..5)
            .filter(|&k| rank > 1.0 + (v.len() as f64 - 1.0) * k as f64 / 5.0)
            .count();
    }
    fifth
}

/// Each value as a normal quantile of its rank among the values alike: those in the same fifth of every one of
/// `by`. Equal values share the mean of their ranks, and a rank r of n is the quantile of (r - 0.5) / n.
fn scores_among_alike(v: &[f64], by: &[&[f64]]) -> Vec<f64> {
    let mut stratum = vec![0usize; v.len()];
    for b in by {
        for (s, f) in stratum.iter_mut().zip(fifths(b)) {
            *s = *s * 5 + f;
        }
    }
    let mut members: HashMap<usize, Vec<usize>> = HashMap::new();
    for (i, s) in stratum.iter().enumerate() {
        members.entry(*s).or_default().push(i);
    }
    let normal = Normal::new(0.0, 1.0).unwrap();
    let mut score = vec![0.0; v.len()];
    for idx in members.values() {
        let rank = ranks(&idx.iter().map(|&i| v[i]).collect::<Vec<f64>>());
        for (&i, r) in idx.iter().zip(rank) {
            score[i] = normal.inverse_cdf((r - 0.5) / idx.len() as f64);
        }
    }
    score
}

/// of the values that are not missing; NaN without one
fn median(mut v: Vec<f64>) -> f64 {
    v.retain(|x| !x.is_nan());
    if v.is_empty() {
        return f64::NAN;
    }
    v.sort_by(|a, b| a.total_cmp(b));
    let mid = v.len() / 2;
    if v.len() % 2 == 1 {
        v[mid]
    } else {
        (v[mid - 1] + v[mid]) / 2.0
    }
}

/// of the values that are not missing; NaN without one
fn mean(v: Vec<f64>) -> f64 {
    let present: Vec<f64> = v.into_iter().filter(|x| !x.is_nan()).collect();
    present.iter().sum::<f64>() / present.len() as f64
}

/// the members' values against the other samples', each summed up by `of`: the first minus the second
fn difference(v: &[f64], members: &[usize], of: fn(Vec<f64>) -> f64) -> f64 {
    let mut inside = vec![false; v.len()];
    for &m in members {
        inside[m] = true;
    }
    let pick = |want: bool| -> Vec<f64> { (0..v.len()).filter(|&i| inside[i] == want).map(|i| v[i]).collect() };
    of(pick(true)) - of(pick(false))
}

/// where a z is counted on the grid; one beyond the grid counts at its end
fn grid_index(z: f64) -> usize {
    (((z - Z_LOW) / Z_STEP).floor().max(0.0) as usize).min(Z_BINS - 1)
}

/// per step of the grid: the share of the null at or above it
fn null_tail(null: &[u64]) -> Vec<f64> {
    let total: u64 = null.iter().sum();
    let mut above = 0u64;
    let mut tail: Vec<f64> = null
        .iter()
        .rev()
        .map(|&c| {
            above += c;
            above as f64 / total as f64
        })
        .collect();
    tail.reverse();
    tail
}

/// The lowest z of the grid at which the pairs expected by chance are at most `fdr` of the pairs at or above it,
/// with that share. `z` are the tested pairs, sorted up; `tail` is the share of the null at or above each step.
fn threshold(z: &[f64], tail: &[f64], fdr: f64) -> Option<(f64, f64)> {
    for (i, share) in tail.iter().enumerate() {
        let edge = Z_LOW + i as f64 * Z_STEP;
        let above = z.len() - z.partition_point(|&x| x < edge);
        if above == 0 {
            return None;
        }
        let rate = share * z.len() as f64 / above as f64;
        if rate <= fdr {
            return Some((edge, rate));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 40 values near 0 with the first `low` far under and the last `high` far above
    fn row(low: usize, high: usize) -> Vec<f64> {
        (0..40)
            .map(|i| {
                let noise = (i % 5) as f64 * 0.01;
                if i < low {
                    -0.5 + noise
                } else if i >= 40 - high {
                    0.5 + noise
                } else {
                    noise
                }
            })
            .collect()
    }

    #[test]
    fn samples_far_from_the_median_are_a_subset() {
        let v = row(5, 0);
        assert_eq!(subsets_of(&v, &v, 6), vec![(-1, vec![0, 1, 2, 3, 4])]);
        let v = row(0, 6);
        assert_eq!(subsets_of(&v, &v, 6), vec![(1, vec![34, 35, 36, 37, 38, 39])]);
    }

    #[test]
    fn a_subset_too_small_or_too_large_is_not_one() {
        let v = row(4, 0);
        assert!(subsets_of(&v, &v, 6).is_empty());
        let v = row(7, 0);
        assert!(subsets_of(&v, &v, 6).is_empty());
    }

    #[test]
    fn a_sample_without_a_value_is_in_no_subset() {
        // filled with the median before the adjustment, so only its own missing value keeps it out
        let v = row(6, 0);
        let mut raw = v.clone();
        raw[0] = f64::NAN;
        assert_eq!(subsets_of(&v, &raw, 6), vec![(-1, vec![1, 2, 3, 4, 5])]);
    }

    #[test]
    fn a_small_departure_is_not_a_subset() {
        // 3 robust SD away, but under MIN_DIFF
        let v: Vec<f64> = (0..40)
            .map(|i| if i < 5 { 0.15 } else { (i % 5) as f64 * 0.001 })
            .collect();
        assert!(subsets_of(&v, &v, 6).is_empty());
    }

    #[test]
    fn the_difference_is_of_the_subset_against_the_others() {
        let v = [1.0, 3.0, f64::NAN, 10.0, 20.0];
        assert_eq!(difference(&v, &[0, 1], mean), 2.0 - 15.0);
        assert_eq!(difference(&v, &[0, 1, 2], median), 2.0 - 15.0);
    }

    #[test]
    fn the_threshold_is_the_lowest_z_that_holds_the_fdr() {
        // null: 1000 pairs at z 0 and 1 at z 4. Tested: 100 pairs at z 0 and 10 at z 5
        let mut null = vec![0u64; Z_BINS];
        null[grid_index(0.0)] = 1000;
        null[grid_index(4.0)] = 1;
        let tail = null_tail(&null);
        assert_eq!(tail[0], 1.0);
        let mut z = vec![0.0; 100];
        z.extend(vec![5.0; 10]);
        // above z 0 the null share is 1/1001 and 10 of 110 pairs are left: 0.011 expected by chance of 10
        let (t, rate) = threshold(&z, &tail, 0.05).unwrap();
        assert!(t > 0.0 && t <= 0.03, "{}", t);
        assert!((rate - 110.0 / 1001.0 / 10.0).abs() < 1e-12);
        // no threshold when what is expected by chance is never a small enough share
        assert_eq!(threshold(&vec![0.0; 100], &tail, 0.05), None);
    }

    #[test]
    fn values_are_cut_into_fifths_by_rank() {
        // 10 values: two per fifth, and equal values in the order given
        let v = [9.0, 0.0, 1.0, 1.0, 1.0, 5.0, 6.0, 7.0, 8.0, 2.0];
        assert_eq!(fifths(&v), vec![4, 0, 0, 1, 1, 2, 3, 3, 4, 2]);
    }

    #[test]
    fn a_score_is_the_rank_among_the_values_alike() {
        // the fifths of `by` pair the values up: (1, 2), (3, 4), (5, 50), (40, 30), (20, 10)
        let by: Vec<f64> = (0..10).map(|i| i as f64).collect();
        let v = [1.0, 2.0, 3.0, 4.0, 5.0, 50.0, 40.0, 30.0, 20.0, 10.0];
        let s = scores_among_alike(&v, &[&by]);
        for (low, high) in [(0, 1), (2, 3), (4, 5), (7, 6), (9, 8)] {
            assert!(s[low] < 0.0 && (s[low] + s[high]).abs() < 1e-12, "{:?}", s);
        }
        // the lower of two is at the quantile of 0.25
        assert!((s[0] + 0.6744897501960817).abs() < 1e-9, "{}", s[0]);
        // equal values share a rank
        assert_eq!(scores_among_alike(&[1.0, 1.0], &[&[0.0, 0.0]]), vec![0.0, 0.0]);
    }

    #[test]
    fn a_z_beyond_the_grid_counts_at_its_end() {
        assert_eq!(grid_index(-100.0), 0);
        assert_eq!(grid_index(100.0), Z_BINS - 1);
        assert_eq!(grid_index(f64::NAN), 0);
    }
}
