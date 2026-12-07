// Two-group test of the rows of an HDF5 matrix of ligand-receptor (cell-cell communication) values (rows: features
// named source|target|feature, columns: samples; datasets 'matrix', 'item' and 'samples'). A value is a number, 0
// when the feature is not significant in the sample, or missing (NaN) when either cell group was not analysed in
// the sample.
//
// Each row is tested with the Wilcoxon rank-sum test on the values of the two groups, without the missing values,
// as wilcox.test() of R does with its default options: two-sided, the exact p-value when both groups have fewer
// than 50 values and no value is tied, or else the normal approximation with tie and continuity correction. A row
// is tested when:
// - each group has at least min_group_values values
// - the value is above 0 in at least min_detected samples of the two groups together
// - the values are not all equal
// The p-values of the tested rows are adjusted by Benjamini-Hochberg, as p.adjust(method = "BH") of R.
//
// The matrix is read a block of rows at a time, so that the memory used does not grow with the number of rows.
//
// Usage: echo <in_json> | target/release/diffLR > <out_json>
//
// Input JSON, read from stdin:
// {
//   hdf5_file: path
//   group1: [sample names of the reference group]
//   group2: [sample names of the group compared to it]
//   items?: [row names to test]; all rows when absent
//   min_detected: see above
//   min_group_values: see above
// }
//
// Output JSON, written to stdout. The arrays have one value per tested row, in the order of the rows in the file:
// {
//   items: names of the tested rows
//   n1, n2: number of values of each group
//   mean1, mean2: mean value of each group
//   detected1, detected2: fraction of the values of each group above 0
//   delta_mean: mean2 - mean1
//   fold_change: log2((mean2 + pseudocount) / (mean1 + pseudocount))
//   original_p_value, adjusted_p_value
//   pseudocount: the smallest value above 0 of the matrix, so that a row with a mean of 0 in one group has a fold
//     change
//   skipped: {reason: number of rows not tested}
// }
// An input that cannot be run, such as a sample that is not in the file, is reported on stderr with exit status 1.
//
// Example:
// cd ~/proteinpaint/rust && cargo build --release && echo '{"hdf5_file":"pathway.h5","group1":["s1","s2","s3"],"group2":["s4","s5","s6"],"min_detected":2,"min_group_values":3}' | target/release/diffLR

use hdf5::File;
use hdf5::types::VarLenUnicode;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::{self, Read};

mod stats_functions;

/// As wilcox.test() of R: the exact p-value when both groups have fewer values than this and no value is tied
const EXACT_THRESHOLD: usize = 50;
/// The most values of the matrix that are read at a time: 16 MB as f32
const BLOCK_CELLS: usize = 4_000_000;

#[derive(Deserialize)]
struct Input {
    hdf5_file: String,
    group1: Vec<String>,
    group2: Vec<String>,
    items: Option<Vec<String>>,
    min_detected: usize,
    min_group_values: usize,
}

#[derive(Serialize, Default, Debug)]
struct Output {
    items: Vec<String>,
    n1: Vec<usize>,
    n2: Vec<usize>,
    mean1: Vec<f64>,
    mean2: Vec<f64>,
    detected1: Vec<f64>,
    detected2: Vec<f64>,
    delta_mean: Vec<f64>,
    fold_change: Vec<f64>,
    original_p_value: Vec<f64>,
    adjusted_p_value: Vec<f64>,
    pseudocount: f64,
    skipped: Skipped,
}

/// The rows that are not tested, by reason, in the order the reasons are checked. A reason without a row is left out
#[derive(Serialize, Default, Debug, PartialEq)]
struct Skipped {
    #[serde(rename = "too few samples with both cell groups", skip_serializing_if = "is_zero")]
    few_values: usize,
    #[serde(rename = "detected in too few samples", skip_serializing_if = "is_zero")]
    few_detected: usize,
    #[serde(rename = "same value in all samples", skip_serializing_if = "is_zero")]
    no_variation: usize,
}

fn is_zero(n: &usize) -> bool {
    *n == 0
}

