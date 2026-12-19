"""
    This script processes DNA methylation queries of two types 
    given a HDF5 file of DNA methylation beta matrix:

        Type 1: Provided a list of sample(s) and a genomic range, returns all the beta values
                for those samples in the specified genomic range.

                For e.g.:  samples: [a, b, c, d], genomic query range: chr2:23434-3434553
                    :  output: [[0.1, 0.3, 0.5, 0.2],
                               [...,...,...,...],
                               [...,...,...,...],
                                  ...
                               [...,...,...,...]]

        Type 2: Provided a list of sample(s) and a list of CpG id(s)
                
                For e.g.:  samples: [a, b, c, d], CpG ids: [cg12323423, cg34583234,...]

    Inputs: The script parses input first via standard input (stdin) and if no stdin found
            falls back on command line arguments.

            Stdin:
                When using stdin, a json input is expected. For e.g.:
                    echo '{h:"dnaMeth.h5", s:"a,b,c", q:"cg123,cg5343"}' | python query_beta_values.py
                
            Command Line Inputs:
                1. --h : path to the HDF5 file of DNA methylation values
                2. --s : sample(s)
                       : When directly running the script, sample names are separated by commas. For e.g.: "--s a,b,c,d"
                3. --q : Either genomic range query or CpG IDs
                       : When directly running the script, CpG ids are separated by commas. For e.g.: "--q cg1232,cg54324b"

                For e.g.:
                    1) python --h dnaMeth.h5 --s 1,3,2 --q cg123,cg5343
                    2) python --h dnaMeth.h5 --s 1,3,2 --q chr17:3434-5837403

    Output: Returns a 2-D matrix of dimension n_query_sites X n_query_samples where the input query sample order is preserved.
          : For genomic range query, n_query_sites will depend on the input query genomic range and if any values are present
            for the input range in the HDF5 file.

          Note: If the returned matrix has -1.0 for some samples, it means no methylation values were available for those samples.
"""

import h5py
import numpy as np
import os, re
import argparse
import json, sys

