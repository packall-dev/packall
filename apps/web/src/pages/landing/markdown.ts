import { appConfig } from "@/configs/app.config";
import { source } from "@/features/docs";
import { questions } from "./questions";

/**
 * The landing page as Markdown: the docs introduction, which covers what the
 * landing page covers, followed by the landing page's questions and answers.
 */
export async function landingMarkdown() {
	const introduction = source.getPage([]);
	if (!introduction) throw new Error("the docs have no introduction page");

	const answers = questions.map(({ question, answer }) => `### ${question}\n\n${answer}`);
	return [
		`# ${appConfig.name}`,
		`> ${introduction.data.description}`,
		await introduction.data.getText("processed"),
		"## Questions",
		...answers,
		"## Documentation",
		`Everything else is in the [documentation](${introduction.url}).`,
	].join("\n\n");
}
