// cd .. && cargo build --release && json='{"min_count":10,"min_total_count":15,"case":"SJMB030827,SJMB030838,SJMB032893,SJMB031131,SJMB031227","control":"SJMB030488,SJMB030825,SJMB031110","data_type":"do_DE","input_file":"/Users/rpaul1/pp_data/files/hg38/ALL-pharmacotyping/rnaseq/counts.h5"}' && time echo $json | target/release/DEanalysis
// cd .. && cargo build --release && json='{"data_type":"get_samples","input_file":"/Users/rpaul1/pp_data/files/hg38/ALL-pharmacotyping/rnaseq/counts.h5"}' && time echo $json | target/release/DEanalysis
// cd .. && cargo build --release && time cat ~/sjpp/test.txt | target/release/DEanalysis
#![allow(non_snake_case)]
use hdf5::File as HDF5File;
use hdf5::types::VarLenAscii;
use hdf5::types::VarLenUnicode;
use json;
use ndarray::Array2;
use ndarray::Dim;
use ndarray::s;
use serde::{Deserialize, Serialize};
use serde_json;
use statrs::statistics::Data;
use statrs::statistics::Distribution;
use statrs::statistics::Median;
use std::cmp::Ordering;
use std::ops::Range;
use std::thread;
//use std::time::Instant;
//use std::cmp::Ordering;
//use std::env;
use std::io;
mod stats_functions; // Importing Wilcoxon function from stats_functions.rs
const PAR_CUTOFF: usize = 100000; // Cutoff for triggering multithreading processing of data
const READ_BLOCK_BYTES: usize = 32 * 1024 * 1024; // Most bytes of the counts file to hold at once, unless one row of its chunks is larger
const COLUMN_BLOCK: usize = 8; // Columns that a thread copies out of the row-major matrix at a time, for fewer cache misses

//const PAR_CUTOFF: usize = 1000000000000000;
#[allow(non_upper_case_globals)]
const max_threads: usize = 6; // Max number of threads in case the parallel processing of reads is invoked
const TOL: f64 = 1e-14; // Value of constant from the R implementation of filterByExpr

/// The counts of the selected samples, one row per gene, with the cases in the first columns and the controls after them.
/// This is the only copy of the counts: f32, as in the file, and every later step works on it in place or on a few rows or
/// columns at a time, so that the peak memory of a run is about 4 bytes per gene and sample. DE_MEMORY of
/// server/src/routes/termdb.DE.ts has the measured cost.
struct Counts {
    values: Vec<f32>, // row-major
    gene_names: Vec<String>,
    num_cases: usize,
    num_controls: usize,
}

impl Counts {
    fn num_samples(&self) -> usize {
        self.num_cases + self.num_controls
    }

    fn num_genes(&self) -> usize {
        self.gene_names.len()
    }

    fn row(&self, gene: usize) -> &[f32] {
        &self.values[gene * self.num_samples()..(gene + 1) * self.num_samples()]
    }

    /// The columns of the range as f64
    fn columns(&self, range: Range<usize>) -> Vec<Vec<f64>> {
        let mut columns: Vec<Vec<f64>> = range.clone().map(|_| Vec::with_capacity(self.num_genes())).collect();
        for gene in 0..self.num_genes() {
            for (column, &value) in columns.iter_mut().zip(&self.row(gene)[range.clone()]) {
                column.push(value as f64);
            }
        }
        columns
    }

    /// The sum of each column
    fn lib_sizes(&self) -> Vec<f64> {
        let mut sums = vec![0.0; self.num_samples()];
        for gene in 0..self.num_genes() {
            add_to_sums(&mut sums, self.row(gene));
        }
        sums
    }

    /// Drops the genes for which `keep` is false, in place
    fn retain_genes(&mut self, keep: impl Fn(&[f32]) -> bool) {
        let num_samples = self.num_samples();
        let mut num_kept = 0;
        for gene in 0..self.num_genes() {
            if !keep(self.row(gene)) {
                continue;
            }
            let start = gene * num_samples;
            self.values
                .copy_within(start..start + num_samples, num_kept * num_samples);
            self.gene_names.swap(num_kept, gene);
            num_kept += 1;
        }
        self.values.truncate(num_kept * num_samples);
        self.gene_names.truncate(num_kept);
    }
}

fn add_to_sums(sums: &mut [f64], row: &[f32]) {
    for (sum, &value) in sums.iter_mut().zip(row) {
        *sum += value as f64;
    }
}