/// What is known of a row after its values are read
enum Row {
    FewValues,
    FewDetected,
    NoVariation,
    Tested(Tested),
}

struct Tested {
    n1: usize,
    n2: usize,
    mean1: f64,
    mean2: f64,
    detected1: f64,
    detected2: f64,
    p_value: f64,
}

fn main() {
    let mut input = String::new();
    if let Err(e) = io::stdin().read_to_string(&mut input) {
        eprintln!("cannot read input: {}", e);
        std::process::exit(1);
    }
    match run(&input) {
        Ok(output) => println!("{}", output),
        Err(e) => {
            eprintln!("{}", e);
            std::process::exit(1);
        }
    }
}

fn run(input: &str) -> Result<String, String> {
    let input: Input = serde_json::from_str(input).map_err(|e| format!("invalid input json: {}", e))?;
    let output = diff_lr(&input, BLOCK_CELLS)?;
    serde_json::to_string(&output).map_err(|e| format!("cannot write output json: {}", e))
}

/// block_cells: the most values of the matrix to read at a time
fn diff_lr(q: &Input, block_cells: usize) -> Result<Output, String> {
    let file = File::open(&q.hdf5_file).map_err(|e| format!("cannot open {}: {}", q.hdf5_file, e))?;
    let samples = read_names(&file, "samples")?;
    let names = read_names(&file, "item")?;
    let matrix = file.dataset("matrix").map_err(|e| format!("matrix: {}", e))?;
    let shape = matrix.shape();
    if shape.len() != 2 || shape[0] != names.len() || shape[1] != samples.len() {
        return Err(format!(
            "the matrix is {:?}, not {} items by {} samples",
            shape,
            names.len(),
            samples.len()
        ));
    }

    let column_of: HashMap<&str, usize> = samples.iter().enumerate().map(|(i, s)| (s.as_str(), i)).collect();
    let cols1 = columns(&q.group1, &column_of, "group1")?;
    let cols2 = columns(&q.group2, &column_of, "group2")?;
    let in_group1: HashSet<usize> = cols1.iter().copied().collect();
    if cols2.iter().any(|c| in_group1.contains(c)) {
        return Err("a sample is in both groups".to_string());
    }
    let selected = selected_rows(q.items.as_deref(), &names)?;

    let mut output = Output::default();
    let mut tested: Vec<Tested> = Vec::new();
    // the smallest value above 0 of the whole matrix, also of the rows and samples that are not tested
    let mut smallest = f32::INFINITY;
    let block_rows = (block_cells / shape[1].max(1)).max(1);
    let mut start = 0;
    while start < shape[0] {
        let end = (start + block_rows).min(shape[0]);
        let block = matrix
            .read_slice_2d::<f32, _>(hdf5::Selection::from((start..end, ..)))
            .map_err(|e| format!("matrix rows {}..{}: {}", start, end, e))?;
        for (i, values) in block.outer_iter().enumerate() {
            for &v in values.iter() {
                if v > 0.0 && v < smallest {
                    smallest = v;
                }
            }
            let row = start + i;
            if !selected[row] {
                continue;
            }
            // a row of a block that was read whole is contiguous
            let values = values.as_slice().ok_or("a matrix row is not contiguous")?;
            match test_row(values, &cols1, &cols2, q.min_detected, q.min_group_values) {
                Row::FewValues => output.skipped.few_values += 1,
                Row::FewDetected => output.skipped.few_detected += 1,
                Row::NoVariation => output.skipped.no_variation += 1,
                Row::Tested(t) => {
                    output.items.push(names[row].clone());
                    tested.push(t);
                }
            }
        }
        start = end;
    }
    if !smallest.is_finite() {
        return Err("the matrix has no value above 0".to_string());
    }
    let pseudocount = smallest as f64;
    output.pseudocount = pseudocount;

    let p_values: Vec<f64> = tested.iter().map(|t| t.p_value).collect();
    output.adjusted_p_value = stats_functions::bh_adjust(&p_values);
    output.original_p_value = p_values;
    for t in tested {
        output.n1.push(t.n1);
        output.n2.push(t.n2);
        output.mean1.push(t.mean1);
        output.mean2.push(t.mean2);
        output.detected1.push(t.detected1);
        output.detected2.push(t.detected2);
        output.delta_mean.push(t.mean2 - t.mean1);
        output
            .fold_change
            .push(((t.mean2 + pseudocount) / (t.mean1 + pseudocount)).log2());
    }
    Ok(output)
}

