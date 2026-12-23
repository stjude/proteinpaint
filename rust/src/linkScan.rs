// Scan for links between the methylation of a region and a feature near it, such as the expression of a gene, in a
// set of samples: the regions whose methylation is lower in the samples where the feature is higher (a negative link),
// or higher (a positive link).
//
// Everything that does not depend on the samples is in the dataset's scan file (HDF5), made outside the portal: the
// regions and their methylation, the covariates, the features of each layer, and which region is tested against which
// feature. Its layout (every matrix is rows x samples, NaN where missing; covariates have no missing value):
//   samples                       names
//   covariates/names, values      what a correlation is adjusted for (covariates x samples)
//   covariates/group_difference   1 for a covariate that a methylation difference between two groups is adjusted for
//   regions/chr, start, stop, n_cpg, ccre, bin    bin: the row of bins/beta of the wider domain around the region
//   regions/beta, bins/beta
//   layers/<layer>/name, chr, pos, gene, values
//   layers/<layer>/pair_region, pair_feature, pair_distance    the pairs to test, sorted by region
//   layers/<layer>/pair_part, parts    optional: where the region of each pair lies for the feature's gene, as an
//                                      index into the names of parts, such as "promoter" and "gene body"
//   layers/<layer>/class, class_column optional: what each feature is, in the dataset's words (empty for a feature
//                                      without one), and the name and the description of the column that shows it
//
// Per pair: the rank correlation, across the samples given, of the region's methylation and the feature, adjusted for
// the covariates and for the methylation of the region's domain (a partial correlation; ranks, covariates and domain
// are those of the samples given). A link is a pair with a correlation of the direction asked for.
//
// Which pairs are links is decided against pairs that cannot be one: every feature against NULL_REGIONS random regions
// on other chromosomes. Such pairs are correlated more often than a P-value allows for, since methylation and
// expression vary together genome-wide, so a threshold from the P-values alone lets too many through. The threshold
// here is the weakest correlation at which the pairs expected by chance, from the share of the null pairs that reach
// it, are at most `fdr` of the pairs called. Each direction has its own threshold, from the null pairs on its side.
//
// Input, one line of JSON on stdin:
//   file      path of the scan file
//   layer     name of the layer to test
//   samples   names of the samples to scan in (all of the file's samples without it); or
//   groups    two arrays of names: the scan is run in all of them, and each link also gets the difference between
//             the groups (second minus first) of the region's methylation, adjusted for the flagged covariates, and
//             of the feature, with a P and a Benjamini-Hochberg q over the links' regions and features
//             Without groups, each link gets the difference of its feature in every group of samples that a
//             covariate marks (one with the values 0 and 1 only, such as a subtype): groupDiffs
//   fdr       default 0.05
//   direction "negative" (the default), "positive" or "both"
//   list      "samples": nothing is scanned, and the output is {samples: [the names of the file's samples]}; only
//             the file is needed with it
// Output, JSON on stdout: {samples, df, pairs, null_pairs, rho_threshold, null_at_threshold, fdr, links: [...],
// seconds, peak_memory_mb}, or {error}. rho_threshold and null_at_threshold are of the negative links, with
// rho_threshold_positive and null_at_threshold_positive for the positive ones; fdr is the larger of the two reached.
// screen_reached: every pair of a direction that passed CANDIDATE_P is a link, so weaker pairs might be links too.
// The negative links come first, strongest first, then the positive ones.

use hdf5::File;
use hdf5::types::VarLenUnicode;
use nalgebra::{DMatrix, DVector};
use rayon::prelude::*;
use serde_json::{Value, json};
use statrs::distribution::{ContinuousCDF, StudentsT};
use std::collections::HashMap;
use std::io;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Instant;

mod peak_rss;
mod stats_functions;
use peak_rss::peak_rss_mb;
use stats_functions::{bh_adjust, wilcoxon_rank_sum_test};

/// regions that the null pairs are made with
const NULL_REGIONS: usize = 2000;
/// a row with a larger share of missing values among the samples is not tested
const MAX_MISSING: f64 = 0.2;
/// pairs with a one-tailed P under this are kept as candidates, with what a link reports
const CANDIDATE_P: f64 = 1e-3;
/// fewest samples to scan in
const MIN_SAMPLES: usize = 20;
/// rows of the region matrix read at a time
const CHUNK: usize = 4096;
/// group size up to which the rank-sum test is exact, as in DEanalysis.rs
const EXACT_UP_TO: usize = 50;
/// fewest samples in a group that a covariate marks, and outside it, for the group's difference to be given
const MIN_MARKED: usize = 5;

/// Two groups: the q of each link's region, in the links' order, and a feature's (difference, P, q) by its index
type GroupStats = (Vec<f64>, HashMap<usize, (f64, f64, f64)>);

macro_rules! bail { ($($t:tt)*) => { { println!("{}", json!({"error": format!($($t)*)})); return; } } }

fn main() {
    let t0 = Instant::now();
    let mut input = String::new();
    if io::stdin().read_line(&mut input).is_err() {
        bail!("Failed to read stdin");
    }
    let p: Value = match serde_json::from_str(&input) {
        Ok(v) => v,
        Err(e) => bail!("Invalid JSON: {}", e),
    };
    let result = match p["list"].as_str() {
        Some("samples") => list_samples(&p),
        Some(_) => Err("list must be samples".into()),
        None => scan(&p),
    };
    match result {
        Ok(mut out) => {
            out["seconds"] = json!((t0.elapsed().as_secs_f64() * 10.0).round() / 10.0);
            out["peak_memory_mb"] = json!((peak_rss_mb() * 10.0).round() / 10.0);
            println!("{}", out);
        }
        Err(e) => bail!("{}", e),
    }
}

