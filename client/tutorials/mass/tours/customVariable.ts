import type { TutorialEntry } from '#types'

/** Makes a custom variable from groups of samples, by guiding the user through the Groups tab, adding a group,
 * creating the variable, and summarizing it in a plot. The variable is then available in every chart */
export const customVariableTour: TutorialEntry = {
	id: 'customVariable',
	title: 'Create a custom variable from groups',
	subtitle: 'Group samples, create a new variable, then compare the groups in summary plot',
	steps: [
		{
			id: 'intro',
			type: 'info',
			title: 'A variable from groups',
			text: 'A group is a set of samples that share a value, such as one sex or an age range. A variable made from groups can be used in any chart, to compare the groups. This tour makes a group, creates a variable from it, and summarizes the variable in a plot.'
		},
		{
			id: 'groups-tab',
			type: 'highlight',
			// the tab is a cell in each of three rows of a table
			target: ['sjpp-nav-tab-col-GROUPS', 'sjpp-nav-tab-groups-mid', 'sjpp-nav-tab-groups-btm'],
			title: '1. Groups',
			text: 'Groups are made in the <b>Groups</b> tab. Click it.',
			advanceOn: 'click'
		},
		{
			id: 'add-group',
			type: 'highlight',
			target: 'sjpp-new-filter-btn',
			title: '2. Add a group',
			text: 'Click <b>Add group</b>.',
			advanceOn: 'click'
		},
		{
			id: 'define-group',
			type: 'highlight',
			target: 'sjpp-filter-menu',
			title: '3. Define the group',
			text: 'Pick a variable, choose the values that the group has, and apply. The next step opens when the group is made.',
			// the popover is beside the menu, since the user works in the menu
			side: 'right',
			advanceOn: { visible: 'sjpp-groups-table' }
		},
		{
			id: 'groups-table',
			type: 'highlight',
			target: 'sjpp-groups-table',
			title: '4. Your groups',
			text: 'Each row is a group, with its number of samples. Click a name to rename it. To compare groups, add more with <b>Add group</b>: the checked groups make the variable, a value for each group.',
			advanceOn: 'next'
		},
		{
			id: 'name',
			type: 'highlight',
			target: 'sjpp-new-variable-name',
			title: '5. Name the variable',
			text: 'The variable is named after the groups. Change the name if you like.',
			advanceOn: 'next'
		},
		{
			id: 'create',
			type: 'highlight',
			target: 'sjpp-create-new-variable-btn',
			title: '6. Create the variable',
			text: 'Click <b>Create variable</b>.',
			advanceOn: 'click'
		},
		// the variable is made after the number of samples of each group is counted
		{ id: 'wait-for-variable', type: 'waitFor', target: 'sjpp-custom-term-btn', timeoutMs: 30000 },
		{
			id: 'open-variable',
			type: 'highlight',
			target: 'sjpp-custom-terms',
			title: '7. Use the variable',
			text: 'The variable is listed here, and is in the list of variables of every chart. Click it to see what you can do with it.',
			// the menu of the variable opens under it. Its options are drawn after the counts of the samples arrive, which can
			// take longer than the next step waits for its target, so this step waits for the option that the next one needs
			side: 'top',
			advanceOn: { visible: 'sjpp-summarize-option' }
		},
		{
			id: 'summarize',
			type: 'highlight',
			target: 'sjpp-summarize-option',
			title: 'Summarize the groups',
			text: 'Click <b>Summarize</b> to compare the groups on another variable.',
			side: 'left',
			advanceOn: 'click'
		},
		{
			id: 'pick-variable',
			type: 'highlight',
			target: 'sjpp-term-picker',
			title: 'Pick a variable',
			text: 'Pick the variable to compare the groups on. The chart opens as soon as you pick one.',
			side: 'bottom',
			advanceOn: { chartType: 'summary' }
		},
		{
			id: 'plot',
			type: 'highlight',
			target: 'sjpp-sandbox-body',
			title: 'The comparison',
			text: 'This chart shows the variable that you picked for each of your groups. The variable that you made is also in the variable list of every other chart.',
			advanceOn: 'next'
		}
	]
}
