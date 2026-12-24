// Regression analysis, with the input and output JSON of R/src/regression.R. Only cox regression is supported: it gives
// the same results as coxph() of the R survival package with its default options, such as the Efron approximation of tied
// times, except for the Wald test, see wald_test().

// Usage: echo <in_json> | target/release/regression > <out_json>

// Input JSON, read from stdin, see also regression.R:
// {
//   regressionType: "cox"
//   data: [{}] the value of each variable by its id, for each sample. A sample with a null value is not in
//     a model of that variable
//   outcome: { timeToEvent: { timeScale: "time", timeId, eventId } } an event is 0 or 1
//   independent: [{
//     id, name
//     type: any type except "spline" and "snplocus", which are not supported
//     rtype: "numeric" or "factor"
//     refGrp: reference category of a factor
//     interactions: [] ids of the interacting variables (optional)
//   }]
//   includeUnivariate: true to also fit a model of each variable (optional)
//   skipType3: true to leave out the type III statistics, which fit one more model per variable (optional)
// }

// Output JSON, written to stdout, where each table is { header: [], rows: [] }:
// { data: [{ id: "", data: {
//   sampleSize, eventCnt: of the multivariable model with includeUnivariate, where regression.R gives those of the last
//     univariate model
//   coefficients, type3, tests, other: tables of the model
//   coefficients_uni, coefficients_multi: instead of the above tables, with includeUnivariate
//   warnings: [] (optional)
// }}]}

// The model of each regression type is fitted by its own function, which run() selects. The variables (Term) and their
// interactions, the matrix functions and the number formats do not depend on the regression type.

// run_rust() gives a wasm module no source of random numbers, so a std HashMap cannot be used here: use a BTreeMap or Vec

// Example:
// cd ~/proteinpaint/rust && cargo build --release && json='{"regressionType":"cox","outcome":{"timeToEvent":{"timeScale":"time","timeId":"t","eventId":"e"}},"independent":[{"id":"x","name":"X","type":"other","rtype":"numeric"}],"data":[{"t":1,"e":1,"x":3},{"t":2,"e":1,"x":1},{"t":3,"e":0,"x":2},{"t":4,"e":1,"x":1.5}]}' && echo "$json" | target/release/regression

use r_mathlib::{chi_squared_cdf, normal_quantile};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::io::{self, Read};
use std::slice;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Input {
    regression_type: String,
    data: Vec<Row>,
    outcome: Outcome,
    independent: Vec<Variable>,
    #[serde(default)]
    include_univariate: bool,
    #[serde(default)]
    skip_type3: bool,
}