class Query:
    def __init__(self, input_hdf5_file):
        self.h5file = input_hdf5_file

    @staticmethod
    def parse_genomic(query_string):
        """Parse genomic range query: chr17:100-200 or chr17:100"""
        pattern = r'^(chr(?:[1-9]|1[0-9]|2[0-2])|chrX|chrY|chrM):(\d+)(?:-(\d+))?$'
        match = re.match(pattern, query_string, re.IGNORECASE)

        if not match:
            raise ValueError(
                f"Invalid genomic range format: '{query_string}'. "
                f"Expected format: chr17:100-200 or chr17:100"
            )
        chrom = match.group(1)
        start = int(match.group(2))
        end = int(match.group(3)) if match.group(3) else start

        if start > end:
            raise ValueError(f"Start position ({start}) > end position ({end})")
        return {
            'type': 'genomic',
            'chrom': chrom,
            'start': start,
            'end': end
        }

    @staticmethod
    def parse_cpg(query_string):
        """Parse CpG query: cg12345,cg67890"""
        cpg_ids = [cpg.strip() for cpg in query_string.split(',')]

        # Validate CpG ID format (cg followed by digits)
        cpg_pattern = r'^cg\d+$'
        invalid = [cpg for cpg in cpg_ids if not re.match(cpg_pattern, cpg)]
        if invalid:
            raise ValueError(
                f"Invalid CpG ID(s): {invalid}. "
                f"Expected format: cg12345"
            )
        return {
            'type': 'cpg',
            'cpg_ids': cpg_ids
        }

    @staticmethod
    def auto_detect(query_string):
        """Auto-detect query type whether it is CpG-based or genomic range based and parse"""
        # Try genomic format first
        if ':' in query_string:
            try:
                return Query.parse_genomic(query_string)
            except ValueError:
                pass

        # Try CpG format
        if query_string.startswith('cg'):
            try:
                return Query.parse_cpg(query_string)
            except ValueError:
                pass

        raise ValueError(
            f"Could not parse query: '{query_string}'. "
            f"Expected formats:\n"
            f"  - Genomic: chr17:100-200 or chr17:100\n"
            f"  - CpG: cg12345,cg67890 or cg12345"
        )

    def group_by_chunks(self, chunk_ids):
        """
            chun_ids contains a sorted list of chunk_ids.
            Returns a list of lists where the sublists contain group boundaries
        """
        arr = np.array(chunk_ids)
        diff = np.diff(arr)
        split_indices = np.where(diff != 0)[0] + 1
        return split_indices

    def resolve_cpg(self, query_cpg_ids, probe_to_row):
        row_indices = []
        # mark which CpGs are missing in HDF5
        missing_mask = [] 
        for c in query_cpg_ids:
            if c in probe_to_row:
                row_indices.append(probe_to_row[c])
                missing_mask.append(False)
            else:
                row_indices.append(-1)  # placeholder
                missing_mask.append(True)
        return np.array(row_indices), np.array(missing_mask)

    def process_cpg_queries(self, query_samples, query_cpg_ids, verbose=False):
        try:
            h5 = h5py.File(self.h5file, "r")
        except Exception as e:
            raise Exception(f"Failed to open HDF5 file: {e}")

        with h5:
            names = h5["meta/samples/names"].asstr()[:] #so that correctly decodes as string
            cols  = h5["meta/samples/col_idx"][:]
            sample_to_col = dict(zip(names, cols))

            probes = h5["meta/probe/probeID"].asstr()[:] #so that correctly decodes as string
            rows  = h5["meta/probe/row_idx"][:]
            probe_to_row = dict(zip(probes, rows))

            if verbose:
                print("######### In the H5 file provided ###########")
                print(f"Total # of samples: {len(names)}")
                print(f"Total # of CpG sites in {self.h5file}: {len(probes)}")
                print()

            row_idx, missing_row_mask = self.resolve_cpg(query_cpg_ids, probe_to_row)
            col_idx, missing_col_mask = self.resolve_samples(query_samples, sample_to_col)

            # preserve query CpG order 
            row_order = sorted(range(len(row_idx)), key=lambda i: (row_idx[i] if not missing_row_mask[i] else np.inf))

            # define dset and get row chunk
            dset = h5["beta/values"]
            row_chunk = dset.chunks[0]

            # Separate valid rows
            valid_positions = [i for i in row_order if not missing_row_mask[i]]

            # sort the row indices and get chunk ids for the query rows
            sorted_row_idx = np.array([row_idx[i] for i in valid_positions], dtype=int)

            # Allocate result array
            result = np.full((len(row_idx), len(col_idx)), np.nan, dtype='float32')
            valid_cols = col_idx[~missing_col_mask]

            if len(valid_positions) > 0 and len(valid_cols) > 0:
                ## More efficient blocking method ###
                chunk_ids = sorted_row_idx // row_chunk
                split_indices = self.group_by_chunks(chunk_ids)
                groups = np.split(sorted_row_idx, split_indices)

                # process one chunk group at a time
                start = 0
                for gp in groups:
                    if len(gp) == 0:
                        continue
                    end = start + len(gp)
                    block_data = dset[gp, :]
                    result[start:end, ~missing_col_mask] = block_data[:, valid_cols]
                    start = end
                ### Efficient blocking method end ###
                # restore original CpG order
                inverse_row = [0] * len(row_order)
                for i, j in enumerate(row_order):
                    inverse_row[j] = i
                query_beta = result[inverse_row,:]
        return query_beta

    def get_row_ranges_for_chrom(self, query_chrom, all_chromosomes, num_sites_pref_sum):
        """
           Find row range [start, end) in the beta matrix for query_chrom
        """
        q_idx = all_chromosomes.index(query_chrom)
        prev_idx = q_idx - 1 if q_idx > 0  else None
        row_start = num_sites_pref_sum[prev_idx + 1] if prev_idx is not None else 0
        row_end = num_sites_pref_sum[q_idx + 1] 
        return row_start, row_end


    def resolve_samples(self, query_samples, sample_to_col):
        col_indices = []
        # mark which samples are missing in HDF5
        missing_mask = [] 
        for s in query_samples:
            if s in sample_to_col:
                col_indices.append(sample_to_col[s])
                missing_mask.append(False)
            else:
                col_indices.append(-1)  # placeholder
                missing_mask.append(True)
        return np.array(col_indices), np.array(missing_mask)

    def process_genomic_queries(self, query_samples, query_chrom, query_start, query_end, verbose=False, with_depth=False):
        """
            Returns the sites x samples beta matrix. With with_depth=True, returns
            (beta, depth, positions, min_depth, has_depth): depth is read depth per site and sample
            (0 where beta is missing; 1 per present value when the file has no depth),
            min_depth is the pooled-depth floor that suits the file, and has_depth is whether the
            file has read depths, as one of sequencing has and one of an array has not.
        """
        assert os.path.exists(self.h5file)
        try:
            h5 = h5py.File(self.h5file, "r")
        except Exception as e:
            raise Exception(f"Failed to open HDF5 file: {e}")

        with h5:
            names = h5["meta/samples/names"].asstr()[:] #so that correctly decodes as string
            # a per-chromosome shard (build_cpg_matrix.py) stores samples in column order and has no col_idx
            cols  = h5["meta/samples/col_idx"][:] if "meta/samples/col_idx" in h5 else np.arange(len(names))
            start_pos = h5["meta/start"][:]

            num_sites_per_chrom = json.loads(h5.attrs['chrom_lengths'])
            # check if query_chrom doesn't exist
            if query_chrom not in num_sites_per_chrom:
                raise KeyError(f"{query_chrom} not found in HDF5 file.")

            # Find rows that correspond to the query chromosome
            all_chromosomes = list(num_sites_per_chrom.keys())
            num_sites_pref_sum =  [0]*(len(all_chromosomes) + 1)
            for idx, chrom in enumerate(all_chromosomes):
                num_sites_pref_sum[idx + 1] = num_sites_pref_sum[idx] + num_sites_per_chrom[chrom]

            row_start, row_end = self.get_row_ranges_for_chrom(query_chrom, all_chromosomes, num_sites_pref_sum)
            target_start_pos = start_pos[row_start: row_end]

            # Find the genomic range in HDF5 that is in the query range
            left  = np.searchsorted(target_start_pos, query_start, "left") # uses binary search
            right = np.searchsorted(target_start_pos, query_end, "right") # uses binary search #exclusive end

            # For single point query, the genomic position must exist in the data
            if query_start == query_end:
                if left >= num_sites_per_chrom[query_chrom] or query_start < target_start_pos[left]:
                    raise ValueError(f"{query_chrom}:{query_start} is not within the genomic bounds [{target_start_pos[0]}, {target_start_pos[-1]}] !")
                if query_start != target_start_pos[left]:
                    raise ValueError(f"No DNA methylation data for {query_chrom}:{query_start} !!!")
            else:
                # out-of-boundary case
                # left boundary
                if left >= num_sites_per_chrom[query_chrom]:
                   raise ValueError(f"{query_chrom}:{query_start} is not within the genomic bounds [{target_start_pos[0]}, {target_start_pos[-1]}] !")

                # right boundary
                if right <= 0: 
                    raise ValueError(f"{query_chrom}:{query_end} is not within the genomic bounds [{target_start_pos[0]}, {target_start_pos[-1]}] !")
                if left >= right:
                    raise ValueError(f"No DNA methylation data for the provided range {query_chrom}:[{query_start}, {query_end}] !!!")


            if verbose:
                print("######### In the H5 file provided ###########")
                print(f"Total # of samples: {len(names)}")
                print(f"Total # of sites in {query_chrom}: {len(target_start_pos)}")
                print(f"Genomic range: [{target_start_pos[0]}, {target_start_pos[-1]}]")
                print()
                print("######### Processing Queries ###########")
                print(f"Finding beta values in genomic range: [{target_start_pos[left]}, {target_start_pos[right-1]}]")
                print(f"# of beta values in the genomic range: {right - left}")
                print()
                print("####################")

            # Allocate result array
            n_rows = right - left
            n_cols = len(query_samples)
            default_fill_value = np.nan
            query_beta = np.full((n_rows, n_cols), default_fill_value, dtype='float32')

            sample_to_col = dict(zip(names, cols))
            col_idx, missing_mask = self.resolve_samples(query_samples, sample_to_col)

            # Extract only samples in the HDF5 
            valid_cols = col_idx[~missing_mask]

            dset = h5["/beta/values"]
            if len(valid_cols) > 0 and n_rows > 0:
                # left/right are local indices within the chromosome slice;
                # offset by row_start to get absolute dataset row positions
                abs_left = row_start + left
                abs_right = row_start + right
                tmp_block = dset[abs_left:abs_right, :]
                query_beta[:, ~missing_mask] = tmp_block[:, valid_cols]
            if not with_depth:
                return query_beta
            has_depth = "depth/values" in h5
            query_depth = np.zeros((n_rows, n_cols), dtype='float64')
            if len(valid_cols) > 0 and n_rows > 0:
                query_depth[:, ~missing_mask] = h5["depth/values"][abs_left:abs_right, :][:, valid_cols] if has_depth else 1
            # a site masked in beta (e.g. low coverage) must not add reads
            query_depth[np.isnan(query_beta)] = 0
            return query_beta, query_depth, target_start_pos[left:right], (MIN_DEPTH if has_depth else 1), has_depth