/// Reads the counts of the genes whose total over the selected samples is at least min_total_count, and the library size
/// of each sample, which is of all genes
fn read_counts(
    hdf5_filename: &String,
    case_list: &Vec<&str>,
    control_list: &Vec<&str>,
    min_total_count: f64,
) -> (Counts, Vec<f64>) {
    let file = HDF5File::open(&hdf5_filename).unwrap(); // open for reading
    let item = file.dataset("item").unwrap().read_1d::<VarLenUnicode>().unwrap();
    let samples = file.dataset("samples").unwrap().read_1d::<VarLenUnicode>().unwrap();
    let ds_matrix = file.dataset("matrix").unwrap();
    let num_genes = ds_matrix.shape()[0];

    let column_of: std::collections::HashMap<String, usize> = samples
        .iter()
        .enumerate()
        .map(|(index, name)| (name.to_string(), index))
        .collect();
    // a sample that is not in the file is skipped
    let columns_of =
        |names: &Vec<&str>| -> Vec<usize> { names.iter().filter_map(|name| column_of.get(*name).copied()).collect() };
    let mut selected_columns = columns_of(case_list);
    let num_cases = selected_columns.len();
    selected_columns.extend(columns_of(control_list));
    let num_selected = selected_columns.len();
    let num_controls = num_selected - num_cases;
    if num_cases == 0 || num_controls == 0 {
        panic!("Only one condition present in groups");
    }

    let mut lib_sizes = vec![0.0; num_selected];
    let mut counts = Counts {
        // memory is only used for the rows that are added
        values: Vec::with_capacity(num_genes * num_selected),
        gene_names: Vec::with_capacity(num_genes),
        num_cases,
        num_controls,
    };
    let mut row: Vec<f32> = Vec::with_capacity(num_selected);
    /* The matrix is stored (genes x samples), so it is read in blocks of rows, each of the columns from the first
    selected to the last. One read per sample would instead stride across the whole file: 28.8s for a 1370-sample
    cohort, against 0.03s for the whole matrix.
    Read as f32 to match the on-disk type -- an f64-stored counts file is silently narrowed by HDF5's soft conversion,
    which is exact for counts below 2^24 and is what the writer emits anyway. */
    let first_column = *selected_columns.iter().min().unwrap();
    let last_column = *selected_columns.iter().max().unwrap();
    let block_rows = rows_per_read(last_column + 1 - first_column, ds_matrix.chunk());
    for first_row in (0..num_genes).step_by(block_rows) {
        let last_row = (first_row + block_rows).min(num_genes);
        let block: Array2<f32> = ds_matrix
            .read_slice_2d(s![first_row..last_row, first_column..last_column + 1])
            .unwrap();
        for (i, block_row) in block.outer_iter().enumerate() {
            row.clear();
            row.extend(selected_columns.iter().map(|column| block_row[column - first_column]));
            add_to_sums(&mut lib_sizes, &row);
            if row.iter().map(|&v| v as f64).sum::<f64>() >= min_total_count - TOL {
                counts.values.extend_from_slice(&row);
                counts.gene_names.push(item[first_row + i].to_string());
            }
        }
    }
    (counts, lib_sizes)
}

/// The rows of one read of num_columns columns: as many as fit in READ_BLOCK_BYTES, and whole chunks of a chunked file,
/// so that no chunk is decompressed twice
fn rows_per_read(num_columns: usize, chunk: Option<Vec<usize>>) -> usize {
    let chunk_rows = chunk.map_or(1, |c| c[0]);
    let rows = READ_BLOCK_BYTES / (4 * num_columns);
    (rows / chunk_rows).max(1) * chunk_rows
}

#[allow(dead_code)]
#[derive(Debug, Serialize, Deserialize)]
struct AdjustedPValueIndexes {
    index: usize,
    gene_name: String,
    fold_change: f64,
    original_p_value: f64,
    adjusted_p_value: f64,
}

struct PValueIndexes {
    index: usize,
    gene_name: String,
    fold_change: f64,
    p_value: f64,
}

