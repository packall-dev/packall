/**
 * GitHub's themes for the docs' code blocks, with the colours that fall below
 * 4.5:1 on the code background swapped for a neighbour in the same hue.
 */
export const codeColors = {
	themes: { light: "github-light", dark: "github-dark" },
	colorReplacements: {
		"github-light": {
			"#6a737d": "#586069",
			"#d73a49": "#b31d28",
			"#22863a": "#176f2c",
			"#e36209": "#a04100",
		},
		"github-dark": { "#6a737d": "#959da5" },
	},
};