MIN_DEPTH = 5  # pooled reads per bin and sample below which a bin value is withheld

def bin_by_cpg(beta, depth, pos, nbins, min_depth):
    """
        The sites with a value in at least one of the samples, as columns: each site by itself
        when there are no more than nbins of them, else nbins runs of equal site count.
        A site without a value in any of the samples is left out. A file can list many of them,
        e.g. an array file with the probes of a later array version that these samples were not
        run on: cut into bins with the others, they would leave most bins without a value.
        Each bin value per sample is pooled methylated reads over pooled reads
        (sum(beta*depth) / sum(depth)), or None when pooled depth < min_depth; without read depths
        that is the mean of the sample's values. start/stop are the first/last site of the bin,
        and nCpg the number of its sites.
    """
    with_value = depth.sum(axis=1) > 0
    beta, depth, pos = beta[with_value], depth[with_value], pos[with_value]
    n = len(pos)
    if n == 0:
        return []
    cuts = np.linspace(0, n, min(nbins, n) + 1).astype(int)
    meth = np.nan_to_num(beta) * depth
    bins = []
    for i, j in zip(cuts[:-1], cuts[1:]):
        d = depth[i:j].sum(axis=0)
        v = np.full(d.shape, np.nan)
        np.divide(meth[i:j].sum(axis=0), d, out=v, where=d >= min_depth)
        bins.append({'start': int(pos[i]), 'stop': int(pos[j - 1]), 'nCpg': int(j - i), 'beta': nan_to_none(v.tolist())})
    return bins

