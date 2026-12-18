import {
	getBtnLabel_dict,
	getBtnLabel_regression,
	getBtnLabel_sampleScatter,
	getChartBtnTestId
} from '../../mass/charts.ts'

/*
A step may point at a chart button that the dataset names, with the target `chart-btn:<chartType>`, such as
`chart-btn:dictionary`, in place of a data-testid. The testid of a button is made from its label, and the label is chosen
by the dataset, so it is found when the step starts, from the app, the way the Charts tab does: with the label functions
of mass/charts.ts, and the name that the dataset gives in termdbConfig.renamedChartTypes.
*/

export const chartButtonPrefix = 'chart-btn:'

/** the label of the button of a chart type, for the chart types whose label depends on the dataset */
const labelOfChartType = {
	dictionary: getBtnLabel_dict,
	regression: getBtnLabel_regression,
	sampleScatter: getBtnLabel_sampleScatter
}

/** the target as it is, or the data-testid of the chart button that it names */
export function resolveTarget(target: string, appState: any): string {
	if (!target.startsWith(chartButtonPrefix)) return target
	const chartType = target.slice(chartButtonPrefix.length)
	// own keys only, so that a name such as 'constructor' is not a chart type
	if (!Object.prototype.hasOwnProperty.call(labelOfChartType, chartType)) {
		throw new Error(
			`'${chartType}' is not a chart button that a step can point at, the names are ${Object.keys(
				labelOfChartType
			).join(', ')}`
		)
	}
	const label = appState.termdbConfig.renamedChartTypes?.[chartType] || labelOfChartType[chartType](appState)
	return getChartBtnTestId(label)
}
