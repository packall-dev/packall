import { docsLlmsOf } from "./llms";
import { pageMarkdown } from "./markdown";
import { source } from "./source";

export const docsLlms = docsLlmsOf(source, pageMarkdown);