// Used to get the sample names from HDF5 file at PP server startup
fn get_DE_samples(hdf5_filename: &String) {
    let file = HDF5File::open(&hdf5_filename).unwrap(); // open for reading

    //let now_samples = Instant::now();
    let ds_samples = file.dataset("samples").unwrap();
    let samples = ds_samples.read::<VarLenAscii, Dim<[usize; 1]>>().unwrap();
    //println!("\tsamples = {:?}", samples);
    //println!("\tsamples.shape() = {:?}", samples.shape());
    //println!("\tsamples.strides() = {:?}", samples.strides());
    //println!("\tsamples.ndim() = {:?}", samples.ndim());
    //println!("Time for parsing samples:{:?}", now_samples.elapsed());

    let mut output_string = "".to_string();
    for i in 0..samples.len() {
        //let item_json = "{\"".to_string()
        //    + &samples[i].to_string()
        //    + &"\","
        //    + &gene_array[i].to_string()
        //    + &"}";

        //let item_json = format!("{{\"{}\"}}", samples[i].to_string());

        output_string += &format!("{}", samples[i].to_string());
        //println!("item_json:{}", item_json);

        //let item_json = format!(
        //    r##"{{"{}",{}}}"##,
        //    samples[i].to_string().replace("\\", ""),
        //    gene_array[i].to_string()
        //);
        if i != samples.len() - 1 {
            output_string += &",";
        }
    }
    println!("{}", output_string);
}

fn main() {
    //env::set_var("RUST_BACKTRACE", "full");
    let mut input = String::new();
    //env::set_var("RUST_BACKTRACE", "1");
    match io::stdin().read_line(&mut input) {
        // Accepting the piped input from nodejs (or command line from testing)
        Ok(_bytes_read) => {
            //println!("{} bytes read", bytes_read);
            //println!("{}", input);
            let input_json = json::parse(&input);
            match input_json {
                Ok(json_string) => {
                    //let now = Instant::now();
                    let file_name = &json_string["input_file"]
                        .to_owned()
                        .as_str()
                        .unwrap()
                        .to_string()
                        .split(",")
                        .collect();
                    //println!("file_name:{}", file_name);
                    let data_type_option = json_string["data_type"].as_str().to_owned();
                    match data_type_option {
                        Some(x) => {
                            if x == "get_samples" {
                                get_DE_samples(file_name)
                            } else if x == "do_DE" {
                                let min_count_option = json_string["min_count"].as_f64().to_owned();
                                let min_total_count_option = json_string["min_total_count"].as_f64().to_owned();
                                let min_count;
                                match min_count_option {
                                    Some(x) => min_count = x,
                                    None => {
                                        panic!("min_count is missing a value")
                                    }
                                }
                                let min_total_count;
                                match min_total_count_option {
                                    Some(x) => min_total_count = x,
                                    None => {
                                        panic!("min_total_count is missing a value")
                                    }
                                }
                                // optional: without it no gene is dropped for its CPM
                                let cpm_cutoff = json_string["cpm_cutoff"].as_f64();
                                let case_string = &json_string["case"].to_owned().as_str().unwrap().to_string();
                                let control_string = &json_string["control"].to_owned().as_str().unwrap().to_string();
                                let case_list: Vec<&str> = case_string.split(",").collect();
                                let control_list: Vec<&str> = control_string.split(",").collect();
                                let (mut counts, lib_sizes) =
                                    read_counts(file_name, &case_list, &control_list, min_total_count);
                                filter_by_expr(min_count, &mut counts, &lib_sizes);
                                if counts.num_genes() == 0 {
                                    // Its possible after filtering there might not be any genes left in the matrix, in such a case the rust code must exit gracefully with an error.
                                    panic!("Number of genes after filtering = 0, cannot proceed any further")
                                }
                                // Modifying lib sizes with only those rows that have been retained
                                let lib_sizes = counts.lib_sizes();
                                let norm_factors = tmm_normalization(&counts, &lib_sizes);
                                // after the normalization factors, which use every gene that filterByExpr kept, as in the edgeR path
                                if let Some(cutoff) = cpm_cutoff {
                                    filter_by_cpm(&mut counts, &lib_sizes, cutoff);
                                }
                                if counts.num_genes() == 0 {
                                    panic!("Number of genes after the CPM cutoff = 0, cannot proceed any further")
                                }
                                let p_values = wilcoxon_tests(&counts, &lib_sizes, &norm_factors);
                                let adjusted_p_values = adjust_p_values(p_values);
                                println!("{}", adjusted_p_values);
                            }
                        }
                        None => {
                            panic!("data_type is missing")
                        }
                    }
                }
                Err(error) => panic!("Incorrect json: {}", error),
            }
        }
        Err(error) => panic!("Piping error: {}", error),
    }
}