/// a pair kept as a candidate link
struct Candidate {
    region: usize,
    feature: usize,
    distance: i32,
    rho: f64,
    /// index of the gene part of the pair, when the file has one
    part: Option<u8>,
    /// mean methylation in the fifth of the samples with the lowest feature values, minus that in the highest
    delta: f64,
    /// methylation difference between the groups, adjusted, with its P; NaN without groups
    meth_diff: f64,
    meth_p: f64,
}

/// what a chunk of regions gives
#[derive(Default)]
struct ChunkOut {
    tested: usize,
    candidates: Vec<Candidate>,
    /// of the null regions in the chunk: index among the regions, unit residual ranks, correlation with the domain
    null_rows: Vec<(usize, Vec<f64>, f64)>,
}

/// the names of the samples of the scan file, in its order
fn list_samples(p: &Value) -> Result<Value, String> {
    let file = File::open(p["file"].as_str().ok_or("file is required")?).map_err(|e| format!("scan file: {}", e))?;
    Ok(json!({ "samples": strings(&file, "samples")? }))
}

fn scan(p: &Value) -> Result<Value, String> {
    let file = File::open(p["file"].as_str().ok_or("file is required")?).map_err(|e| format!("scan file: {}", e))?;
    let layer = p["layer"].as_str().ok_or("layer is required")?;
    let fdr = p["fdr"].as_f64().unwrap_or(0.05);
    if !(fdr > 0.0 && fdr < 1.0) {
        return Err("fdr must be between 0 and 1".into());
    }
    let (want_negative, want_positive) = match p["direction"].as_str().unwrap_or("negative") {
        "negative" => (true, false),
        "positive" => (false, true),
        "both" => (true, true),
        _ => return Err("direction must be negative, positive or both".into()),
    };

    // ---- the samples: their columns in the file, and the group of each when two groups are given ----
    let names = strings(&file, "samples")?;
    let column: HashMap<&str, usize> = names.iter().enumerate().map(|(i, s)| (s.as_str(), i)).collect();
    let pick = |v: &Value| -> Vec<usize> {
        let mut c: Vec<usize> = v
            .as_array()
            .map(|a| a.iter().filter_map(|s| column.get(s.as_str()?).copied()).collect())
            .unwrap_or_default();
        c.sort_unstable();
        c.dedup();
        c
    };
    // cols: the samples, in the order of the file. group: 0 or 1 per sample, empty without groups
    let (cols, group): (Vec<usize>, Vec<u8>) = if p["groups"].is_array() {
        let (a, b) = (pick(&p["groups"][0]), pick(&p["groups"][1]));
        if a.iter().any(|c| b.contains(c)) {
            return Err("a sample is in both groups".into());
        }
        if a.len() < 3 || b.len() < 3 {
            return Err(format!(
                "the groups have {} and {} of the scan's samples: each needs at least 3",
                a.len(),
                b.len()
            ));
        }
        let mut both: Vec<(usize, u8)> = a.iter().map(|&c| (c, 0)).chain(b.iter().map(|&c| (c, 1))).collect();
        both.sort_unstable();
        both.into_iter().unzip()
    } else if p["samples"].is_array() {
        (pick(&p["samples"]), vec![])
    } else {
        ((0..names.len()).collect(), vec![])
    };
    let n = cols.len();
    if n < MIN_SAMPLES {
        return Err(format!(
            "{} of the scan's {} samples are given: a scan takes at least {}",
            n,
            names.len(),
            MIN_SAMPLES
        ));
    }
    let take = |row: &[f32]| -> Vec<f64> { cols.iter().map(|&c| row[c] as f64).collect() };

    // ---- what a correlation is adjusted for ----
    let cov = file
        .dataset("covariates/values")
        .and_then(|d| d.read_2d::<f64>())
        .map_err(|e| format!("covariates: {}", e))?;
    let cov_rows: Vec<Vec<f64>> = cov.outer_iter().map(|r| cols.iter().map(|&c| r[c]).collect()).collect();
    // a missing covariate would rank as its largest value and make every group difference NaN: the file has them all
    if let Some(i) = missing_covariate(&cov_rows) {
        let names = strings(&file, "covariates/names").unwrap_or_default();
        return Err(format!(
            "covariate {} has no value for some samples; a scan file needs every covariate of every sample",
            names.get(i).cloned().unwrap_or_else(|| i.to_string())
        ));
    }
    let mut columns = vec![vec![1.0; n]];
    columns.extend(cov_rows.iter().map(|c| ranks(c)));
    let basis = orthonormal(&columns);
    // what is left for the correlation beside the covariates and the domain
    let df = n as f64 - basis.len() as f64 - 2.0;
    if df < 2.0 {
        return Err(format!(
            "{} samples are too few beside the {} covariates",
            n,
            basis.len() - 1
        ));
    }
    let residual_ranks = |raw: &[f64]| -> Option<Vec<f64>> {
        let filled = missing_as_median(raw)?;
        unit(residual(ranks(&filled), &basis))
    };

    // ---- the layer's features and the domains: unit residual ranks, None for a row that cannot be tested ----
    let g = format!("layers/{}", layer);
    let values = file
        .dataset(&format!("{}/values", g))
        .and_then(|d| d.read_2d::<f32>())
        .map_err(|e| format!("layer {}: {}", layer, e))?;
    let feature_raw: Vec<Vec<f64>> = values.outer_iter().map(|r| take(r.as_slice().unwrap())).collect();
    let feature_res: Vec<Option<Vec<f64>>> = feature_raw.par_iter().map(|r| residual_ranks(r)).collect();
    let feature_name = strings(&file, &format!("{}/name", g))?;
    let feature_gene = strings(&file, &format!("{}/gene", g))?;
    let feature_chr = strings(&file, &format!("{}/chr", g))?;
    let feature_pos = ints(&file, &format!("{}/pos", g))?;
    // what each feature is, with the column that shows it: only in a file that has them
    let feature_class = strings(&file, &format!("{}/class", g)).ok();
    let class_column = match &feature_class {
        Some(c) => {
            let column = strings(&file, &format!("{}/class_column", g))?;
            if c.len() != feature_name.len() || column.len() != 2 {
                return Err(format!("{}/class does not go with the features and class_column", g));
            }
            Some(column)
        }
        None => None,
    };
    let bins = file
        .dataset("bins/beta")
        .and_then(|d| d.read_2d::<f32>())
        .map_err(|e| format!("bins: {}", e))?;
    let bin_rows: Vec<Vec<f64>> = bins.outer_iter().map(|r| take(r.as_slice().unwrap())).collect();
    let bin_res: Vec<Option<Vec<f64>>> = bin_rows.par_iter().map(|r| residual_ranks(r)).collect();
    drop(bin_rows);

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
    // where the region of a pair lies for the feature's gene: only in a file that has it
    let part_names = strings(&file, &format!("{}/parts", g)).ok();
    let pair_part: Option<Vec<u8>> = match &part_names {
        Some(_) => Some(
            file.dataset(&format!("{}/pair_part", g))
                .and_then(|d| d.read_raw::<u8>())
                .map_err(|e| format!("{}/pair_part: {}", g, e))?,
        ),
        None => None,
    };
    if let (Some(parts), Some(names)) = (&pair_part, &part_names) {
        if parts.len() != pair_region.len() || parts.iter().any(|&i| i as usize >= names.len()) {
            return Err(format!("{}/pair_part does not go with the pairs and the parts", g));
        }
    }
    let n_regions = start.len();
    // first[r]..first[r + 1]: the pairs of region r
    let mut first = vec![0usize; n_regions + 1];
    for &r in &pair_region {
        first[r as usize + 1] += 1;
    }
    for r in 0..n_regions {
        first[r + 1] += first[r];
    }

    // the covariates, as they are, that a methylation difference between the groups is adjusted for
    let design: Option<DMatrix<f64>> = if group.is_empty() {
        None
    } else {
        let flag = file
            .dataset("covariates/group_difference")
            .and_then(|d| d.read_1d::<u8>())
            .map_err(|e| e.to_string())?;
        let adjust: Vec<&Vec<f64>> = cov_rows
            .iter()
            .zip(flag.iter())
            .filter(|(_, f)| **f == 1)
            .map(|(c, _)| c)
            .collect();
        Some(DMatrix::from_fn(n, 2 + adjust.len(), |i, j| match j {
            0 => 1.0,
            1 => group[i] as f64,
            _ => adjust[j - 2][i],
        }))
    };

    // ---- every region against its features ----
    let null_region = sample_indices(n_regions, NULL_REGIONS.min(n_regions));
    let t_dist = StudentsT::new(0.0, 1.0, df).map_err(|e| e.to_string())?;
    let rho_of_p = |p: f64| {
        let t = t_dist.inverse_cdf(p);
        t / (df + t * t).sqrt()
    };
    let candidate_rho = rho_of_p(CANDIDATE_P);
    let fifth = n / 5;
    let beta = file
        .dataset("regions/beta")
        .map_err(|e| format!("regions/beta: {}", e))?;
    // pairs tested of each feature, which weigh its null pairs
    let tested_by_feature: Vec<AtomicU32> = (0..feature_res.len()).map(|_| AtomicU32::new(0)).collect();
    let mut out = ChunkOut::default();
    for a in (0..n_regions).step_by(CHUNK) {
        let b = (a + CHUNK).min(n_regions);
        let rows = beta
            .read_slice_2d::<f32, _>(hdf5::Selection::from((a..b, ..)))
            .map_err(|e| format!("regions/beta: {}", e))?;
        let part = (a..b)
            .into_par_iter()
            .fold(ChunkOut::default, |mut acc, r| {
                let raw = take(rows.row(r - a).as_slice().unwrap());
                let (Some(x), Some(l)) = (residual_ranks(&raw), bin_res[bin[r] as usize].as_ref()) else {
                    return acc;
                };
                let xl = dot(&x, l);
                // the group difference is of the region alone: fitted once, for its first candidate
                let mut meth: Option<(f64, f64)> = None;
                for k in first[r]..first[r + 1] {
                    let f = pair_feature[k] as usize;
                    let Some(y) = feature_res[f].as_ref() else { continue };
                    let yl = dot(y, l);
                    let rho = partial_correlation(dot(&x, y), xl, yl);
                    if !rho.is_finite() {
                        continue;
                    }
                    acc.tested += 1;
                    tested_by_feature[f].fetch_add(1, Ordering::Relaxed);
                    if !((want_negative && rho <= candidate_rho) || (want_positive && rho >= -candidate_rho)) {
                        continue;
                    }
                    let delta = fifths_difference(&raw, &feature_raw[f], fifth);
                    if !delta.is_finite() {
                        continue; // a fifth without one methylation value
                    }
                    let (meth_diff, meth_p) = *meth
                        .get_or_insert_with(|| design.as_ref().map_or((f64::NAN, f64::NAN), |d| group_effect(&raw, d)));
                    acc.candidates.push(Candidate {
                        region: r,
                        feature: f,
                        distance: pair_distance[k],
                        rho,
                        part: pair_part.as_ref().map(|v| v[k]),
                        delta,
                        meth_diff,
                        meth_p,
                    });
                }
                if null_region.binary_search(&r).is_ok() {
                    acc.null_rows.push((r, x, xl));
                }
                acc
            })
            .reduce(ChunkOut::default, |mut u, mut v| {
                u.tested += v.tested;
                u.candidates.append(&mut v.candidates);
                u.null_rows.append(&mut v.null_rows);
                u
            });
        out.tested += part.tested;
        out.candidates.extend(part.candidates);
        out.null_rows.extend(part.null_rows);
    }

    // ---- pairs that cannot be links: every feature against the null regions on other chromosomes ----
    /* of the null pairs: how many, and the correlations that a candidate's would pass, as a strength on each side,
    each with the pairs that it stands for: its feature's tested pairs over its feature's null pairs. A feature tested
    often counts as much in what is expected by chance as in what is tested */
    type Null = Vec<(f64, f64)>;
    let (null_pairs, mut null_negative, mut null_positive): (usize, Null, Null) = feature_res
        .par_iter()
        .enumerate()
        .map(|(f, y)| {
            // a feature without a tested pair has nothing to stand for
            let tested = tested_by_feature[f].load(Ordering::Relaxed);
            let (Some(y), true) = (y, tested > 0) else {
                return (0, vec![], vec![]);
            };
            let (mut count, mut low, mut high): (usize, Vec<f64>, Vec<f64>) = (0, vec![], vec![]);
            for (r, x, xl) in &out.null_rows {
                if region_chr[*r] == feature_chr[f] {
                    continue;
                }
                let l = bin_res[bin[*r] as usize].as_ref().unwrap();
                let yl = dot(y, l);
                let rho = partial_correlation(dot(x, y), *xl, yl);
                if rho.is_finite() {
                    count += 1;
                    if want_negative && rho <= candidate_rho {
                        low.push(-rho);
                    }
                    if want_positive && rho >= -candidate_rho {
                        high.push(rho);
                    }
                }
            }
            let weight = tested as f64 / count.max(1) as f64;
            let weighed = |v: Vec<f64>| -> Null { v.into_iter().map(|s| (s, weight)).collect() };
            (count, weighed(low), weighed(high))
        })
        .reduce(
            || (0, vec![], vec![]),
            |mut u, mut v| {
                u.1.append(&mut v.1);
                u.2.append(&mut v.2);
                (u.0 + v.0, u.1, u.2)
            },
        );
    if null_pairs == 0 {
        return Err("no pair to set the threshold with".into());
    }

    // ---- the threshold of each direction: the weakest candidate at which the pairs expected by chance are at most
    // fdr of those called ----
    let (mut negative, mut positive): (Vec<Candidate>, Vec<Candidate>) =
        out.candidates.into_iter().partition(|c| c.rho < 0.0);
    negative.sort_by(|a, b| a.rho.total_cmp(&b.rho));
    positive.sort_by(|a, b| b.rho.total_cmp(&a.rho));
    null_negative.sort_by(|a, b| b.0.total_cmp(&a.0));
    null_positive.sort_by(|a, b| b.0.total_cmp(&a.0));
    let strengths = |c: &[Candidate]| -> Vec<f64> { c.iter().map(|c| c.rho.abs()).collect() };
    let (called_negative, null_at, fdr_negative) =
        called_at_fdr(&strengths(&negative), &null_negative, out.tested, null_pairs, fdr);
    let (called_positive, null_at_positive, fdr_positive) =
        called_at_fdr(&strengths(&positive), &null_positive, out.tested, null_pairs, fdr);
    /* every candidate of a direction is a link: its threshold stopped at the candidates' P, and weaker pairs might be
    links too. ponytail: the screen keeps memory to the candidates; keep every correlation if this is reached */
    let screen_reached = (called_negative > 0 && called_negative == negative.len())
        || (called_positive > 0 && called_positive == positive.len());
    negative.truncate(called_negative);
    positive.truncate(called_positive);
    let (rho_threshold, rho_threshold_positive) = (negative.last().map(|c| c.rho), positive.last().map(|c| c.rho));
    let fdr_at = fdr_negative.max(fdr_positive);
    let mut cand = negative;
    cand.append(&mut positive);

    // ---- the difference between the groups of each link's region and feature ----
    let group_stats: Option<GroupStats> = if group.is_empty() {
        None
    } else {
        // q of a region over the links' regions; a region in several links has the same P in each
        let mut region_p: Vec<(usize, f64)> = cand.iter().map(|c| (c.region, c.meth_p)).collect();
        region_p.sort_by(|a, b| a.0.cmp(&b.0));
        region_p.dedup_by_key(|x| x.0);
        let q = bh_adjust(&region_p.iter().map(|x| x.1).collect::<Vec<f64>>());
        let region_q: HashMap<usize, f64> = region_p.iter().zip(q).map(|(x, q)| (x.0, q)).collect();
        let mut features: Vec<usize> = cand.iter().map(|c| c.feature).collect();
        features.sort_unstable();
        features.dedup();
        let stats: Vec<(f64, f64)> = features
            .par_iter()
            .map(|&f| group_difference(&feature_raw[f], &group))
            .collect();
        let fq = bh_adjust(&stats.iter().map(|s| s.1).collect::<Vec<f64>>());
        let by_feature = features
            .iter()
            .zip(stats.iter().zip(fq))
            .map(|(f, (s, q))| (*f, (s.0, s.1, q)))
            .collect();
        Some((cand.iter().map(|c| region_q[&c.region]).collect(), by_feature))
    };

    // ---- without two groups: each linked feature in the groups of samples that the covariates mark ----
    let marked: Vec<(usize, Vec<u8>)> = if group.is_empty() {
        cov_rows
            .iter()
            .enumerate()
            .filter(|(_, c)| c.iter().all(|&v| v == 0.0 || v == 1.0))
            .map(|(i, c)| (i, c.iter().map(|&v| v as u8).collect::<Vec<u8>>()))
            .filter(|(_, m)| {
                let inside = m.iter().filter(|&&v| v == 1).count();
                inside >= MIN_MARKED && n - inside >= MIN_MARKED
            })
            .collect()
    } else {
        vec![]
    };
    let marked_diffs: HashMap<usize, Vec<Value>> = if marked.is_empty() {
        HashMap::new()
    } else {
        let cov_names = strings(&file, "covariates/names")?;
        let mut features: Vec<usize> = cand.iter().map(|c| c.feature).collect();
        features.sort_unstable();
        features.dedup();
        let rows: Vec<&[f64]> = features.iter().map(|&f| feature_raw[f].as_slice()).collect();
        let masks: Vec<&[u8]> = marked.iter().map(|(_, m)| m.as_slice()).collect();
        features
            .iter()
            .zip(marked_differences(&rows, &masks))
            .map(|(f, diffs)| {
                let list = diffs
                    .iter()
                    .map(|&(k, diff, q)| json!({"group": cov_names[marked[k].0], "diff": diff, "q": q}))
                    .collect();
                (*f, list)
            })
            .collect()
    };

    let links: Vec<Value> = cand
        .iter()
        .enumerate()
        .map(|(i, c)| {
            let t = c.rho * (df / (1.0 - c.rho * c.rho)).sqrt();
            let mut link = json!({
                "chr": region_chr[c.region], "start": start[c.region], "stop": stop[c.region], "nCpg": n_cpg[c.region],
                "ccre": ccre[c.region] == 1, "feature": feature_name[c.feature], "gene": feature_gene[c.feature],
                // one-tailed, on the side of the link's direction
                "pos": feature_pos[c.feature], "distance": c.distance, "rho": c.rho, "p": t_dist.cdf(-t.abs()),
                "deltaBeta": c.delta, "score": -c.rho * c.delta
            });
            if let (Some(i), Some(names)) = (c.part, &part_names) {
                link["genePart"] = json!(names[i as usize]);
            }
            if let Some(class) = feature_class.as_ref().map(|v| &v[c.feature]).filter(|s| !s.is_empty()) {
                link["featureClass"] = json!(class);
            }
            if let Some(diffs) = marked_diffs.get(&c.feature).filter(|d| !d.is_empty()) {
                link["groupDiffs"] = json!(diffs);
            }
            if let Some((region_q, by_feature)) = &group_stats {
                let (diff, p, q) = by_feature[&c.feature];
                link["methDiff"] = json!(c.meth_diff);
                link["methP"] = json!(c.meth_p);
                link["methQ"] = json!(region_q[i]);
                link["featureDiff"] = json!(diff);
                link["featureP"] = json!(p);
                link["featureQ"] = json!(q);
            }
            link
        })
        .collect();
    let mut result = json!({
        "samples": n, "df": df, "pairs": out.tested, "null_pairs": null_pairs,
        "rho_threshold": rho_threshold, "null_at_threshold": null_at, "fdr": fdr_at, "links": links,
        "screen_reached": screen_reached
    });
    if let Some(column) = class_column {
        result["feature_class_column"] = json!({"label": column[0], "tooltip": column[1]});
    }
    if want_positive {
        result["rho_threshold_positive"] = json!(rho_threshold_positive);
        result["null_at_threshold_positive"] = json!(null_at_positive);
    }
    if !group.is_empty() {
        result["group_sizes"] = json!([
            group.iter().filter(|&&g| g == 0).count(),
            group.iter().filter(|&&g| g == 1).count()
        ]);
    }
    Ok(result)
}