/// The names of a dataset of strings
fn read_names(file: &File, dataset: &str) -> Result<Vec<String>, String> {
    let names = file
        .dataset(dataset)
        .map_err(|e| format!("{}: {}", dataset, e))?
        .read_1d::<VarLenUnicode>()
        .map_err(|e| format!("{}: {}", dataset, e))?;
    Ok(names.iter().map(|n| n.to_string()).collect())
}

/// The matrix columns of the samples of a group
fn columns(names: &[String], column_of: &HashMap<&str, usize>, group: &str) -> Result<Vec<usize>, String> {
    let mut cols = Vec::with_capacity(names.len());
    let mut seen = HashSet::with_capacity(names.len());
    let mut missing: Vec<&str> = Vec::new();
    for name in names {
        match column_of.get(name.as_str()) {
            Some(&col) => {
                if !seen.insert(col) {
                    return Err(format!("{} lists a sample more than once", group));
                }
                cols.push(col);
            }
            None => missing.push(name),
        }
    }
    if let Some(first) = missing.first() {
        return Err(format!(
            "{} samples of {} are not in the file, e.g. {}",
            missing.len(),
            group,
            first
        ));
    }
    Ok(cols)
}

/// Whether each row of the matrix is one to test: every row without items
fn selected_rows(items: Option<&[String]>, names: &[String]) -> Result<Vec<bool>, String> {
    let Some(items) = items else {
        return Ok(vec![true; names.len()]);
    };
    let row_of: HashMap<&str, usize> = names.iter().enumerate().map(|(i, n)| (n.as_str(), i)).collect();
    let mut selected = vec![false; names.len()];
    let mut unknown: Vec<&str> = Vec::new();
    for item in items {
        match row_of.get(item.as_str()) {
            Some(&row) => selected[row] = true,
            None => unknown.push(item),
        }
    }
    if let Some(first) = unknown.first() {
        return Err(format!("{} items are not in the file, e.g. {}", unknown.len(), first));
    }
    Ok(selected)
}

/// The values of a row in the columns of a group, without the missing ones
fn group_values(values: &[f32], cols: &[usize]) -> Vec<f64> {
    cols.iter()
        .map(|&c| values[c])
        .filter(|v| v.is_finite())
        .map(f64::from)
        .collect()
}