/// The Wilcoxon test and the fold change of each gene, of its normalized CPM. A gene without a finite fold change is left out.
fn wilcoxon_tests(counts: &Counts, lib_sizes: &[f64], norm_factors: &[f64]) -> Vec<PValueIndexes> {
    const THRESHOLD: usize = 50; // This determines whether the Wilcoxon exact test or the normal test will be used based on sample size.
    in_threads(counts, counts.num_genes(), |genes| {
        genes
            .filter_map(|gene| {
                let mut treated: Vec<f64> = counts
                    .row(gene)
                    .iter()
                    .enumerate()
                    .map(|(sample, &v)| cpm(v, lib_sizes[sample]) / norm_factors[sample])
                    .collect();
                let control = treated.split_off(counts.num_cases);
                let p_value =
                    stats_functions::wilcoxon_rank_sum_test(treated.clone(), control.clone(), THRESHOLD, 't', true); // Setting continuity correction to true in case of normal approximation
                let treated_mean = Data::new(treated).mean().unwrap();
                let control_mean = Data::new(control).mean().unwrap();
                let fold_change = (treated_mean / control_mean).log2();
                fold_change.is_finite().then(|| PValueIndexes {
                    index: gene,
                    gene_name: counts.gene_names[gene].to_owned(),
                    fold_change,
                    p_value,
                })
            })
            .collect()
    })
}

/// Splits 0..len into a range per thread, or one range for a small matrix, and returns the results of all in order
fn in_threads<T: Send>(counts: &Counts, len: usize, run: impl Fn(Range<usize>) -> Vec<T> + Sync) -> Vec<T> {
    if counts.values.len() < PAR_CUTOFF {
        return run(0..len);
    }
    let size = len.div_ceil(max_threads);
    thread::scope(|scope| {
        let run = &run;
        let handles: Vec<_> = (0..len)
            .step_by(size)
            .map(|start| scope.spawn(move || run(start..(start + size).min(len))))
            .collect();
        handles.into_iter().flat_map(|handle| handle.join().unwrap()).collect()
    })
}

/// Runs `run` on each column of the matrix, with its index
fn map_columns(counts: &Counts, run: impl Fn(usize, Vec<f64>) -> f64 + Sync) -> Vec<f64> {
    in_threads(counts, counts.num_samples(), |range| {
        let end = range.end;
        range
            .step_by(COLUMN_BLOCK)
            .flat_map(|start| {
                let columns = counts.columns(start..(start + COLUMN_BLOCK).min(end));
                columns
                    .into_iter()
                    .enumerate()
                    .map(move |(i, column)| (start + i, column))
            })
            .map(|(index, column)| run(index, column))
            .collect()
    })
}

fn adjust_p_values(mut original_p_values: Vec<PValueIndexes>) -> String {
    // Sorting p-values in ascending order
    original_p_values
        .as_mut_slice()
        .sort_by(|a, b| (a.p_value).partial_cmp(&b.p_value).unwrap_or(Ordering::Equal));

    let mut adjusted_p_values: Vec<AdjustedPValueIndexes> = Vec::with_capacity(original_p_values.len());
    let mut old_p_value: f64 = 0.0;
    let mut rank: f64 = original_p_values.len() as f64;
    for j in 0..original_p_values.len() {
        let i = original_p_values.len() - j - 1;

        //println!("p_val:{}", p_val);
        let mut adjusted_p_val: f64 = original_p_values[i].p_value * (original_p_values.len() as f64 / rank); // adjusted p-value = original_p_value * (N/rank)
        if adjusted_p_val > 1.0 {
            // p_value should NEVER be greater than 1
            adjusted_p_val = 1.0;
        }
        //println!("Original p_value:{}", original_p_values[i].p_value);
        //println!("Raw adjusted p_value:{}", adjusted_p_value);
        if i != original_p_values.len() - 1 {
            if adjusted_p_val > old_p_value {
                adjusted_p_val = old_p_value;
            }
        }
        old_p_value = adjusted_p_val;
        //println!("adjusted_p_value:{}", adjusted_p_val);
        rank -= 1.0;

        adjusted_p_values.push(AdjustedPValueIndexes {
            index: original_p_values[i].index,
            fold_change: original_p_values[i].fold_change,
            gene_name: original_p_values[i].gene_name.to_owned(),
            original_p_value: original_p_values[i].p_value,
            adjusted_p_value: adjusted_p_val,
        });
    }
    adjusted_p_values.sort_by(|a, b| a.index.cmp(&b.index));

    let mut output_string = "[".to_string();
    for i in 0..adjusted_p_values.len() {
        output_string += &serde_json::to_string(&adjusted_p_values[i]).unwrap();
        if i != adjusted_p_values.len() - 1 {
            output_string += &",".to_string();
        }
    }
    output_string += &"]".to_string();
    output_string
}