/// How many of the candidates of one direction are links. `strength` are the sizes of the correlations of the
/// candidates, and `null` those of the null pairs that reach the candidates' cutoff, each with the tested pairs that
/// it stands for, strongest first. Returns the count, the null pairs at least as strong as the weakest link, and the
/// share of the links expected by chance.
fn called_at_fdr(
    strength: &[f64],
    null: &[(f64, f64)],
    tested: usize,
    null_pairs: usize,
    fdr: f64,
) -> (usize, usize, f64) {
    let (mut called, mut null_at, mut fdr_at, mut j, mut weight) = (0, 0, 0.0, 0, 0.0);
    for (k, s) in strength.iter().enumerate() {
        while j < null.len() && null[j].0 >= *s {
            weight += null[j].1;
            j += 1;
        }
        // one more null pair than seen, of the mean weight, so that no null pair past the threshold is not taken as
        // no chance at all
        let expected = weight + tested as f64 / null_pairs as f64;
        let rate = expected / (k + 1) as f64;
        if rate <= fdr {
            called = k + 1;
            null_at = j;
            fdr_at = rate;
        }
    }
    (called, null_at, fdr_at)
}

fn strings(file: &File, name: &str) -> Result<Vec<String>, String> {
    let v = file
        .dataset(name)
        .and_then(|d| d.read_1d::<VarLenUnicode>())
        .map_err(|e| format!("{}: {}", name, e))?;
    Ok(v.iter().map(|s| s.to_string()).collect())
}