def nan_to_none(obj):
    """ Convert np.nan in returned beta matrix to null values for NodeJS compatiblity """
    import math
    if isinstance(obj, float) and math.isnan(obj):
        return None
    if isinstance(obj, list):
        return [nan_to_none(x) for x in obj]
    return obj

def main(hdf_file, query_samples, query_string, verbose=False, nbins=None):
    if not os.path.exists(hdf_file):
        raise FileNotFoundError(f"HDF5 file not found: {hdf_file}")
    #print(json.dumps({"status": "error", "type": "Exception", "message": str(e)}), file=sys.stderr)
        #sys.exit(1)

    query_samples_list = query_samples.strip().split(',')
    q = Query(hdf_file)
    query_info = q.auto_detect(query_string)

    # Process based on query type
    if query_info['type'] == 'genomic':
        #print(f"Processing genomic query:")
        #print(f"  Chromosome: {query_info['chrom']}")
        #print(f"  Range: {query_info['start']}-{query_info['end']}")
        q_chrom = query_info['chrom']
        q_start = query_info['start']
        q_end = query_info['end']
        if nbins:
            beta, depth, pos, min_depth, has_depth = q.process_genomic_queries(query_samples_list, q_chrom, q_start, q_end, verbose, with_depth=True)
            print(json.dumps({'bins': bin_by_cpg(beta, depth, pos, int(nbins), min_depth), 'hasDepth': bool(has_depth)}))
            return
        # Call your genomic query function
        betavals = q.process_genomic_queries(query_samples_list, q_chrom,q_start, q_end, verbose)
        # Convert numpy array to list for JSON serialization
        clean_result = nan_to_none(betavals.tolist())
        print(json.dumps(clean_result))

    elif query_info['type'] == 'cpg':
        #print(f"Processing CpG query:")
        #print(f"  CpG IDs(first 5): {query_info['cpg_ids'][:5]}")
        #print(f"  Count: {len(query_info['cpg_ids'])}")

        # Call your CpG query function
        betavals = q.process_cpg_queries(query_samples_list, query_info['cpg_ids'], verbose)
        # Convert numpy array to list for JSON serialization
        clean_result = nan_to_none(betavals.tolist())
        print(json.dumps(clean_result))