// the value of each variable of a sample, by variable id
type Row = BTreeMap<String, Value>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Outcome {
    time_to_event: Option<TimeToEvent>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TimeToEvent {
    time_scale: String,
    time_id: String,
    event_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Variable {
    id: String,
    name: String,
    #[serde(rename = "type")]
    kind: String,
    rtype: String,
    ref_grp: Option<Value>,
    #[serde(default)]
    interactions: Vec<String>,
}

// a term of the model: a variable, or an interaction of two variables
struct Term {
    id: String, // variable id, or id1:id2 for an interaction
    name: String,
    columns: Vec<Column>,
    is_factor: bool,
    has_interaction: bool, // a variable that is also in an interaction
}

// a column of the design matrix
struct Column {
    category: String, // empty for a numeric variable
    values: Vec<f64>,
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

fn run(input: &str) -> Result<Value, String> {
    let input: Input = serde_json::from_str(input).map_err(|e| format!("invalid input json: {}", e))?;
    let result = match input.regression_type.as_str() {
        "cox" => cox_regression(&input)?,
        other => return Err(format!("unsupported regression type: {}", other)),
    };
    Ok(json!({ "data": [{ "id": "", "data": result }] }))
}

/////////////////////
// cox regression
/////////////////////

fn cox_regression(input: &Input) -> Result<Value, String> {
    let outcome = input
        .outcome
        .time_to_event
        .as_ref()
        .ok_or("missing time to event outcome")?;
    if outcome.time_scale != "time" {
        return Err(format!("unsupported time scale: {}", outcome.time_scale));
    }
    let outcome_ids = [&outcome.time_id, &outcome.event_id];
    let samples = complete_samples(input, &outcome_ids, &input.independent)?;
    let survival = SurvivalData::new(&samples, outcome)?;
    let terms = make_terms(input, &samples)?;
    let all: Vec<&Term> = terms.iter().collect();
    let model = fit_cox(&survival, &all);

    let mut result = json!({ "sampleSize": samples.len(), "eventCnt": survival.count_events(|_| true) });
    let mut warnings: Vec<String> = Vec::new();
    if input.include_univariate {
        if terms.len() < 2 || terms.iter().any(|t| t.has_interaction) {
            return Err("a univariate analysis needs multiple variables, without interactions".to_string());
        }
        warnings.extend(model.warnings(&all, " in the multivariable model"));
        let mut rows: Vec<Value> = Vec::new();
        for v in &input.independent {
            // as in R, a sample is only left out of the model of a variable when it has no value for that variable
            let samples = complete_samples(input, &outcome_ids, slice::from_ref(v))?;
            let survival = SurvivalData::new(&samples, outcome)?;
            let term = make_term(v, input, &samples)?;
            let univariate = fit_cox(&survival, &[&term]);
            warnings.extend(univariate.warnings(&[&term], " in the univariate model"));
            rows.extend(cox_coefficients(&survival, &univariate, &[&term]));
        }
        result["coefficients_uni"] = json!({ "header": COX_HEADER, "rows": rows });
        result["coefficients_multi"] =
            json!({ "header": COX_HEADER, "rows": cox_coefficients(&survival, &model, &all) });
    } else {
        warnings.extend(model.warnings(&all, ""));
        result["coefficients"] = json!({ "header": COX_HEADER, "rows": cox_coefficients(&survival, &model, &all) });
        if !input.skip_type3 {
            result["type3"] = cox_type3(&survival, &model, &terms, &mut warnings);
        }
        result["tests"] = cox_tests(&model);
        let (concordance, se) = concordance(&survival, &model.linear_predictors);
        let aic = -2.0 * model.loglik + 2.0 * model.df() as f64;
        result["other"] = json!({
            "header": ["Concordance", "Concordance standard error", "AIC"],
            "rows": [json_number(round(concordance, 3)), json_number(round(se, 3)), json_number(round(aic, 1))]
        });
    }
    if !warnings.is_empty() {
        result["warnings"] = json!(warnings);
    }
    Ok(result)
}

const COX_HEADER: [&str; 8] = [
    "Variable",
    "Category",
    "Sample Size (ref/non-ref)",
    "Events (ref/non-ref)",
    "HR",
    "95% CI (low)",
    "95% CI (high)",
    "P",
];

// a row for each column of the terms
fn cox_coefficients(survival: &SurvivalData, model: &CoxModel, terms: &[&Term]) -> Vec<Value> {
    let z = normal_quantile(0.975, 0.0, 1.0, true, false);
    let mut rows = Vec::new();
    let mut estimates = model.coefficients.iter().zip(&model.standard_errors);
    for t in terms {
        for c in &t.columns {
            let (sample_size, events) = if t.is_factor {
                // the reference category is 0 in all columns of the variable
                let is_ref = |i: usize| t.columns.iter().all(|c| c.values[i] == 0.0);
                let is_category = |i: usize| c.values[i] == 1.0;
                let count = |f: &dyn Fn(usize) -> bool| (0..c.values.len()).filter(|i| f(*i)).count();
                (
                    format!("{}/{}", count(&is_ref), count(&is_category)),
                    format!(
                        "{}/{}",
                        survival.count_events(is_ref),
                        survival.count_events(is_category)
                    ),
                )
            } else {
                ("NA".to_string(), "NA".to_string())
            };
            let (beta, se) = estimates.next().unwrap();
            let values = match beta {
                Some(b) => [
                    b.exp(),
                    (b - z * se).exp(),
                    (b + z * se).exp(),
                    chi_squared_pvalue((b / se).powi(2), 1),
                ]
                .map(|v| format_r(signif(v, 4))),
                None => ["NA"; 4].map(String::from),
            };
            let [hr, low, high, p] = values;
            rows.push(json!([t.id, c.category, sample_size, events, hr, low, high, p]));
        }
    }
    rows
}

// the likelihood ratio test of the model against the model without each term; the result of a variable that is also in
// an interaction would depend on the choice of the reference categories, and is not given
fn cox_type3(survival: &SurvivalData, model: &CoxModel, terms: &[Term], warnings: &mut Vec<String>) -> Value {
    let mut rows = Vec::new();
    for (i, t) in terms.iter().enumerate() {
        if t.has_interaction {
            rows.push(json!([t.id, "NA", "NA", "NA"]));
            continue;
        }
        let others: Vec<&Term> = terms
            .iter()
            .enumerate()
            .filter(|(j, _)| *j != i)
            .map(|(_, t)| t)
            .collect();
        let reduced = fit_cox(survival, &others);
        if !reduced.converged {
            warnings.push(format!("The type III statistics of \"{}\" may be inaccurate", t.name));
        }
        let df = model.df().saturating_sub(reduced.df());
        let chisq = 2.0 * (model.loglik - reduced.loglik).abs();
        rows.push(json!([
            t.id,
            format_r(df as f64),
            format_r(round(chisq, 3)),
            format_r(signif(chi_squared_pvalue(chisq, df), 4))
        ]));
    }
    json!({ "header": ["Variable", "Df", "Chisq", "Pr(>Chisq)"], "rows": rows })
}

// the tests of the null hypothesis that all coefficients are 0
fn cox_tests(model: &CoxModel) -> Value {
    let df = model.df();
    let row = |name: &str, statistic: f64| {
        json!([
            name,
            format_r(round(statistic, 2)),
            format_r(df as f64),
            format_r(signif(chi_squared_pvalue(statistic, df), 4))
        ])
    };
    json!({
        "header": ["Test", "Test statistic", "Df", "P-value"],
        "rows": [
            row("Likelihood ratio test", 2.0 * (model.loglik - model.null_loglik)),
            row("Wald test", model.wald_test),
            row("Score (log rank) test", model.score_test),
        ]
    })
}

struct SurvivalData {
    events: Vec<bool>,
    // the samples of each unique time, from the last to the first time
    groups: Vec<Vec<usize>>,
}

impl SurvivalData {
    fn new(samples: &[&Row], outcome: &TimeToEvent) -> Result<SurvivalData, String> {
        let mut times = Vec::with_capacity(samples.len());
        let mut events = Vec::with_capacity(samples.len());
        for s in samples {
            times.push(numeric_value(s, &outcome.time_id)?);
            events.push(match numeric_value(s, &outcome.event_id)? {
                0.0 => false,
                1.0 => true,
                v => return Err(format!("invalid event: {}", v)),
            });
        }
        if !events.contains(&true) {
            return Err("no events in the data".to_string());
        }
        fix_times(&mut times);
        let mut order: Vec<usize> = (0..times.len()).collect();
        order.sort_by(|a, b| times[*b].partial_cmp(&times[*a]).unwrap());
        let mut groups: Vec<Vec<usize>> = Vec::new();
        for i in order {
            match groups.last_mut() {
                Some(g) if times[g[0]] == times[i] => g.push(i),
                _ => groups.push(vec![i]),
            }
        }
        Ok(SurvivalData { events, groups })
    }

    // the number of events in the samples that are selected by the function
    fn count_events(&self, f: impl Fn(usize) -> bool) -> usize {
        self.events
            .iter()
            .enumerate()
            .filter(|(i, event)| **event && f(*i))
            .count()
    }
}

struct CoxModel {
    // of each column, or None for a column that is a linear combination of the columns before it
    coefficients: Vec<Option<f64>>,
    standard_errors: Vec<f64>,
    may_be_infinite: Vec<bool>,
    linear_predictors: Vec<f64>,
    null_loglik: f64, // log partial likelihood when all coefficients are 0
    loglik: f64,
    score_test: f64,
    wald_test: f64,
    converged: bool,
}

impl CoxModel {
    // the number of estimated coefficients
    fn df(&self) -> usize {
        self.coefficients.iter().flatten().count()
    }

    // the messages of a model that did not converge, or has unreliable coefficients
    fn warnings(&self, terms: &[&Term], model_name: &str) -> Vec<String> {
        let mut lst = Vec::new();
        if !self.converged {
            lst.push(format!(
                "Results may be inaccurate: the analysis did not converge{}",
                model_name
            ));
        }
        let mut estimates = self.coefficients.iter().zip(&self.may_be_infinite);
        for t in terms {
            for c in &t.columns {
                let (coefficient, may_be_infinite) = estimates.next().unwrap();
                let problem = match coefficient {
                    None => "cannot be estimated",
                    Some(_) if *may_be_infinite => "is unreliable, such as when a category has no events",
                    Some(_) => continue,
                };
                let category = if c.category.trim_matches(':').is_empty() {
                    String::new()
                } else {
                    format!(", {}", c.category)
                };
                lst.push(format!(
                    "The hazard ratio of \"{}{}\"{} {}",
                    t.name, category, model_name, problem
                ));
            }
        }
        lst
    }
}

// maximizes the log partial likelihood with the Newton-Raphson method, starting from coefficients of 0, with a shorter
// step whenever a step does not increase it. The convergence criteria are the defaults of coxph.control() in R
fn fit_cox(survival: &SurvivalData, terms: &[&Term]) -> CoxModel {
    const MAX_ITERATIONS: usize = 20;
    const EPS: f64 = 1e-9;
    let toler_inf = EPS.sqrt();

    let design = Design::new(survival.events.len(), terms);
    let p = design.scales.len();
    let mut beta = vec![0.0; p];
    let mut at = cox_likelihood(survival, &design.rows, &beta);
    let null_loglik = at.loglik;
    let mut next = at.information.solve(&at.score);
    let score_test = dot(&next, &at.score);
    let mut converged = p == 0;
    let mut halvings = 0.0;
    for _ in 0..MAX_ITERATIONS {
        if converged {
            break;
        }
        let at_next = cox_likelihood(survival, &design.rows, &next);
        let is_finite = at_next.loglik.is_finite() && at_next.score.iter().all(|v| v.is_finite());
        let change = at_next.loglik - at.loglik;
        if is_finite && halvings == 0.0 && change.abs() <= EPS * at_next.loglik.abs() {
            converged = true;
            beta = next.clone();
            at = at_next;
        } else if !is_finite || change < 0.0 {
            halvings += 1.0;
            for (n, b) in next.iter_mut().zip(&beta) {
                *n = (*n + b * halvings) / (halvings + 1.0);
            }
        } else {
            halvings = 0.0;
            beta = next.clone();
            at = at_next;
            for (n, step) in next.iter_mut().zip(at.information.solve(&at.score)) {
                *n += step;
            }
        }
    }

    let variance = at.information.inverse();
    let is_estimated: Vec<bool> = (0..p).map(|j| !at.information.is_singular(j)).collect();
    let linear_predictors = design
        .rows
        .iter()
        .map(|row| row.iter().map(|(j, x)| x * beta[*j]).sum())
        .collect();
    // a coefficient that would still change by much in one more step, although the likelihood does not
    let may_be_infinite = (0..p)
        .map(|j| {
            let step = dot(&variance[j], &at.score).abs();
            is_estimated[j] && step * design.scales[j] > EPS && step > toler_inf * beta[j].abs()
        })
        .collect();
    CoxModel {
        wald_test: wald_test(&beta, &variance, &is_estimated),
        // in the units of the variables
        coefficients: (0..p)
            .map(|j| {
                if is_estimated[j] {
                    Some(beta[j] * design.scales[j])
                } else {
                    None
                }
            })
            .collect(),
        standard_errors: (0..p).map(|j| variance[j][j].sqrt() * design.scales[j]).collect(),
        may_be_infinite,
        linear_predictors,
        null_loglik,
        loglik: at.loglik,
        score_test,
        converged,
    }
}

// beta' variance^-1 beta. The coefficients are divided by their standard errors first: without this, a coefficient with a
// much smaller variance than another is taken as singular and left out, as in coxph() of R, which can give a statistic
// that is much too small, or negative
fn wald_test(beta: &[f64], variance: &[Vec<f64>], is_estimated: &[bool]) -> f64 {
    let used: Vec<usize> = (0..beta.len()).filter(|j| is_estimated[*j]).collect();
    let se = |j: usize| variance[j][j].sqrt();
    let z: Vec<f64> = used.iter().map(|j| beta[*j] / se(*j)).collect();
    let correlation = used
        .iter()
        .map(|i| used.iter().map(|j| variance[*i][*j] / (se(*i) * se(*j))).collect())
        .collect();
    dot(&Decomposition::new(correlation).solve(&z), &z)
}

struct CoxLikelihood {
    loglik: f64,
    score: Vec<f64>,            // first derivatives of loglik
    information: Decomposition, // negative second derivatives of loglik
}

// the log partial likelihood and its derivatives, with the Efron approximation of tied event times
fn cox_likelihood(survival: &SurvivalData, rows: &[SparseRow], beta: &[f64]) -> CoxLikelihood {
    let p = beta.len();
    let mut loglik = 0.0;
    let mut score = vec![0.0; p];
    let mut information = vec![vec![0.0; p]; p];
    let mut at_risk = RiskSums::new(p);
    for group in &survival.groups {
        let event_count = group.iter().filter(|i| survival.events[**i]).count();
        // the sums of the samples with an event at this time, which are only used when there are tied events
        let mut tied = RiskSums::new(if event_count > 1 { p } else { 0 });
        for i in group {
            let row = &rows[*i];
            let linear_predictor: f64 = row.iter().map(|(j, x)| x * beta[*j]).sum();
            let risk = linear_predictor.exp();
            at_risk.add(row, risk);
            if survival.events[*i] {
                loglik += linear_predictor;
                for (j, x) in row {
                    score[*j] += x;
                }
                if event_count > 1 {
                    tied.add(row, risk);
                }
            }
        }
        for k in 0..event_count {
            // the part of the tied events that is no longer at risk
            let f = k as f64 / event_count as f64;
            let minus = |all: f64, tied: Option<&f64>| all - f * tied.unwrap_or(&0.0);
            let sum = at_risk.sum - f * tied.sum;
            loglik -= sum.ln();
            let mean: Vec<f64> = (0..p).map(|j| minus(at_risk.x[j], tied.x.get(j)) / sum).collect();
            for i in 0..p {
                score[i] -= mean[i];
                for j in 0..=i {
                    let xx = minus(at_risk.xx[i][j], tied.xx.get(i).map(|r| &r[j]));
                    information[i][j] += xx / sum - mean[i] * mean[j];
                }
            }
        }
    }
    CoxLikelihood {
        loglik,
        score,
        information: Decomposition::new(information),
    }
}

// the sums over samples of risk, risk * x, and the lower triangle of risk * x * x'
struct RiskSums {
    sum: f64,
    x: Vec<f64>,
    xx: Vec<Vec<f64>>,
}

impl RiskSums {
    fn new(p: usize) -> RiskSums {
        RiskSums {
            sum: 0.0,
            x: vec![0.0; p],
            xx: vec![vec![0.0; p]; p],
        }
    }

    fn add(&mut self, row: &SparseRow, risk: f64) {
        self.sum += risk;
        for (n, (i, x)) in row.iter().enumerate() {
            self.x[*i] += risk * x;
            for (j, y) in &row[..=n] {
                self.xx[*i][*j] += risk * x * y;
            }
        }
    }
}

// Harrell's concordance and its infinitesimal jackknife standard error, as concordance() in R. It compares each pair of
// samples of which one is known to have had its event first, and is NaN without such a pair
fn concordance(survival: &SurvivalData, linear_predictors: &[f64]) -> (f64, f64) {
    let mut unique = linear_predictors.to_vec();
    unique.sort_by(|a, b| a.partial_cmp(b).unwrap());
    unique.dedup();
    let ranks: Vec<usize> = linear_predictors
        .iter()
        .map(|v| unique.partition_point(|u| u < v))
        .collect();

    // of each sample, the number of pairs, and of concordant pairs, where a pair with the same predictor counts as half
    let mut pairs = vec![0.0; ranks.len()];
    let mut concordant = vec![0.0; ranks.len()];

    // each event, with the samples of a later time, or that are censored at the same time
    let mut later = RankCounts::new(unique.len());
    for group in &survival.groups {
        let (events, censored): (Vec<usize>, Vec<usize>) = group.iter().partition(|i| survival.events[**i]);
        censored.iter().for_each(|i| later.add(ranks[*i]));
        for i in &events {
            let (lower, equal, _) = later.count(ranks[*i]);
            concordant[*i] += lower + equal / 2.0;
            pairs[*i] += later.total;
        }
        events.iter().for_each(|i| later.add(ranks[*i]));
    }
    let pair_count: f64 = pairs.iter().sum();
    let estimate = concordant.iter().sum::<f64>() / pair_count;

    // the same pairs, for the other sample of each
    let mut earlier = RankCounts::new(unique.len());
    for group in survival.groups.iter().rev() {
        let (events, censored): (Vec<usize>, Vec<usize>) = group.iter().partition(|i| survival.events[**i]);
        let mut count = |samples: &[usize], earlier: &RankCounts| {
            for i in samples {
                let (_, equal, higher) = earlier.count(ranks[*i]);
                concordant[*i] += higher + equal / 2.0;
                pairs[*i] += earlier.total;
            }
        };
        count(&events, &earlier);
        events.iter().for_each(|i| earlier.add(ranks[*i]));
        count(&censored, &earlier);
    }
    let variance: f64 = concordant
        .iter()
        .zip(&pairs)
        .map(|(c, n)| ((c - estimate * n) / pair_count).powi(2))
        .sum();
    (estimate, variance.sqrt())
}

// counts of samples by rank, as a binary indexed tree, so that concordance() is fast for many samples
struct RankCounts {
    tree: Vec<f64>,
    total: f64,
}

impl RankCounts {
    fn new(size: usize) -> RankCounts {
        RankCounts {
            tree: vec![0.0; size + 1],
            total: 0.0,
        }
    }

    fn add(&mut self, rank: usize) {
        self.total += 1.0;
        let mut i = rank + 1;
        while i < self.tree.len() {
            self.tree[i] += 1.0;
            i += i & i.wrapping_neg();
        }
    }

    // the number of samples with a lower, the same and a higher rank
    fn count(&self, rank: usize) -> (f64, f64, f64) {
        let below = |mut i: usize| {
            let mut n = 0.0;
            while i > 0 {
                n += self.tree[i];
                i &= i - 1;
            }
            n
        };
        let lower = below(rank);
        let lower_or_equal = below(rank + 1);
        (lower, lower_or_equal - lower, self.total - lower_or_equal)
    }
}

// treats times that differ only by floating point error as tied, as fix_times() in survival.rs
fn fix_times(times: &mut [f64]) {
    let tolerance = f64::EPSILON.sqrt();
    let mut unique: Vec<f64> = times.to_vec();
    unique.sort_by(|a, b| a.partial_cmp(b).unwrap());
    unique.dedup();
    let mean = unique.iter().map(|t| t.abs()).sum::<f64>() / unique.len() as f64;
    let mut cuts: Vec<f64> = vec![unique[0]];
    for w in unique.windows(2) {
        let dy = w[1] - w[0];
        if !(dy <= tolerance || dy / mean <= tolerance) {
            cuts.push(w[1]);
        }
    }
    for t in times.iter_mut() {
        *t = cuts[cuts.partition_point(|c| c <= t) - 1];
    }
}

/////////////////////////////
// samples and variables
/////////////////////////////

// the samples that have a value for the outcome and each of the variables
fn complete_samples<'a>(
    input: &'a Input,
    outcome_ids: &[&String],
    variables: &[Variable],
) -> Result<Vec<&'a Row>, String> {
    let ids: Vec<&String> = outcome_ids
        .iter()
        .copied()
        .chain(variables.iter().map(|v| &v.id))
        .collect();
    let is_complete = |row: &&Row| ids.iter().all(|id| row.get(*id).is_some_and(|v| !v.is_null()));
    let samples: Vec<&Row> = input.data.iter().filter(is_complete).collect();
    if samples.is_empty() {
        return Err("no samples with a value for each variable".to_string());
    }
    Ok(samples)
}

// the term of each variable, followed by those of the unique interactions
fn make_terms(input: &Input, samples: &[&Row]) -> Result<Vec<Term>, String> {
    let variables = &input.independent;
    if variables.is_empty() {
        return Err("no independent variables".to_string());
    }
    let mut terms = variables
        .iter()
        .map(|v| make_term(v, input, samples))
        .collect::<Result<Vec<_>, _>>()?;
    let mut pairs: Vec<(usize, usize)> = Vec::new();
    for (i, v) in variables.iter().enumerate() {
        for id in &v.interactions {
            let j = variables
                .iter()
                .position(|v| v.id == *id)
                .ok_or("unknown interacting variable")?;
            let pair = (i.min(j), i.max(j));
            if i != j && !pairs.contains(&pair) {
                pairs.push(pair);
            }
        }
    }
    for (i, j) in pairs {
        let term = make_interaction(&terms[i], &terms[j]);
        terms[i].has_interaction = true;
        terms[j].has_interaction = true;
        terms.push(term);
    }
    Ok(terms)
}

fn make_term(variable: &Variable, input: &Input, samples: &[&Row]) -> Result<Term, String> {
    if variable.kind == "spline" || variable.kind == "snplocus" {
        return Err(format!("unsupported variable type: {}", variable.kind));
    }
    let columns = match variable.rtype.as_str() {
        "numeric" => {
            let values = samples
                .iter()
                .map(|s| numeric_value(s, &variable.id))
                .collect::<Result<_, _>>()?;
            vec![Column {
                category: String::new(),
                values,
            }]
        }
        "factor" => make_factor_columns(variable, input, samples)?,
        other => return Err(format!("unsupported rtype: {}", other)),
    };
    Ok(Term {
        id: variable.id.clone(),
        name: variable.name.clone(),
        columns,
        is_factor: variable.rtype == "factor",
        has_interaction: false,
    })
}

// a 0/1 column for each category except the reference. The categories are those of all samples, as in R, so that one that
// only has incomplete samples is still reported, without an estimate
fn make_factor_columns(variable: &Variable, input: &Input, samples: &[&Row]) -> Result<Vec<Column>, String> {
    let reference = category_label(variable.ref_grp.as_ref().ok_or("missing reference category")?)?;
    let mut categories: Vec<String> = Vec::new();
    let mut is_numeric = true;
    for value in input
        .data
        .iter()
        .filter_map(|row| row.get(&variable.id))
        .filter(|v| !v.is_null())
    {
        is_numeric = is_numeric && value.is_number();
        let label = category_label(value)?;
        if !categories.contains(&label) {
            categories.push(label);
        }
    }
    if !categories.contains(&reference) || categories.len() < 2 {
        return Err("a categorical variable needs its reference category and another category".to_string());
    }
    categories.retain(|c| *c != reference);
    if is_numeric {
        categories.sort_by(|a, b| {
            a.parse::<f64>()
                .unwrap()
                .partial_cmp(&b.parse::<f64>().unwrap())
                .unwrap()
        });
    } else {
        // ignoring case, and with punctuation before digits, such as "<50" before "50 to <60", as R does in most locales
        categories.sort_by_cached_key(|c| {
            c.to_lowercase()
                .chars()
                .map(|c| (c.is_alphanumeric(), c))
                .collect::<Vec<_>>()
        });
    }
    let labels = samples
        .iter()
        .map(|s| category_label(&s[&variable.id]))
        .collect::<Result<Vec<_>, _>>()?;
    let columns = categories.into_iter().map(|category| Column {
        values: labels.iter().map(|l| if *l == category { 1.0 } else { 0.0 }).collect(),
        category,
    });
    Ok(columns.collect())
}

// the products of the columns of two terms, in the same order as in R
fn make_interaction(a: &Term, b: &Term) -> Term {
    let mut columns = Vec::new();
    for cb in &b.columns {
        for ca in &a.columns {
            columns.push(Column {
                category: format!("{}:{}", ca.category, cb.category),
                values: ca.values.iter().zip(&cb.values).map(|(x, y)| x * y).collect(),
            });
        }
    }
    Term {
        id: format!("{}:{}", a.id, b.id),
        name: format!("{} : {}", a.name, b.name),
        columns,
        is_factor: false,
        has_interaction: false,
    }
}

fn numeric_value(row: &Row, id: &str) -> Result<f64, String> {
    row.get(id)
        .and_then(|v| v.as_f64())
        .ok_or("a value is not a number".to_string())
}

// a category as a string, as R reads it with factor()
fn category_label(value: &Value) -> Result<String, String> {
    match value {
        Value::String(s) => Ok(s.clone()),
        Value::Number(n) => Ok(format_r(n.as_f64().unwrap())),
        _ => Err(format!("invalid category: {}", value)),
    }
}

// the (column index, value) of the nonzero values of a sample; most values of categorical variables are 0
type SparseRow = Vec<(usize, f64)>;

// the design matrix. A column that has other values than 0 and 1 is centered and scaled for the accuracy of the
// computation: a coefficient is multiplied by the scale of its column to get it in the unit of the variable
struct Design {
    rows: Vec<SparseRow>,
    scales: Vec<f64>,
}

impl Design {
    fn new(sample_count: usize, terms: &[&Term]) -> Design {
        let mut rows: Vec<SparseRow> = vec![Vec::new(); sample_count];
        let mut scales = Vec::new();
        for (j, column) in terms.iter().flat_map(|t| &t.columns).enumerate() {
            let (mut mean, mut scale) = (0.0, 1.0);
            if column.values.iter().any(|v| *v != 0.0 && *v != 1.0) {
                let n = sample_count as f64;
                mean = column.values.iter().sum::<f64>() / n;
                let deviation = column.values.iter().map(|v| (v - mean).abs()).sum::<f64>() / n;
                if deviation > 0.0 {
                    scale = 1.0 / deviation;
                }
            }
            for (row, v) in rows.iter_mut().zip(&column.values) {
                let x = (v - mean) * scale;
                if x != 0.0 {
                    row.push((j, x));
                }
            }
            scales.push(scale);
        }
        Design { rows, scales }
    }
}

////////////////////////
// matrix functions
////////////////////////

// the LDL' decomposition of a symmetric matrix, of which only the lower triangle is read. A column that is a linear
// combination of the columns before it is singular: its diagonal is 0, and it is 0 in solve() and inverse()
struct Decomposition {
    // D in the diagonal, and L below it
    ld: Vec<Vec<f64>>,
}

impl Decomposition {
    fn new(mut a: Vec<Vec<f64>>) -> Decomposition {
        let n = a.len();
        // the default toler.chol of coxph.control() in R
        let tolerance = f64::EPSILON.powf(0.75) * (0..n).map(|i| a[i][i]).fold(0.0, f64::max);
        for i in 0..n {
            let pivot = a[i][i];
            // also for a NaN
            if !(pivot > tolerance) {
                (i..n).for_each(|j| a[j][i] = 0.0);
                continue;
            }
            for j in i + 1..n {
                let factor = a[j][i] / pivot;
                a[j][i] = factor;
                a[j][j] -= factor * factor * pivot;
                for k in j + 1..n {
                    a[k][j] -= factor * a[k][i];
                }
            }
        }
        Decomposition { ld: a }
    }

    fn is_singular(&self, i: usize) -> bool {
        self.ld[i][i] == 0.0
    }

    fn solve(&self, b: &[f64]) -> Vec<f64> {
        let mut x = b.to_vec();
        for i in 0..x.len() {
            for j in 0..i {
                x[i] -= x[j] * self.ld[i][j];
            }
        }
        for i in (0..x.len()).rev() {
            if self.is_singular(i) {
                x[i] = 0.0;
                continue;
            }
            x[i] /= self.ld[i][i];
            for j in i + 1..x.len() {
                x[i] -= x[j] * self.ld[j][i];
            }
        }
        x
    }

    fn inverse(&self) -> Vec<Vec<f64>> {
        let n = self.ld.len();
        let mut inverse = vec![vec![0.0; n]; n];
        for i in (0..n).filter(|i| !self.is_singular(*i)) {
            let mut unit = vec![0.0; n];
            unit[i] = 1.0;
            inverse[i] = self.solve(&unit);
        }
        inverse
    }
}

fn dot(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

///////////////////////////////////////////////////////////////////
// numbers; signif() and format_r() are the same as in survival.rs
///////////////////////////////////////////////////////////////////

fn chi_squared_pvalue(x: f64, df: usize) -> f64 {
    if df == 0 {
        return 1.0;
    }
    chi_squared_cdf(x, df as f64, false, false)
}

// a number, or "NA" when it cannot be computed
fn json_number(x: f64) -> Value {
    if x.is_finite() { json!(x) } else { json!("NA") }
}

// rounds to the given number of decimals
fn round(x: f64, decimals: usize) -> f64 {
    if !x.is_finite() {
        return x;
    }
    format!("{:.*}", decimals, x).parse().unwrap()
}

// rounds to the given number of significant digits, as signif() in R
fn signif(x: f64, digits: usize) -> f64 {
    if x == 0.0 || !x.is_finite() {
        return x;
    }
    format!("{:.*e}", digits - 1, x).parse().unwrap()
}

// a number as a string, as as.character() in R: with up to 15 significant digits, in fixed notation unless the
// scientific notation is shorter
fn format_r(x: f64) -> String {
    if x == 0.0 {
        return "0".to_string();
    }
    if !x.is_finite() {
        return if x.is_nan() {
            "NaN".to_string()
        } else if x > 0.0 {
            "Inf".to_string()
        } else {
            "-Inf".to_string()
        };
    }
    let sci = format!("{:.14e}", x);
    let (mantissa, exponent) = sci.split_once('e').unwrap();
    let exponent: i32 = exponent.parse().unwrap();
    let mantissa = mantissa.trim_end_matches('0').trim_end_matches('.');
    let ndigits = mantissa.chars().filter(|c| c.is_ascii_digit()).count() as i32;
    let sci = format!(
        "{}e{}{:02}",
        mantissa,
        if exponent < 0 { '-' } else { '+' },
        exponent.abs()
    );
    let fixed = format!("{:.*}", (ndigits - 1 - exponent).max(0) as usize, x);
    if fixed.len() <= sci.len() { fixed } else { sci }
}
