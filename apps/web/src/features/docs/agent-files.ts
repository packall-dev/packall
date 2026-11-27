import { docsLlmsOf } from "./llms";
import { pageMarkdown } from "./markdown";
import { source } from "./source";

/** The site's docs as files for agents: `llms.txt` indexes, and pages as Markdown. */
export const docsLlms = docsLlmsOf(source, pageMarkdown);