def parse_stdin():
    """Read JSON input from stdin"""
    if sys.stdin.isatty():
        return None  # no piped input
    data = sys.stdin.read().strip()
    if not data:
        return None

    try:
        inp = json.loads(data)
    except json.JSONDecodeError as e:
        print(f"Error parsing JSON input: {e}", file=sys.stderr)
        sys.exit(1)

    return (
        inp.get("h"),
        inp.get("s"),
        inp.get("q"),
        inp.get("v", False),
        inp.get("bins"),
    )


def parse_cli_args():
    parser = argparse.ArgumentParser(
                description=(
                "Query DNA methylation beta values from an HDF5 file.\n\n"
                "Provide --h, --s, and --q.\n"),
                epilog=(
                "Examples:\n"
                "  Query genomic range:\n"
                "    python script.py --h data.h5 --s Sample1 --q chr1:100000-200000\n\n"
                "  Query CpG IDs:\n"
                "    python script.py --h data.h5 --s Sample1,Sample2 --q cg00000029,cg00000108"
            ),
                formatter_class=argparse.ArgumentDefaultsHelpFormatter
            )
    parser.add_argument("--h", required=True, metavar="HDF5_File", help="path to HDF5 file of DNA methylation beta values")
    parser.add_argument("--s", metavar="SAMPLES", help="query sample(s)")
    parser.add_argument("--q", metavar="QUERY", help="genomic query range or CpG IDs")
    parser.add_argument("--v", action="store_true", help="enable verbose details output")
    args = parser.parse_args()
    return args.h, args.s, args.q, args.v, None

def get_inputs():
    """Unified input handler (stdin JSON OR CLI)."""
    stdin_args = parse_stdin()
    if stdin_args is not None:
        return stdin_args
    return parse_cli_args()

def require_query_inputs(hdf_file, query_samples, query_string):
    """Validate that the required query inputs are present."""
    if not hdf_file :
        print("Error: --h (HDF5 file) is required.", file=sys.stderr)
        sys.exit(1)
    if not os.path.exists(hdf_file):
        print(f"Error: {hdf_file}: HDF5 file not found!", file=sys.stderr)
        sys.exit(1)
    if not query_samples and not query_string:
        print("Error: --s (samples)  and --q (query string) is required for query mode.", file=sys.stderr)
        sys.exit(1)
    if not query_samples:
        print("Error: --s (samples) is required for query mode.", file=sys.stderr)
        sys.exit(1)
    if not query_string:
        print("Error: --q (query string) is required for query mode.", file=sys.stderr)
        sys.exit(1)

if __name__ == "__main__":
    hdf_file, query_samples, query_string, verbose, nbins = get_inputs()
    require_query_inputs(hdf_file, query_samples, query_string)
    main(hdf_file, query_samples, query_string, verbose, nbins)