fn ints(file: &File, name: &str) -> Result<Vec<i32>, String> {
    let v = file
        .dataset(name)
        .and_then(|d| d.read_1d::<i32>())
        .map_err(|e| format!("{}: {}", name, e))?;
    Ok(v.to_vec())
}

/// ranks from 1, the mean rank for equal values
fn ranks(v: &[f64]) -> Vec<f64> {
    let mut order: Vec<usize> = (0..v.len()).collect();
    order.sort_by(|&a, &b| v[a].total_cmp(&v[b]));
    let mut r = vec![0.0; v.len()];
    let mut i = 0;
    while i < order.len() {
        let mut j = i;
        while j + 1 < order.len() && v[order[j + 1]] == v[order[i]] {
            j += 1;
        }
        for t in i..=j {
            r[order[t]] = (i + j) as f64 / 2.0 + 1.0;
        }
        i = j + 1;
    }
    r
}

/// the first covariate without a finite value in every sample
fn missing_covariate(rows: &[Vec<f64>]) -> Option<usize> {
    rows.iter().position(|c| c.iter().any(|x| !x.is_finite()))
}

/// a missing value is given the median of the others, so that it ranks in the middle. None for a row with too many
/// missing values to test
fn missing_as_median(v: &[f64]) -> Option<Vec<f64>> {
    let mut present: Vec<f64> = v.iter().copied().filter(|x| !x.is_nan()).collect();
    if present.is_empty() || (v.len() - present.len()) as f64 > MAX_MISSING * v.len() as f64 {
        return None;
    }
    if present.len() == v.len() {
        return Some(v.to_vec());
    }
    present.sort_by(|a, b| a.total_cmp(b));
    let mid = present.len() / 2;
    let median = if present.len() % 2 == 1 {
        present[mid]
    } else {
        (present[mid - 1] + present[mid]) / 2.0
    };
    Some(v.iter().map(|x| if x.is_nan() { median } else { *x }).collect())
}

