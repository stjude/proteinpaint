#!/usr/bin/env python3
"""
Two-group test of the rows of an HDF5 matrix of ligand-receptor (cell-cell communication) values (rows:
features named source|target|feature, columns: samples; datasets 'matrix', 'item', 'samples' as read by
readHDF5.py). A value is a number, 0 when the feature is not significant in the sample, or missing (NaN) when
either cell group was not analysed in the sample.

Each row is tested with the Wilcoxon rank-sum test (Mann-Whitney U, two-sided, normal approximation with tie
and continuity correction) on the values of the two groups, without the missing values. A row is tested when:
- each group has at least min_group_values values
- the value is above 0 in at least min_detected samples of the two groups together
- the values are not all equal
The p-values of the tested rows are adjusted by Benjamini-Hochberg.

input (stdin JSON):
	hdf5_file: path
	group1: sample names of the reference group
	group2: sample names of the group compared to it
	items?: row names to test; all rows when absent
	min_detected: see above
	min_group_values: see above
output (stdout JSON):
	items: names of the tested rows, in the order of the arrays below
	n1, n2: number of values of each group
	mean1, mean2: mean value of each group
	detected1, detected2: fraction of the values of each group above 0
	delta_mean: mean2 - mean1
	fold_change: log2((mean2 + pseudocount) / (mean1 + pseudocount))
	original_p_value, adjusted_p_value
	pseudocount: the smallest value above 0 of the matrix, so that a row with a mean of 0 in one group has a
		fold change
	skipped: {reason: number of rows not tested}
	or {status: 'error', message}

{selftest: true} as input runs the script on a small matrix that it writes to a temporary file, and gives
{selftest: 'ok'} or {selftest: 'failed', error}.
"""
import json
import os
import sys
import tempfile
import warnings

import h5py
import numpy as np
from scipy import stats

# reasons a row is not tested, in the order they are checked
FEW_VALUES = "too few samples with both cell groups"
FEW_DETECTED = "detected in too few samples"
NO_VARIATION = "same value in all samples"


def _decode(arr) -> list:
	return [x.decode() if isinstance(x, bytes) else str(x) for x in arr]


def _columns(names: list, col: dict, group: str) -> list:
	missing = [s for s in names if s not in col]
	if missing:
		raise ValueError(f"{len(missing)} samples of {group} are not in the file, e.g. {missing[0]}")
	if len(set(names)) != len(names):
		raise ValueError(f"{group} lists a sample more than once")
	return [col[s] for s in names]


def _floats(a: np.ndarray) -> list:
	return [float(v) for v in a]