#[allow(dead_code)]
fn adjust_p_values_bonferroni(original_p_values: Vec<PValueIndexes>) -> Vec<AdjustedPValueIndexes> {
    let mut adjusted_p_values: Vec<AdjustedPValueIndexes> = Vec::with_capacity(original_p_values.len());
    for i in 0..original_p_values.len() {
        let mut adjusted_p_value: f64 = original_p_values[i].p_value * original_p_values.len() as f64; // In bonferroni correction, multiplying p_value by number of tests (excluding those with low sample sizes)
        if adjusted_p_value > 1.0 {
            // p_value should NEVER be greater than 1
            adjusted_p_value = 1.0;
        }
        adjusted_p_values.push(AdjustedPValueIndexes {
            index: original_p_values[i].index,
            gene_name: original_p_values[i].gene_name.to_owned(),
            fold_change: original_p_values[i].fold_change,
            original_p_value: original_p_values[i].p_value,
            adjusted_p_value: adjusted_p_value,
        });
    }
    adjusted_p_values
}

// Original TMM normalization source code in edgeR: https://rdrr.io/bioc/edgeR/src/R/calcNormFactors.R
fn tmm_normalization(counts: &Counts, lib_sizes: &[f64]) -> Vec<f64> {
    const P: f64 = 0.75; // Value of constant from R implementation
    let f75 = map_columns(counts, |col, column| calc_quantile(column, P) / lib_sizes[col]);
    let mut ref_column = 0;
    if Data::new(f75.clone()).median() < 1e-20 {
        let mut max = 0.0;
        let sqrt_sums = map_columns(counts, |_, column| column.iter().fold(0.0, |sum, v| sum + v.sqrt()));
        for (col, &sum) in sqrt_sums.iter().enumerate() {
            if sum > max {
                max = sum;
                ref_column = col;
            }
        }
    } else {
        let mut min = f64::INFINITY;
        let f75_mean = Data::new(f75.clone()).mean();
        for i in 0..f75.len() {
            let num = (f75[i] - f75_mean.unwrap()).abs();
            if num < min {
                min = num;
                ref_column = i;
            }
        }
    }
    let ref_data = counts.columns(ref_column..ref_column + 1).remove(0);
    let f = map_columns(counts, |col, column| {
        calc_factor_tmm(&column, &ref_data, lib_sizes[ref_column], lib_sizes[col])
    });
    const NATURAL_E: f64 = 2.718281828459;
    let log_f: Vec<f64> = f.clone().into_iter().map(|x| x.log(NATURAL_E)).collect();
    let exp_mean_log_f = Data::new(log_f).mean().unwrap().exp();
    let final_f: Vec<f64> = f.into_iter().map(|x| x / exp_mean_log_f).collect();
    final_f
}
fn calc_factor_tmm(obs_data: &[f64], ref_data: &[f64], n_r: f64, n_o: f64) -> f64 {
    let mut log_r: Vec<f64> = Vec::with_capacity(obs_data.len());
    let mut abs_e: Vec<f64> = Vec::with_capacity(obs_data.len());
    let mut v: Vec<f64> = Vec::with_capacity(obs_data.len());
    const A_CUTOFF: f64 = -1e10; // Value of constant from R implementation

    let mut max_log_r: f64 = 0.0;
    for i in 0..obs_data.len() {
        let obs_f = obs_data[i];
        let ref_f = ref_data[i];
        let obs_n_o = obs_f / n_o;
        let ref_n_r = ref_f / n_r;
        let logr = (obs_n_o / ref_n_r).log2();
        let abse = (obs_n_o.log2() + ref_n_r.log2()) / 2.0;
        if logr != f64::INFINITY && abse != f64::INFINITY && abse > A_CUTOFF {
            log_r.push(logr);
            if logr.abs() > max_log_r {
                max_log_r = logr.abs();
            }
            abs_e.push(abse);
            v.push(((n_o - obs_f) / n_o) / obs_f + ((n_r - ref_f) / n_r) / ref_f);
        }
    }
    //println!("log_r:{:?}", log_r);
    //println!("abs_e:{:?}", abs_e);
    //println!("v:{:?}", v);

    if max_log_r < 1e-6 {
        // Value of constant from R implementation
        1.0
    } else {
        const LOG_RATIO_TRIM: f64 = 0.3; // Value of constant from R implementation
        const SUM_TRIM: f64 = 0.05; // Value of constant from R implementation
        let n = log_r.len() as f64;
        let lo_l = (n * LOG_RATIO_TRIM).floor() + 1.0;
        let hi_l = n + 1.0 - lo_l;
        let lo_s = (n * SUM_TRIM).floor() + 1.0;
        let hi_s = n + 1.0 - lo_s;

        let log_r_log = rank_vector(&log_r);
        let abs_e_log = rank_vector(&abs_e);
        let mut num: f64 = 0.0;
        let mut den: f64 = 0.0;
        for i in 0..log_r.len() {
            if log_r_log[i] >= lo_l && log_r_log[i] <= hi_l && abs_e_log[i] >= lo_s && abs_e_log[i] <= hi_s {
                num += log_r[i] / v[i];
                den += 1.0 / v[i];
            }
        }
        f64::powf(2.0, num / den)
    }
}