/// an orthonormal basis of what the columns span (Gram-Schmidt): a column that the earlier ones give is left out, as
/// a covariate that is the same in every sample
fn orthonormal(columns: &[Vec<f64>]) -> Vec<Vec<f64>> {
    let mut basis: Vec<Vec<f64>> = Vec::new();
    for column in columns {
        let rest = residual(column.clone(), &basis);
        let norm = dot(&rest, &rest).sqrt();
        if norm > 1e-8 * dot(column, column).sqrt() {
            basis.push(rest.iter().map(|x| x / norm).collect());
        }
    }
    basis
}

/// v without its part along each vector of an orthonormal basis
fn residual(mut v: Vec<f64>, basis: &[Vec<f64>]) -> Vec<f64> {
    for q in basis {
        let along = dot(&v, q);
        for (x, qi) in v.iter_mut().zip(q) {
            *x -= along * qi;
        }
    }
    v
}

/// v at length 1. None for values that are all the same, which have no correlation
fn unit(mut v: Vec<f64>) -> Option<Vec<f64>> {
    let norm = dot(&v, &v).sqrt();
    if norm.is_nan() || norm <= 1e-9 {
        return None;
    }
    for x in v.iter_mut() {
        *x /= norm;
    }
    Some(v)
}

/// The correlation of x and y, unit vectors, beside the domain l, from their dot products: NaN when the domain
/// explains either of them whole, where only rounding would be left to correlate
fn partial_correlation(xy: f64, xl: f64, yl: f64) -> f64 {
    let (vx, vy) = (1.0 - xl * xl, 1.0 - yl * yl);
    if !(vx > 1e-9 && vy > 1e-9) {
        return f64::NAN;
    }
    (xy - xl * yl) / (vx * vy).sqrt()
}

