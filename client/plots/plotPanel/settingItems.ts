import type { ControlInputEntry } from '#mass/types/mass'
import type { MenuItem } from './PlotPanel'

/** The settings that a plot lists for its controls, as items of the menu of its panel. config: of the plot, with the
 * values. edit: sets settings[chartType][settingsKey] */
export function getSettingItems(
	inputs: ControlInputEntry[],
	config: any,
	edit: (chartType: string, settings: { [settingsKey: string]: any }) => unknown
): MenuItem[] {
	return inputs.filter(input => input.getDisplayStyle?.(config) != 'none').map(input => toItem(input, config, edit))
}

function toItem(input: ControlInputEntry, config: any, edit: Parameters<typeof getSettingItems>[2]): MenuItem {
	const { type, label, title, chartType, settingsKey } = input
	const value = config.settings[chartType]?.[settingsKey]
	const onChange = (v: any) => edit(chartType, { [settingsKey]: v })
	switch (type) {
		case 'number':
			return { kind: 'number', label, title, value, min: input.min, max: input.max, step: input.step, onChange }
		case 'radio':
		case 'dropdown':
			return { kind: 'choice', label, title, value, options: input.options || [], onChange }
		case 'checkbox':
			return { kind: 'checkbox', label, title, value: !!value, onChange }
		case 'color':
			return { kind: 'color', label, title, value, onChange }
		default:
			throw new Error(`the menu of a panel has no input of type '${type}'`)
	}
}