#[derive(PartialEq, PartialOrd)]
struct RankInput {
    val: f64,
    orig_index: usize,
}

struct RankOutput {
    orig_index: usize,
    rank: f64,
}

fn rank_vector(input_vector: &Vec<f64>) -> Vec<f64> {
    let mut input_vector_sorted: Vec<RankInput> = Vec::with_capacity(input_vector.len());
    for i in 0..input_vector.len() {
        input_vector_sorted.push(RankInput {
            val: input_vector[i],
            orig_index: i,
        })
    }
    input_vector_sorted.sort_by(|a, b| a.val.partial_cmp(&b.val).unwrap());

    let mut ranks: Vec<RankOutput> = Vec::with_capacity(input_vector_sorted.len()); // Stores the rank of each element
    let mut is_repeat = false;
    let mut frac_rank: f64 = 0.0;
    let mut num_repeats: f64 = 1.0;
    let mut repeat_iter: f64 = 1.0;
    for i in 0..input_vector_sorted.len() {
        // Computing ranks
        if is_repeat == false {
            // Check if current element has other occurences
            num_repeats = 1.0;
            for j in i + 1..input_vector_sorted.len() {
                if input_vector_sorted[i].val == input_vector_sorted[j].val {
                    is_repeat = true;
                    repeat_iter = 1.0;
                    num_repeats += 1.0;
                } else {
                    break;
                }
            }
            //println!("num_repeats:{}", num_repeats);
            if is_repeat == false {
                ranks.push(RankOutput {
                    orig_index: input_vector_sorted[i].orig_index,
                    rank: i as f64 + 1.0,
                });
            } else {
                frac_rank = stats_functions::calculate_frac_rank(i as f64 + 1.0, num_repeats);
                ranks.push(RankOutput {
                    orig_index: input_vector_sorted[i].orig_index,
                    rank: frac_rank,
                });
            }
        } else if repeat_iter < num_repeats {
            // Repeat case
            ranks.push(RankOutput {
                orig_index: input_vector_sorted[i].orig_index,
                rank: frac_rank,
            });
            repeat_iter += 1.0;
            if repeat_iter == num_repeats {
                is_repeat = false;
            }
        } else {
            //println!("i:{}", i);
            ranks.push(RankOutput {
                orig_index: input_vector_sorted[i].orig_index,
                rank: i as f64 + 1.0,
            });
            repeat_iter = 1.0;
            num_repeats = 1.0;
        }
    }
    ranks.sort_by(|a, b| a.orig_index.cmp(&b.orig_index));
    let output_vec: Vec<f64> = ranks.into_iter().map(|x| x.rank).collect();
    output_vec
}

fn calc_quantile(mut input: Vec<f64>, p: f64) -> f64 {
    let index: f64 = 1.0 + ((input.len() - 1) as f64) * p;
    let lo: f64 = index.floor();
    let hi: f64 = index.ceil();
    input.sort_by(|a, b| a.partial_cmp(&b).unwrap()); // In R implementation "partial sort" was carried out which is upposed to be faster. This might be very slow for very large number of genes. Need to test this out with large number of genes later
    let qs = input[lo as usize - 1];
    let h: f64 = index - lo;
    let qs_final = (1.0 - h) * qs + h * input[hi as usize - 1];
    qs_final
}