/// four sums side by side, which the compiler turns into vector instructions; a single running sum it may not reorder
fn dot(a: &[f64], b: &[f64]) -> f64 {
    let mut s = [0.0f64; 4];
    let (ca, cb) = (a.chunks_exact(4), b.chunks_exact(4));
    let (ra, rb) = (ca.remainder(), cb.remainder());
    for (x, y) in ca.zip(cb) {
        s[0] += x[0] * y[0];
        s[1] += x[1] * y[1];
        s[2] += x[2] * y[2];
        s[3] += x[3] * y[3];
    }
    let mut tail = 0.0;
    for (x, y) in ra.iter().zip(rb) {
        tail += x * y;
    }
    s[0] + s[1] + s[2] + s[3] + tail
}

/// mean methylation of the `fifth` samples with the lowest feature values minus that of the `fifth` with the highest,
/// among the samples that have the feature; samples with equal values stay in the order given
fn fifths_difference(beta: &[f64], feature: &[f64], fifth: usize) -> f64 {
    let mut order: Vec<usize> = (0..feature.len()).filter(|&i| !feature[i].is_nan()).collect();
    order.sort_by(|&a, &b| feature[a].total_cmp(&feature[b]));
    let k = fifth.min(order.len() / 2);
    let mean = |idx: &[usize]| {
        let present: Vec<f64> = idx.iter().map(|&i| beta[i]).filter(|x| !x.is_nan()).collect();
        present.iter().sum::<f64>() / present.len() as f64
    };
    mean(&order[..k]) - mean(&order[order.len() - k..])
}

/// The effect of the group (column 1 of the design) on y by least squares, with its two-sided P; samples without y
/// are left out, and so is a covariate that the others give in the samples left. NaN when it cannot be estimated.
fn group_effect(y: &[f64], design: &DMatrix<f64>) -> (f64, f64) {
    let rows: Vec<usize> = (0..y.len()).filter(|&i| !y[i].is_nan()).collect();
    /* in these samples: a covariate that the intercept and the covariates before it give is left out, as one that is
    the same in all or the complement of another. The group comes last: when the intercept and the covariates give
    it, its effect cannot be told from theirs. It stays column 1 of the fit */
    let mut basis: Vec<Vec<f64>> = Vec::new();
    let mut adds = |j: usize| -> bool {
        let column: Vec<f64> = rows.iter().map(|&r| design[(r, j)]).collect();
        let rest = residual(column.clone(), &basis);
        let norm = dot(&rest, &rest).sqrt();
        let independent = norm > 1e-8 * dot(&column, &column).sqrt();
        if independent {
            basis.push(rest.iter().map(|x| x / norm).collect());
        }
        independent
    };
    adds(0);
    let covariates: Vec<usize> = (2..design.ncols()).filter(|&j| adds(j)).collect();
    if !adds(1) {
        return (f64::NAN, f64::NAN);
    }
    let cols: Vec<usize> = vec![0, 1].into_iter().chain(covariates).collect();
    let k = cols.len();
    if rows.len() <= k + 1 {
        return (f64::NAN, f64::NAN);
    }
    let x = DMatrix::from_fn(rows.len(), k, |i, j| design[(rows[i], cols[j])]);
    let yv = DVector::from_fn(rows.len(), |i, _| y[rows[i]]);
    let Some(inv) = (x.transpose() * &x).try_inverse() else {
        return (f64::NAN, f64::NAN);
    };
    let coef = &inv * x.transpose() * &yv;
    let res = &yv - &x * &coef;
    let df = (rows.len() - k) as f64;
    let se = (res.dot(&res) / df * inv[(1, 1)]).sqrt();
    let p = match StudentsT::new(0.0, 1.0, df) {
        Ok(t) if se > 0.0 => 2.0 * t.cdf(-(coef[1] / se).abs()),
        // the groups are apart with no spread at all: as certain as a difference can be
        _ if se == 0.0 && coef[1] != 0.0 => 0.0,
        _ => f64::NAN,
    };
    (coef[1], p)
}

