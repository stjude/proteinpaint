import matplotlib.pyplot as plt
import matplotlib.colors as mcolors
import numpy as np
import sys
import io
import json

from brainImagingSlice import read_slice, orient_slice, edge_labels, right_side


# read input data from stdin
try:
	# Read raw input from stdin
	input_data = sys.stdin.read()

	# Check if input is empty
	if not input_data.strip():
		print("Error: No input provided", file=sys.stderr)
		sys.exit(1)
	# Parse the input as JSON
	parsed_data = json.loads(input_data)

	# Check if parsed_data is a dictionary
	if not isinstance(parsed_data,dict):
		print("Error: Input JSON must be an object (dictionary)", file=sys.stderr)
		sys.exit(1)

	# Assign variables
	try:
		templateFile = parsed_data["refFile"]
		plane = parsed_data["plane"]
		index = parsed_data["index"]
		sampleFiles = json.loads(parsed_data["filesByCat"])
		# opacity of a layer of a color-by category, at the bottom and at the top of its color scale
		layerOpacity = parsed_data["layerOpacity"]
		# optional: the right half of the template is not drawn, for a picture with the tumors mirrored to the left
		hideRight = parsed_data.get("hideRight", False)
	except KeyError as e:
		print(f"Error: Missing required key in JSON - {str(e)}", file=sys.stderr)
		sys.exit(1)
	# type checking or validation
	if not isinstance(index, int):
		print("Error: 'index' must be an integer", file=sys.stderr)
		sys.exit(1)
	if not isinstance(sampleFiles, dict):
		print("Error: 'filesByCat' must be an object (dictionary)", file=sys.stderr)
		sys.exit(1)
except json.JSONDecodeError as e:
	# Handle invalid JSON
	print(f"Error: Invalid JSON format - {str(e)}", file=sys.stderr)
	sys.exit(1)
except Exception as e:
	# Catch any other unexpected errors
	print(f"Error: An unexpected error occurred - {str(e)}", file=sys.stderr)
	sys.exit(1)

if(plane != 'L' and plane != 'F' and plane != 'T'):
	print('Invalid plane', file=sys.stderr)
	sys.exit(1)

# the slice of the template; only the requested slice of each file is read
fig, ax = plt.subplots(1, 1)
template = read_slice(templateFile, plane, index)
if hideRight:
	template = np.where(right_side(templateFile, plane, index), 0, template)
ax.imshow(orient_slice(template, plane), 'gray', filternorm=False, vmin=0, vmax=100)
ax.axis('off')

for key, value in sampleFiles.items():
	if(len(value["samples"]) == 0) :
		continue
	# the masks to draw mirrored across the midline
	mirrored = set(value.get("mirrored", []))
	# Sum the slice of the sample masks, one file at a time
	label = None
	for file_path in value["samples"]:
		data = read_slice(file_path, plane, index, file_path in mirrored)
		label = data if label is None else label + data

	label = np.ma.masked_where(label == 0, label) # Mask where no sample has tumor
	label = orient_slice(label, plane)

	# the number of overlapping samples that gets the full color of this category
	scaleMax = value['scaleMax']
	if not isinstance(scaleMax, int) or scaleMax < 1:
		print("Error: 'scaleMax' of a category must be a positive integer", file=sys.stderr)
		sys.exit(1)
	color = value['color']
	if key == 'default':
		# not colored by a term: one layer, from white to the color
		cmap = mcolors.LinearSegmentedColormap.from_list('my_cmap', ['white', color])
		ax.imshow(label, cmap, alpha=0.6, filternorm=False, vmin=0, vmax=scaleMax)
	else:
		# one layer per category of the color-by term: from a see-through to a solid layer of the color, so
		# that each layer keeps its hue and does not cover the layers under it with white
		rgb = mcolors.to_rgb(color)
		cmap = mcolors.LinearSegmentedColormap.from_list('my_cmap', [(*rgb, layerOpacity[0]), (*rgb, layerOpacity[1])])
		ax.imshow(label, cmap, filternorm=False, vmin=0, vmax=scaleMax)

# the anatomical direction at the edges: both R (right) and L (left), which cannot be told from the image,
# and of the other two axes only A (anterior) and S (superior), since the opposite edge follows from them
edges = ((0.02, 0.5, 'left', 'center'), (0.98, 0.5, 'right', 'center'), (0.5, 0.98, 'center', 'top'), (0.5, 0.02, 'center', 'bottom'))
for (x, y, ha, va), text in zip(edges, edge_labels(templateFile, plane)):
	if text in ('R', 'L', 'A', 'S'):
		ax.text(x, y, text, transform=ax.transAxes, ha=ha, va=va, color='white', fontsize=10)

# Output the image data to stdout
buf = io.BytesIO()
plt.savefig(buf, format='png', bbox_inches='tight', facecolor='k')
buf.seek(0)
sys.stdout.buffer.write(buf.getvalue())
plt.close()