// Original filterByExpr source code in edgeR: https://rdrr.io/bioc/edgeR/src/R/filterByExpr.R
// Its other condition, of the total count, is applied by read_counts(). lib_sizes: of all genes of the file
fn filter_by_expr(min_count: f64, counts: &mut Counts, lib_sizes: &[f64]) {
    const LARGE_N: f64 = 10.0; // Value of constant from R implementation
    const MIN_PROP: f64 = 0.7; // Value of constant from R implementation

    let mut min_sample_size = counts.num_cases.min(counts.num_controls) as f64;
    if min_sample_size > LARGE_N {
        min_sample_size = LARGE_N + (min_sample_size - LARGE_N) * MIN_PROP;
    }
    let median_lib_size = Data::new(lib_sizes.to_vec()).median();
    let cpm_cutoff = (min_count / median_lib_size) * 1000000.0;
    counts.retain_genes(|row| count_samples(row, lib_sizes, |v| v >= cpm_cutoff) as f64 >= min_sample_size - TOL);
}

// The second filter of the edgeR path (R/src/edge_newh5.R, after filterByExpr): a gene stays when its CPM is above the
// cutoff in at least as many samples as the smaller group has
fn filter_by_cpm(counts: &mut Counts, lib_sizes: &[f64], cpm_cutoff: f64) {
    let min_samples = counts.num_cases.min(counts.num_controls);
    counts.retain_genes(|row| count_samples(row, lib_sizes, |v| v > cpm_cutoff) >= min_samples);
}

/// The number of samples whose CPM passes the test
fn count_samples(row: &[f32], lib_sizes: &[f64], passes: impl Fn(f64) -> bool) -> usize {
    row.iter()
        .zip(lib_sizes)
        .filter(|&(&v, &size)| passes(cpm(v, size)))
        .count()
}

fn cpm(count: f32, lib_size: f64) -> f64 {
    (count as f64 * 1000000.0) / lib_size
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Counts of two cases and two controls
    fn get_counts(rows: &[(&str, [f32; 4])]) -> Counts {
        Counts {
            values: rows.iter().flat_map(|(_, row)| *row).collect(),
            gene_names: rows.iter().map(|(name, _)| name.to_string()).collect(),
            num_cases: 2,
            num_controls: 2,
        }
    }

    #[test]
    fn a_gene_stays_when_its_cpm_is_above_the_cutoff_in_enough_samples() {
        let mut counts = get_counts(&[
            ("one_above", [5.0, 0.5, 0.5, 0.5]),
            ("two_above", [5.0, 5.0, 0.5, 0.5]),
            ("at_cutoff", [1.0, 1.0, 1.0, 1.0]),
            ("all_above", [2.0, 3.0, 4.0, 5.0]),
        ]);
        // a library size of 1e6, so that the CPM is the count
        filter_by_cpm(&mut counts, &[1e6; 4], 1.0);
        assert_eq!(counts.gene_names, vec!["two_above", "all_above"]);
        assert_eq!(counts.values, vec![5.0, 5.0, 0.5, 0.5, 2.0, 3.0, 4.0, 5.0]);
    }

    #[test]
    fn columns_and_library_sizes_are_of_the_samples() {
        let counts = get_counts(&[("a", [1.0, 2.0, 3.0, 4.0]), ("b", [10.0, 20.0, 30.0, 40.0])]);
        assert_eq!(counts.columns(1..3), vec![vec![2.0, 20.0], vec![3.0, 30.0]]);
        assert_eq!(counts.lib_sizes(), vec![11.0, 22.0, 33.0, 44.0]);
    }

    #[test]
    fn a_read_has_whole_chunks_and_at_least_one() {
        assert_eq!(
            rows_per_read(1024, None),
            8192,
            "a file without chunks: the rows that fit in the block"
        );
        assert_eq!(
            rows_per_read(1024, Some(vec![1000, 10])),
            8000,
            "rounded down to whole chunks"
        );
        assert_eq!(
            rows_per_read(1024, Some(vec![9000, 10])),
            9000,
            "a chunk larger than the block"
        );
        assert_eq!(rows_per_read(READ_BLOCK_BYTES, None), 1, "a row larger than the block");
    }
}