/// mean of the second group minus that of the first, among the samples that have a value, and the rank-sum P
fn group_difference(v: &[f64], group: &[u8]) -> (f64, f64) {
    let of = |g: u8| -> Vec<f64> {
        v.iter()
            .zip(group)
            .filter(|(x, gi)| **gi == g && !x.is_nan())
            .map(|(x, _)| *x)
            .collect()
    };
    let (a, b) = (of(0), of(1));
    if a.len() < 3 || b.len() < 3 {
        return (f64::NAN, f64::NAN);
    }
    let diff = b.iter().sum::<f64>() / b.len() as f64 - a.iter().sum::<f64>() / a.len() as f64;
    (diff, wilcoxon_rank_sum_test(b, a, EXACT_UP_TO, 't', true))
}

/// Each row of values in each group of samples (1 for a sample in the group): the mean in the group minus the mean
/// of the other samples, with the Benjamini-Hochberg q of its rank-sum P over every row and group. Per row: (index
/// of the group, difference, q), without the groups that have too few values on a side to test.
fn marked_differences(rows: &[&[f64]], groups: &[&[u8]]) -> Vec<Vec<(usize, f64, f64)>> {
    let stats: Vec<(f64, f64)> = rows
        .par_iter()
        .flat_map_iter(|v| groups.iter().map(move |g| group_difference(v, g)))
        .collect();
    let q = bh_adjust(&stats.iter().map(|s| s.1).collect::<Vec<f64>>());
    (0..rows.len())
        .map(|r| {
            (0..groups.len())
                .map(|k| (k, stats[r * groups.len() + k].0, q[r * groups.len() + k]))
                .filter(|x| x.2.is_finite())
                .collect()
        })
        .collect()
}