/// Tests a row of the matrix between the columns of the two groups, or tells why it is not tested
fn test_row(values: &[f32], cols1: &[usize], cols2: &[usize], min_detected: usize, min_group_values: usize) -> Row {
    let x1 = group_values(values, cols1);
    let x2 = group_values(values, cols2);
    if x1.len() < min_group_values || x2.len() < min_group_values {
        return Row::FewValues;
    }
    let detected1 = x1.iter().filter(|&&v| v > 0.0).count();
    let detected2 = x2.iter().filter(|&&v| v > 0.0).count();
    if detected1 + detected2 < min_detected {
        return Row::FewDetected;
    }
    let both = || x1.iter().chain(x2.iter()).copied();
    if both().fold(f64::NEG_INFINITY, f64::max) <= both().fold(f64::INFINITY, f64::min) {
        return Row::NoVariation;
    }
    let (n1, n2) = (x1.len(), x2.len());
    let mean1 = x1.iter().sum::<f64>() / n1 as f64;
    let mean2 = x2.iter().sum::<f64>() / n2 as f64;
    // two-sided, with the continuity correction of the normal approximation
    let p_value = stats_functions::wilcoxon_rank_sum_test(x1, x2, EXACT_THRESHOLD, 't', true);
    Row::Tested(Tested {
        n1,
        n2,
        mean1,
        mean2,
        detected1: detected1 as f64 / n1 as f64,
        detected2: detected2 as f64 / n2 as f64,
        p_value,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const NAN: f32 = f32::NAN;

    /// 6 rows and 10 samples, s1 to s10: the first 5 are group 1 and the last 5 group 2
    const ROWS: [(&str, [f32; 10]); 6] = [
        // separated groups, absent from group 1
        ("A|B|up", [0.0, 0.0, 0.0, 0.0, 0.0, 2.0, 3.0, 4.0, 5.0, 6.0]),
        // missing in 2 samples of group 1 and 1 of group 2
        ("A|C|missing", [NAN, 1.0, 2.0, 3.0, NAN, 4.0, 5.0, NAN, 0.25, 7.0]),
        ("B|A|same", [1.0, 2.0, 3.0, 4.0, 5.0, 1.0, 2.0, 3.0, 4.0, 5.0]),
        ("B|C|fewValues", [NAN, NAN, NAN, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0]),
        ("C|A|fewDetected", [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 9.0]),
        ("C|B|constant", [0.5; 10]),
    ];

    /// wilcox.test(x1, x2) of R for the three rows that are tested:
    /// - A|B|up has ties, so the normal approximation with correction: wilcox.test(rep(0, 5), 2:6)
    /// - A|C|missing has no tie, so the exact p-value: wilcox.test(1:3, c(4, 5, 0.25, 7))
    /// - B|A|same: wilcox.test(1:5, 1:5)
    const EXPECTED_P: [f64; 3] = [0.007_494_957_516_935_249, 0.4, 1.0];

    fn sample_names() -> Vec<String> {
        (1..=10).map(|i| format!("s{}", i)).collect()
    }

    /// the matrix file of ROWS
    fn matrix_file(tag: &str) -> String {
        let path = std::env::temp_dir().join(format!("diffLR-{}-{}.h5", tag, std::process::id()));
        let file = File::create(&path).unwrap();
        let strings = |names: Vec<String>| -> ndarray::Array1<VarLenUnicode> {
            names.iter().map(|s| s.parse().unwrap()).collect()
        };
        file.new_dataset_builder()
            .with_data(&strings(ROWS.iter().map(|r| r.0.to_string()).collect()))
            .create("item")
            .unwrap();
        file.new_dataset_builder()
            .with_data(&strings(sample_names()))
            .create("samples")
            .unwrap();
        let values: Vec<f32> = ROWS.iter().flat_map(|r| r.1).collect();
        file.new_dataset_builder()
            .with_data(&ndarray::Array2::from_shape_vec((ROWS.len(), 10), values).unwrap())
            .create("matrix")
            .unwrap();
        path.to_string_lossy().into_owned()
    }

    fn input(file: &str) -> Input {
        let samples = sample_names();
        Input {
            hdf5_file: file.to_string(),
            group1: samples[..5].to_vec(),
            group2: samples[5..].to_vec(),
            items: None,
            min_detected: 2,
            min_group_values: 3,
        }
    }

    fn assert_close(actual: &[f64], expected: &[f64], what: &str) {
        assert_eq!(actual.len(), expected.len(), "{}: {:?}", what, actual);
        for (a, e) in actual.iter().zip(expected) {
            assert!((a - e).abs() < 1e-9, "{}: {:?}, expected {:?}", what, actual, expected);
        }
    }

    #[test]
    fn tests_the_rows_with_enough_values_that_vary() {
        let path = matrix_file("rows");
        let out = diff_lr(&input(&path), BLOCK_CELLS).unwrap();
        // 2 rows of 10 samples at a time, and a block smaller than a row, which is read a row at a time
        let in_blocks = diff_lr(&input(&path), 20).unwrap();
        let by_row = diff_lr(&input(&path), 1).unwrap();
        std::fs::remove_file(&path).unwrap();

        let json = |o: &Output| serde_json::to_string(o).unwrap();
        assert_eq!(json(&in_blocks), json(&out), "read in blocks");
        assert_eq!(json(&by_row), json(&out), "read a row at a time");
        assert_eq!(out.items, ["A|B|up", "A|C|missing", "B|A|same"]);
        assert_eq!(
            out.skipped,
            Skipped {
                few_values: 1,
                few_detected: 1,
                no_variation: 1
            }
        );
        assert_eq!(out.pseudocount, 0.25);
        assert_eq!(out.n1, [5, 3, 5]);
        assert_eq!(out.n2, [5, 4, 5]);
        assert_close(&out.mean1, &[0.0, 2.0, 3.0], "mean1");
        assert_close(&out.mean2, &[4.0, 4.0625, 3.0], "mean2");
        assert_close(&out.detected1, &[0.0, 1.0, 1.0], "detected1");
        assert_close(&out.detected2, &[1.0, 1.0, 1.0], "detected2");
        assert_close(&out.delta_mean, &[4.0, 2.0625, 0.0], "delta_mean");
        // log2((mean2 + 0.25) / (mean1 + 0.25))
        let fold_change = [(4.25f64 / 0.25).log2(), (4.3125f64 / 2.25).log2(), 0.0];
        assert_close(&out.fold_change, &fold_change, "fold_change");
        assert_close(&out.original_p_value, &EXPECTED_P, "original_p_value");
        // Benjamini-Hochberg of 3 sorted p-values: p * 3 / rank, not above the next one
        let adjusted = [EXPECTED_P[0] * 3.0, EXPECTED_P[1] * 1.5, 1.0];
        assert_close(&out.adjusted_p_value, &adjusted, "adjusted_p_value");
    }

    #[test]
    fn tests_the_chosen_rows_whatever_the_order_of_the_samples() {
        let path = matrix_file("chosen");
        let mut q = input(&path);
        q.group1.reverse();
        q.group2.reverse();
        q.items = Some(vec!["B|A|same".to_string(), "A|B|up".to_string()]);
        let out = diff_lr(&q, 20).unwrap();
        std::fs::remove_file(&path).unwrap();

        // in the order of the rows in the file
        assert_eq!(out.items, ["A|B|up", "B|A|same"]);
        assert_eq!(out.skipped, Skipped::default());
        // of the whole matrix, also when its row is not tested
        assert_eq!(out.pseudocount, 0.25);
        assert_close(&out.mean2, &[4.0, 3.0], "mean2");
        assert_close(&out.original_p_value, &[EXPECTED_P[0], 1.0], "original_p_value");
        // of 2 tested rows
        assert_close(&out.adjusted_p_value, &[EXPECTED_P[0] * 2.0, 1.0], "adjusted_p_value");
    }

    #[test]
    fn rejects_an_input_that_cannot_be_run() {
        let path = matrix_file("errors");
        let samples = sample_names();
        let error = |change: &dyn Fn(&mut Input)| {
            let mut q = input(&path);
            change(&mut q);
            diff_lr(&q, BLOCK_CELLS).unwrap_err()
        };
        let unknown_sample = error(&|q| q.group1 = vec!["s1".to_string(), "s2".to_string(), "x".to_string()]);
        let repeated = error(&|q| q.group1 = vec!["s1".to_string(), "s1".to_string(), "s2".to_string()]);
        let both = error(&|q| q.group2 = samples[4..].to_vec());
        let unknown_item = error(&|q| q.items = Some(vec!["A|B|nope".to_string()]));
        let no_file = error(&|q| q.hdf5_file = format!("{}.missing", path));
        std::fs::remove_file(&path).unwrap();

        assert_eq!(unknown_sample, "1 samples of group1 are not in the file, e.g. x");
        assert_eq!(repeated, "group1 lists a sample more than once");
        assert_eq!(both, "a sample is in both groups");
        assert_eq!(unknown_item, "1 items are not in the file, e.g. A|B|nope");
        assert!(no_file.starts_with("cannot open "), "{}", no_file);
    }

    #[test]
    fn leaves_out_of_the_output_a_reason_without_a_row() {
        let skipped = Skipped {
            few_values: 0,
            few_detected: 2,
            no_variation: 0,
        };
        assert_eq!(
            serde_json::to_string(&skipped).unwrap(),
            r#"{"detected in too few samples":2}"#
        );
    }
}