def diff_lr(q: dict) -> dict:
	min_detected = int(q["min_detected"])
	min_group_values = int(q["min_group_values"])
	with h5py.File(q["hdf5_file"], "r") as f:
		samples = _decode(f["samples"][...])
		names = _decode(f["item"][...])
		matrix = f["matrix"][...].astype(np.float64)
	col = {s: i for i, s in enumerate(samples)}
	cols1 = _columns(q["group1"], col, "group1")
	cols2 = _columns(q["group2"], col, "group2")
	if set(cols1) & set(cols2):
		raise ValueError("a sample is in both groups")

	matrix[~np.isfinite(matrix)] = np.nan
	positive = matrix[matrix > 0]
	if not positive.size:
		raise ValueError("the matrix has no value above 0")
	pseudocount = float(positive.min())

	if q.get("items") is None:
		rows = np.arange(len(names))
	else:
		row = {n: i for i, n in enumerate(names)}
		unknown = [n for n in q["items"] if n not in row]
		if unknown:
			raise ValueError(f"{len(unknown)} items are not in the file, e.g. {unknown[0]}")
		rows = np.array([row[n] for n in q["items"]], dtype=int)

	x1 = matrix[np.ix_(rows, cols1)]
	x2 = matrix[np.ix_(rows, cols2)]
	n1 = np.sum(~np.isnan(x1), axis=1)
	n2 = np.sum(~np.isnan(x2), axis=1)
	detected1 = np.sum(x1 > 0, axis=1)
	detected2 = np.sum(x2 > 0, axis=1)
	both = np.concatenate([x1, x2], axis=1)
	# a row missing in every sample has no minimum or maximum: NaN without numpy's warning, which
	# run_python() would take as a failure
	with warnings.catch_warnings():
		warnings.simplefilter("ignore", RuntimeWarning)
		varies = np.nanmax(both, axis=1) > np.nanmin(both, axis=1)

	few_values = (n1 < min_group_values) | (n2 < min_group_values)
	few_detected = ~few_values & (detected1 + detected2 < min_detected)
	no_variation = ~few_values & ~few_detected & ~varies
	keep = ~few_values & ~few_detected & ~no_variation
	skipped = {
		reason: int(mask.sum())
		for reason, mask in ((FEW_VALUES, few_values), (FEW_DETECTED, few_detected), (NO_VARIATION, no_variation))
		if mask.any()
	}

	x1, x2, n1, n2 = x1[keep], x2[keep], n1[keep], n2[keep]
	out = {"items": [names[i] for i in rows[keep]], "pseudocount": pseudocount, "skipped": skipped}
	if not out["items"]:
		for k in ("n1", "n2", "mean1", "mean2", "detected1", "detected2", "delta_mean", "fold_change"):
			out[k] = []
		out["original_p_value"] = out["adjusted_p_value"] = []
		return out

	p = stats.mannwhitneyu(x1, x2, axis=1, nan_policy="omit", alternative="two-sided", method="asymptotic").pvalue
	mean1 = np.nanmean(x1, axis=1)
	mean2 = np.nanmean(x2, axis=1)
	out.update(
		n1=[int(v) for v in n1],
		n2=[int(v) for v in n2],
		mean1=_floats(mean1),
		mean2=_floats(mean2),
		detected1=_floats(detected1[keep] / n1),
		detected2=_floats(detected2[keep] / n2),
		delta_mean=_floats(mean2 - mean1),
		fold_change=_floats(np.log2((mean2 + pseudocount) / (mean1 + pseudocount))),
		original_p_value=_floats(p),
		adjusted_p_value=_floats(stats.false_discovery_control(p, method="bh")),
	)
	return out