/// k of 0..n, sorted, the same at every run (a fixed-seed xorshift and a partial shuffle): a scan gives the same
/// links each time it is run on the same samples
fn sample_indices(n: usize, k: usize) -> Vec<usize> {
    let mut state: u64 = 0x9E3779B97F4A7C15;
    let mut next = || {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        state
    };
    let mut all: Vec<usize> = (0..n).collect();
    for i in 0..k {
        let j = i + (next() % (n - i) as u64) as usize;
        all.swap(i, j);
    }
    all.truncate(k);
    all.sort_unstable();
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_covariate_is_found() {
        assert_eq!(missing_covariate(&[vec![1.0, 2.0], vec![3.0, f64::NAN]]), Some(1));
        assert_eq!(missing_covariate(&[vec![1.0, 2.0], vec![3.0, 4.0]]), None);
    }

    #[test]
    fn ranks_average_ties() {
        assert_eq!(ranks(&[3.0, 1.0, 3.0, 2.0]), vec![3.5, 1.0, 3.5, 2.0]);
    }

    #[test]
    fn missing_values_rank_in_the_middle() {
        assert_eq!(missing_as_median(&[1.0, f64::NAN, 3.0, 5.0, 7.0, 9.0]).unwrap()[1], 5.0);
        // 2 of 4 missing is over the limit
        assert!(missing_as_median(&[1.0, f64::NAN, f64::NAN, 2.0]).is_none());
    }

    #[test]
    fn a_constant_covariate_adds_no_column() {
        let basis = orthonormal(&[vec![1.0; 4], vec![2.0; 4], vec![1.0, 2.0, 3.0, 4.0]]);
        assert_eq!(basis.len(), 2);
        let r = residual(vec![1.0, 2.0, 3.0, 4.0], &basis);
        assert!(r.iter().all(|x| x.abs() < 1e-12));
    }

    #[test]
    fn fifths_skip_missing_methylation() {
        // feature rises with the sample; lowest fifth = samples 0, 1; highest = 8, 9
        let feature: Vec<f64> = (0..10).map(|i| i as f64).collect();
        let beta = [0.9, f64::NAN, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.2, 0.4];
        assert!((fifths_difference(&beta, &feature, 2) - (0.9 - 0.3)).abs() < 1e-12);
    }

    #[test]
    fn group_effect_is_the_adjusted_difference() {
        // y = 1 + 2 * group + 3 * covariate, exactly
        let (group, cov) = ([0.0, 0.0, 0.0, 1.0, 1.0, 1.0], [0.1, 0.5, 0.3, 0.2, 0.9, 0.4]);
        let design = DMatrix::from_fn(6, 3, |i, j| [1.0, group[i], cov[i]][j]);
        let y: Vec<f64> = (0..6).map(|i| 1.0 + 2.0 * group[i] + 3.0 * cov[i]).collect();
        assert!((group_effect(&y, &design).0 - 2.0).abs() < 1e-9);
    }

    #[test]
    fn no_correlation_beside_a_domain_that_explains_a_value_whole() {
        assert!(partial_correlation(0.3, 1.0 - 1e-15, 0.2).is_nan());
        assert!(partial_correlation(0.3, 0.2, -1.0).is_nan());
        assert!((partial_correlation(0.5, 0.0, 0.0) - 0.5).abs() < 1e-12);
    }

    #[test]
    fn groups_apart_without_spread_differ_with_p_0() {
        let group: Vec<f64> = (0..32).map(|i| (i >= 16) as u8 as f64).collect();
        let design = DMatrix::from_fn(32, 2, |i, j| [1.0, group[i]][j]);
        assert_eq!(group_effect(&group, &design), (1.0, 0.0));
    }

    #[test]
    fn a_covariate_that_another_gives_is_left_out() {
        // the second covariate is 1 minus the first: with the intercept, the two are one
        let group = [0.0, 0.0, 0.0, 1.0, 1.0, 1.0];
        let cov = [0.1, 0.5, 0.3, 0.2, 0.9, 0.4];
        let design = DMatrix::from_fn(6, 4, |i, j| [1.0, group[i], cov[i], 1.0 - cov[i]][j]);
        let y: Vec<f64> = (0..6).map(|i| 1.0 + 2.0 * group[i] + 3.0 * cov[i]).collect();
        assert!((group_effect(&y, &design).0 - 2.0).abs() < 1e-9);
        // a group that is the same in every sample has no effect to estimate
        let one_group = DMatrix::from_fn(6, 2, |_, j| [1.0, 1.0][j]);
        assert!(group_effect(&y, &one_group).0.is_nan());
        // nor one that a covariate gives: its effect cannot be told from the covariate's
        let confounded = DMatrix::from_fn(6, 4, |i, j| [1.0, group[i], cov[i], group[i]][j]);
        assert!(group_effect(&y, &confounded).0.is_nan());
    }

    #[test]
    fn a_covariate_the_same_in_all_samples_is_left_out() {
        // the covariate is 1 in every sample with a value: the group effect is still estimated
        let group = [0.0, 0.0, 0.0, 1.0, 1.0, 1.0];
        let design = DMatrix::from_fn(6, 3, |i, j| [1.0, group[i], 1.0][j]);
        let y: Vec<f64> = (0..6).map(|i| 1.0 + 2.0 * group[i] + 0.1 * (i % 3) as f64).collect();
        assert!((group_effect(&y, &design).0 - 2.0).abs() < 1e-9);
    }

    #[test]
    fn a_row_differs_in_the_group_that_holds_its_high_values() {
        let high_in_first: Vec<f64> = (0..12)
            .map(|i| if i < 6 { 10.0 + i as f64 } else { (i - 6) as f64 })
            .collect();
        let flat: Vec<f64> = (0..12).map(|i| (i % 2) as f64).collect();
        let first: Vec<u8> = (0..12).map(|i| (i < 6) as u8).collect();
        let lone: Vec<u8> = (0..12).map(|i| (i == 0) as u8).collect();
        let out = marked_differences(&[&high_in_first, &flat], &[&first, &lone]);
        // the group of one sample cannot be tested: only the first group is given
        assert_eq!(out[0].len(), 1);
        let (k, diff, q) = out[0][0];
        assert_eq!(k, 0);
        assert!((diff - 10.0).abs() < 1e-9 && q < 0.05, "diff {} q {}", diff, q);
        assert!(out[1][0].1.abs() < 1e-9 && out[1][0].2 > 0.5);
    }

    #[test]
    fn links_are_called_down_to_the_fdr() {
        // 1,000 pairs tested, 100 null pairs: a null pair stands for 10 pairs expected by chance
        let strength = [0.9, 0.8, 0.7, 0.6];
        // no null pair as strong: 10 expected (the one more than seen), which is too many for any count here
        assert_eq!(called_at_fdr(&strength, &[], 1000, 100, 0.05), (0, 0, 0.0));
        // with 100,000 null pairs, 0.01 expected each: all four at 0.01 / 4 without a null pair as strong
        let (called, null_at, rate) = called_at_fdr(&strength, &[], 1000, 100_000, 0.05);
        assert_eq!((called, null_at), (4, 0));
        assert!((rate - 0.0025).abs() < 1e-12);
        // five null pairs between the second and the third: 0.06 expected is 0.02 of three and 0.015 of four
        let null = [(0.75, 0.01); 5];
        let (called, null_at, rate) = called_at_fdr(&strength, &null, 1000, 100_000, 0.012);
        assert_eq!((called, null_at), (2, 0));
        assert!((rate - 0.005).abs() < 1e-12);
        // a looser rate takes the weaker ones with the null pairs
        assert_eq!(called_at_fdr(&strength, &null, 1000, 100_000, 0.05).0, 4);
    }

    #[test]
    fn a_null_pair_of_a_feature_tested_often_counts_for_more() {
        // the same five null pairs, of a feature with ten times the tested pairs of the mean: 0.51 expected at the
        // fourth is 0.17 of three and 0.1275 of four, too many at 0.05, where equal weights called all four
        let strength = [0.9, 0.8, 0.7, 0.6];
        let null = [(0.75, 0.1); 5];
        assert_eq!(called_at_fdr(&strength, &null, 1000, 100_000, 0.05).0, 2);
    }

    #[test]
    fn null_regions_are_the_same_each_run() {
        let a = sample_indices(1000, 50);
        assert_eq!(a, sample_indices(1000, 50));
        assert_eq!(a.len(), 50);
        assert!(a.windows(2).all(|w| w[0] < w[1]));
    }
}