def selftest() -> dict:
	"""runs diff_lr() on a matrix of 6 rows and 10 samples, 5 per group, and checks every output"""
	nan = float("nan")
	rows = {
		# separated groups, absent from group 1
		"A|B|up": [0, 0, 0, 0, 0, 2, 3, 4, 5, 6],
		# missing in 2 samples of group 1 and 1 of group 2
		"A|C|missing": [nan, 1, 2, 3, nan, 4, 5, nan, 0.25, 7],
		"B|A|same": [1, 2, 3, 4, 5, 1, 2, 3, 4, 5],
		"B|C|fewValues": [nan, nan, nan, 1, 2, 3, 4, 5, 6, 7],
		"C|A|fewDetected": [0, 0, 0, 0, 0, 0, 0, 0, 0, 9],
		"C|B|constant": [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
	}
	samples = [f"s{i}" for i in range(1, 11)]
	with tempfile.TemporaryDirectory() as tmp:
		file = os.path.join(tmp, "lr.h5")
		with h5py.File(file, "w") as f:
			f.create_dataset("item", data=np.array(list(rows), dtype="S"))
			f.create_dataset("samples", data=np.array(samples, dtype="S"))
			f.create_dataset("matrix", data=np.array(list(rows.values()), dtype=np.float32))
		q = {"hdf5_file": file, "group1": samples[:5], "group2": samples[5:], "min_detected": 2, "min_group_values": 3}
		out = diff_lr(q)
		# the samples and rows in another order give the same values, in the order of the items
		q2 = {**q, "group1": samples[4::-1], "group2": samples[:4:-1], "items": ["B|A|same", "A|B|up"]}
		out2 = diff_lr(q2)
		errors = {}
		for name, change in (
			("unknown sample", {"group1": ["s1", "s2", "x"]}),
			("sample in both groups", {"group2": samples[4:]}),
			("unknown item", {"items": ["A|B|nope"]}),
		):
			try:
				diff_lr({**q, **change})
				errors[name] = "no error"
			except ValueError as e:
				errors[name] = str(e)

	def close(a, b):
		return abs(a - b) < 1e-9

	def rank_sum_p(a, b):
		return float(stats.mannwhitneyu(a, b, alternative="two-sided", method="asymptotic").pvalue)

	assert out["items"] == ["A|B|up", "A|C|missing", "B|A|same"], out["items"]
	assert out["skipped"] == {FEW_VALUES: 1, FEW_DETECTED: 1, NO_VARIATION: 1}, out["skipped"]
	assert close(out["pseudocount"], 0.25), out["pseudocount"]
	assert out["n1"] == [5, 3, 5] and out["n2"] == [5, 4, 5], (out["n1"], out["n2"])
	assert all(close(a, b) for a, b in zip(out["mean1"], [0, 2, 3])), out["mean1"]
	assert all(close(a, b) for a, b in zip(out["mean2"], [4, 4.0625, 3])), out["mean2"]
	assert all(close(a, b) for a, b in zip(out["detected1"], [0, 1, 1])), out["detected1"]
	assert all(close(a, b) for a, b in zip(out["detected2"], [1, 1, 1])), out["detected2"]
	assert all(close(a, b) for a, b in zip(out["delta_mean"], [4, 2.0625, 0])), out["delta_mean"]
	# log2((mean2 + 0.25) / (mean1 + 0.25))
	expected_fc = [np.log2(4.25 / 0.25), np.log2(4.3125 / 2.25), 0]
	assert all(close(a, b) for a, b in zip(out["fold_change"], expected_fc)), out["fold_change"]
	# each row as its own test on its values without the missing ones
	expected_p = [
		rank_sum_p([0, 0, 0, 0, 0], [2, 3, 4, 5, 6]),
		rank_sum_p([1, 2, 3], [4, 5, 0.25, 7]),
		rank_sum_p([1, 2, 3, 4, 5], [1, 2, 3, 4, 5]),
	]
	assert all(close(a, b) for a, b in zip(out["original_p_value"], expected_p)), out["original_p_value"]
	assert expected_p[0] < expected_p[1] < expected_p[2] == 1, expected_p
	# Benjamini-Hochberg of 3 sorted p-values: p * 3 / rank, not above the next one
	expected_adj = [min(expected_p[0] * 3, expected_p[1] * 1.5, 1), min(expected_p[1] * 1.5, 1), 1]
	assert all(close(a, b) for a, b in zip(out["adjusted_p_value"], expected_adj)), out["adjusted_p_value"]

	assert out2["items"] == ["B|A|same", "A|B|up"], out2["items"]
	assert close(out2["mean2"][1], 4) and close(out2["original_p_value"][1], expected_p[0]), out2
	# of 2 tested rows
	assert close(out2["adjusted_p_value"][1], min(expected_p[0] * 2, 1)), out2["adjusted_p_value"]
	assert "not in the file" in errors["unknown sample"], errors
	assert "both groups" in errors["sample in both groups"], errors
	assert "not in the file" in errors["unknown item"], errors
	return {"selftest": "ok"}


def main() -> int:
	try:
		q = json.loads(sys.stdin.read())
		if q.get("selftest"):
			try:
				out = selftest()
			except AssertionError as e:
				out = {"selftest": "failed", "error": f"assertion failed: {e}"}
		else:
			out = diff_lr(q)
	except Exception as e:
		out = {"status": "error", "message": str(e)}
	sys.stdout.write(json.dumps(out))
	return 0


if __name__ == "__main__":
	raise SystemExit(main())
