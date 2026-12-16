import { existsSync } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { getJSDocTags, getTextOfJSDocComment, SyntaxKind } from "typescript/unstable/ast";
import { API, NodeBuilderFlags, SignatureKind, SymbolFlags } from "typescript/unstable/sync";

import { apiHistory } from "./api-history.mjs";
import { apiModules } from "./api-modules.ts";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(webRoot, "../..");

const packageDirs = [
	"packages/core",
	"packages/npm",
	"packages/pypi",
	"packages/plugin",
	"packages/host",
	"packages/cli",
];

/**
 * A subpath's page description. `package.json` describes a package, not its
 * exports, so these are the one thing declared here. A subpath missing from
 * this map fails the run rather than rendering without one.
 */
const subpathDescriptions = {
	"@packall/core/node": "The engine's Node layers.",
	"@packall/npm/node":
		"`.npmrc` discovery, which is the one part of the npm protocol that is not portable, and the layer that gives it to npm's command and plugin.",
	"@packall/npm/plugin":
		"npm's browser-safe `@packall/plugin` engine definition, its reusable scoped settings preset, and the `Npmrc` service.",
	"@packall/npm/command":
		"npm's plugin and flags for a packall command, the `Npmrc` service re-export, and the `npmb` command.",
	"@packall/pypi/node": "PyPI's Node layers.",
	"@packall/pypi/plugin":
		"PyPI's browser-safe `@packall/plugin` engine definition and its reusable scoped settings preset.",
	"@packall/pypi/command": "PyPI's plugin for a packall command, and the `pypib` command.",
	"@packall/host/browser": "The transport a page supplies, through `fetch`.",
	"@packall/host/cli":
		"Build a command from registered plugins and supply its terminal through `Tty`.",
	"@packall/host/node":
		"Run a command in the current process or supply its terminal and transport separately.",
};

/** How entries are grouped on a page, and the order the groups appear in. */
const sections = [
	{ kind: "class", heading: "Services and classes" },
	{ kind: "function", heading: "Functions" },
	{ kind: "constant", heading: "Constants" },
	{ kind: "type", heading: "Types" },
	{ kind: "error", heading: "Errors" },
];

const typeFlags =
	SymbolFlags.TypeAlias | SymbolFlags.Interface | SymbolFlags.Class | SymbolFlags.Enum;

const printFlags = NodeBuilderFlags.NoTruncation | NodeBuilderFlags.InTypeAlias;

/** YAML, for strings that start with the one character it reserves. */
function quote(text) {
	return JSON.stringify(text);
}

if (import.meta.main) {
	const api = new API({ cwd: repoRoot });
	try {
		await generate(api);
	} finally {
		api.close();
	}
}

async function generate(api) {
	const packages = (await Promise.all(packageDirs.map(readPackage))).flatMap((pkg) => {
		const nextMeta = path.join(webRoot, "content/docs", pkg.slug, "versions/next/meta.json");
		if (!existsSync(nextMeta)) return [];
		return Object.assign(pkg, {
			directory: path.join(webRoot, "content/docs", pkg.slug, "versions/next/api"),
		});
	});

	// Generated pages survive branch switches, even when the package itself
	// is gone. Match only the ignored working editions, never semver snapshots.
	// Turbo must run this cleanup because restoring cached pages leaves old ones in place.
	const docs = path.join(webRoot, "content/docs");
	for await (const directory of fs.glob("*/versions/next/api", { cwd: docs })) {
		await fs.rm(path.join(docs, directory), { recursive: true, force: true });
	}
	await Promise.all(
		packages.map(async (pkg) => {
			await fs.mkdir(pkg.directory, { recursive: true });
			await fs.writeFile(
				path.join(pkg.directory, "meta.json"),
				JSON.stringify({ title: "API Reference" }),
			);
		}),
	);

	// Collected in sequence because every package shares one type-checker
	// session, then written together because the files do not.
	const pages = [];

	for (const pkg of packages) {
		const dir = pkg.directory;

		pages.push({
			file: path.join(dir, pkg.file),
			content: renderPage(
				pkg,
				pkg.specifier,
				collect(api, pkg.project, pkg.entry, pkg.specifier),
			),
		});

		for (const subpath of pkg.subpaths) {
			pages.push({
				file: path.join(dir, subpath.file),
				// Titled by the subpath alone — the folder it sits in is the
				// package, so `@packall/core/node` under `@packall/core` would
				// say the same thing twice. The import line on the page carries
				// the full specifier for anybody who arrived by link.
				content: renderPage(
					{ title: subpath.slug, description: subpath.description },
					subpath.specifier,
					collect(api, pkg.project, subpath.entry, subpath.specifier),
				),
			});
		}
	}

	await Promise.all(
		pages.map(async ({ file, content }) => {
			await fs.mkdir(path.dirname(file), { recursive: true });
			await fs.writeFile(file, content, "utf8");
		}),
	);

	console.log(`api-reference: wrote ${pages.length} files to configured package next editions`);
}

/** One package as the pages need it, read from its `package.json`. */
async function readPackage(dir) {
	const manifest = JSON.parse(
		await fs.readFile(path.join(repoRoot, dir, "package.json"), "utf8"),
	);
	const [main, ...subpaths] = apiModules(manifest).map(({ slug, source, file }) => {
		const specifier = path.posix.join(manifest.name, slug);
		return {
			slug,
			file,
			specifier,
			description: subpathDescriptions[specifier],
			entry: path.resolve(repoRoot, dir, source),
		};
	});

	const undescribed = subpaths.find((entry) => entry.description === undefined);
	if (undescribed !== undefined) {
		throw new Error(`no description for ${undescribed.specifier} in subpathDescriptions`);
	}

	return {
		version: manifest.version,
		slug: manifest.name.split("/").at(-1),
		specifier: main.specifier,
		file: main.file,
		description: manifest.description,
		project: path.join(dir, "tsconfig.json"),
		entry: main.entry,
		subpaths,
	};
}

/** Everything one entry point exports, as the page needs it. */
export function collect(api, projectPath, entry, specifier) {
	const configFile = path.resolve(repoRoot, projectPath);
	const snapshot = api.updateSnapshot({ openProjects: [configFile] });
	const project = snapshot.getProject(configFile);
	if (project === undefined) throw new Error(`no project for ${projectPath}`);

	const { checker, program } = project;
	const sourceFile = program.getSourceFile(path.resolve(repoRoot, entry));
	if (sourceFile === undefined) throw new Error(`no source file for ${entry}`);

	const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
	if (moduleSymbol === undefined) throw new Error(`not a module: ${entry}`);

	const context = { checker, specifier };
	return checker
		.getExportsOfModule(moduleSymbol)
		.flatMap((exported) => entriesOf(context, exported, exported.name, sourceFile.path))
		.toSorted((left, right) => left.name.localeCompare(right.name));
}

/** The symbol an export names, resolved through the barrel's `export { … }` alias. */
function resolved(checker, exported) {
	return (exported.flags & SymbolFlags.Alias) === 0
		? exported
		: checker.getAliasedSymbol(exported);
}

/**
 * The entries one export adds. A module re-exported as a namespace, with
 * `export * as Name`, adds each of its exports as `Name.member`: printed
 * whole, it is one `typeof import(…)` that names a path on the machine the
 * reference was generated on.
 */
function entriesOf(context, exported, name, entryPath) {
	const { checker } = context;
	const symbol = resolved(checker, exported);
	if (
		(symbol.flags & SymbolFlags.ValueModule) === 0 ||
		(symbol.flags & SymbolFlags.Class) !== 0
	) {
		// Only tags written at this entry point date the public name.
		const declaredSince = exported.declarations
			.filter((handle) => handle.path === entryPath)
			.map((handle) => sinceTag(handle.resolve()))
			.find((label) => label !== undefined);
		return [describe(context, symbol, name, declaredSince)];
	}
	return checker
		.getExportsOfModule(symbol)
		.flatMap((member) => entriesOf(context, member, `${name}.${member.name}`));
}

/** One exported name, listed as `name`. */
function describe({ checker, specifier }, symbol, name, declaredSince) {
	const isType = (symbol.flags & typeFlags) !== 0;
	const isValue = (symbol.flags & SymbolFlags.Value) !== 0;
	const isClass = (symbol.flags & SymbolFlags.Class) !== 0;

	const declared = isType ? stringifyDeclared(checker, symbol) : undefined;
	const value = isValue && !isClass ? stringifyValue(checker, symbol) : undefined;
	const kind = kindOf(checker, symbol);

	return {
		name,
		declaredSince,
		kind,
		documentation: checker.getDocumentationCommentOfSymbol(symbol),
		tags: checker.getJsDocTagsOfSymbol(symbol),
		fields: publicFields(
			symbol,
			kind === "constant"
				? constantFields(checker, symbol, apiHistory(specifier, name).members)
				: undefined,
		),
		signature: isClass
			? classSignature(checker, symbol, name)
			: signatureOf(name, symbol, declared, value),
		members: isClass ? nestedTypes(checker, symbol, name) : [],
	};
}

function sinceTag(declaration) {
	if (!declaration) return undefined;
	const tag = getJSDocTags(declaration).find((item) => item.tagName.text === "since");
	return tag && (getTextOfJSDocComment(tag.comment)?.trim() || "next");
}

// The public type may expose spread and optional properties absent from the
// initializer, or hide properties it copies.
function constantFields(checker, symbol, history) {
	const fields = new Map();
	const type = checker.getTypeOfSymbol(symbol);
	for (const property of checker.getPropertiesOfType(type)) {
		if (!isPublicMember(property)) continue;
		const declarations = property.declarations
			.map((handle) => handle.resolve())
			.filter(isPublicDeclaration);
		fields.set(
			property.name,
			declarations.map(sinceTag).find((tag) => tag !== undefined),
		);
	}
	// Follow only recorded paths. A field can lead into an entire external API.
	for (const member of history.keys()) {
		if (member.includes(".") && hasPublicPath(checker, type, member))
			fields.set(member, undefined);
	}
	return fields;
}

function hasPublicPath(checker, type, member) {
	for (const key of member.split(".")) {
		const property = type && checker.getPropertyOfType(type, key);
		if (!property || !isPublicMember(property)) return false;
		type = checker.getTypeOfSymbol(property);
	}
	return true;
}

// Read each public declaration separately. A private setter's tags can be
// attached to the same symbol as a public getter.
function publicFields(symbol, constant) {
	const fields = constant ?? new Map();
	for (const handle of symbol.declarations) {
		if (constant && handle.kind === SyntaxKind.VariableDeclaration) continue;
		for (const [name, member] of declaredFields(handle.resolve())) {
			fields.set(name, sinceTag(member) ?? fields.get(name));
		}
	}
	return fields;
}

function fieldSource(node) {
	switch (node.kind) {
		case SyntaxKind.TypeAliasDeclaration:
		case SyntaxKind.ParenthesizedType:
			return node.type;
		case SyntaxKind.VariableDeclaration:
			return node.initializer;
		case SyntaxKind.AsExpression:
		case SyntaxKind.SatisfiesExpression:
			return node.expression;
		default:
			return node;
	}
}

// Follow inline shapes only. Named types have their own export history.
function* declaredFields(node, prefix = "") {
	if (!node) return;
	const source = fieldSource(node);
	if (source !== node) {
		yield* declaredFields(source, prefix);
	} else if (node.kind === SyntaxKind.UnionType || node.kind === SyntaxKind.IntersectionType) {
		for (const part of node.types) yield* declaredFields(part, prefix);
	} else if (node.kind === SyntaxKind.TypeReference) {
		if (["Array", "ReadonlyArray"].includes(node.typeName.text)) {
			yield* declaredFields(node.typeArguments?.[0], `${prefix.slice(0, -1)}[].`);
		}
	} else {
		yield* shapeFields(node, prefix);
	}
}

function* shapeFields(node, prefix) {
	for (const parameter of node.parameters ?? []) {
		yield* declaredFields(parameter.type, `${prefix}${parameter.name.text}.`);
	}
	const members = node.members ?? node.properties ?? [];
	for (const member of members.filter(isPublicDeclaration)) {
		if (member.kind === SyntaxKind.Constructor) yield* declaredFields(member, prefix);
		if (!member.name?.text) continue;
		const name = prefix + member.name.text;
		yield [name, member];
		yield* declaredFields(member.type, `${name}.`);
	}
}

// The checker prints the type body. Constraints and defaults belong to the declaration.
function typeParameters(declaration) {
	const parameters = declaration?.typeParameters;
	if (!parameters?.length) return "";
	return `<${parameters.map((parameter) => parameter.getText()).join(", ")}>`;
}

function aliasName(name, symbol) {
	const alias = symbol.declarations.find(
		(handle) => handle.kind === SyntaxKind.TypeAliasDeclaration,
	);
	return name + typeParameters(alias?.resolve());
}

/**
 * A class as its callers meet it: how it is constructed, and what an instance
 * carries. The bare `class Name` a type printer produces says nothing, and for
 * the error classes — which are most of them — the fields are the whole point.
 */
function classSignature(checker, symbol, name) {
	const declaration = symbol.valueDeclaration?.resolve();
	const abstract = declaration?.modifiers?.some(
		(modifier) => modifier.kind === SyntaxKind.AbstractKeyword,
	);
	const header = `${abstract ? "abstract " : ""}class ${name}${typeParameters(declaration)}`;

	let construct = [];
	let properties = [];

	try {
		const staticType = checker.getTypeOfSymbol(symbol);
		construct = checker
			.getSignaturesOfType(staticType, SignatureKind.Construct)
			.filter(
				(signature) =>
					!signature.isAbstract && isPublicDeclaration(signature.declaration?.resolve()),
			)
			.filter((signature) => !isTagConstructor(checker, signature))
			.map((signature) => `  new ${signatureText(checker, signature)}`);
	} catch {
		construct = [];
	}

	try {
		properties = checker
			.getPropertiesOfType(checker.getDeclaredTypeOfSymbol(symbol))
			.filter(isPublicMember)
			.map((property) => `  readonly ${property.name}: ${propertyType(checker, property)}`);
	} catch {
		properties = [];
	}

	const body = [...construct, ...properties];
	return body.length === 0 ? header : [`${header} {`, ...body, "}"].join("\n");
}

/**
 * A service tag is never constructed. Effect gives its key classes a `never`
 * parameter to make that a type error, which is worth exactly nothing to
 * somebody reading what the service offers.
 */
function isTagConstructor(checker, signature) {
	const parameters = signature.getParameters();
	return parameters.length === 1 && propertyType(checker, parameters[0]) === "never";
}

function isPublicDeclaration(declaration) {
	if (!declaration) return true;
	if (declaration.name?.kind === SyntaxKind.PrivateIdentifier) return false;
	for (const { kind } of declaration.modifiers ?? []) {
		if (kind === SyntaxKind.PrivateKeyword || kind === SyntaxKind.ProtectedKeyword)
			return false;
	}
	return !getJSDocTags(declaration).some((tag) => tag.tagName.text === "internal");
}

function isPublicMember({ name, declarations }) {
	// Effect's own machinery is on every class here and belongs to none of them.
	if (name.startsWith("~") || name.startsWith("__@") || name === "prototype") return false;
	// A public getter can have a private setter. Synthesized properties may have no declaration.
	return (
		declarations.length === 0 ||
		declarations.some((handle) => isPublicDeclaration(handle.resolve()))
	);
}

function propertyType(checker, property) {
	try {
		return checker.typeToString(checker.getTypeOfSymbol(property), undefined, printFlags);
	} catch {
		return "unknown";
	}
}

function signatureText(checker, signature) {
	try {
		const parameters = signature
			.getParameters()
			.map((parameter) => `${parameter.name}: ${propertyType(checker, parameter)}`);
		const returns = checker.typeToString(
			checker.getReturnTypeOfSignature(signature),
			undefined,
			printFlags,
		);

		return `(${parameters.join(", ")}): ${returns}`;
	} catch {
		return "(…)";
	}
}

/**
 * Errors are separated from the rest by name.
 *
 * A heuristic, but not a loose one: every failure in these packages is a tagged
 * class whose name ends in `Error`, and a reader looking for what a call can
 * fail with should not have to read past twenty services to find them.
 */
function kindOf(checker, symbol) {
	if ((symbol.flags & SymbolFlags.Class) !== 0) {
		return symbol.name.endsWith("Error") ? "error" : "class";
	}
	if ((symbol.flags & typeFlags) !== 0 && (symbol.flags & SymbolFlags.Value) === 0) return "type";
	return isCallable(checker, symbol) ? "function" : "constant";
}

function isCallable(checker, symbol) {
	try {
		const type = checker.getTypeOfSymbol(symbol);
		return checker.getSignaturesOfType(type, SignatureKind.Call).length > 0;
	} catch {
		return false;
	}
}

function stringifyDeclared(checker, symbol) {
	try {
		return checker.typeToString(checker.getDeclaredTypeOfSymbol(symbol), undefined, printFlags);
	} catch {
		return undefined;
	}
}

function stringifyValue(checker, symbol) {
	try {
		return checker.typeToString(checker.getTypeOfSymbol(symbol), undefined, printFlags);
	} catch {
		return undefined;
	}
}

/**
 * The declaration as a reader would write it. A name carrying both a type and a
 * value — which is how every enum-like constant here is declared — gets both
 * lines, because the two are genuinely different things under one name.
 */
function signatureOf(name, symbol, declared, value) {
	const lines = [];

	if (declared !== undefined && declared !== name && declared !== "any") {
		lines.push(`type ${aliasName(name, symbol)} = ${declared}`);
	}
	if (value !== undefined && value !== "any") lines.push(`const ${name}: ${value}`);

	return lines.join("\n\n");
}

/**
 * The types a service class carries alongside it.
 *
 * `Registry.Service` and `Progress.Service` reach the public API through
 * declaration merging rather than through the barrel, so walking the exports
 * would miss the one part of a service anybody implements.
 */
function nestedTypes(checker, symbol, name) {
	const members = [];

	for (const member of symbol.getExports().values()) {
		if ((member.flags & typeFlags) === 0 || !isPublicMember(member)) continue;

		const qualifiedName = `${name}.${member.name}`;
		members.push({
			name: qualifiedName,
			tags: checker.getJsDocTagsOfSymbol(member),
			fields: publicFields(member),
			documentation: checker.getDocumentationCommentOfSymbol(member),
			signature: `type ${aliasName(qualifiedName, member)} = ${stringifyDeclared(checker, member) ?? "unknown"}`,
		});
	}

	return members;
}

export function renderPage(page, specifier, entries) {
	const parts = [
		"---",
		// Quoted because a package title starts with `@`, which YAML reserves.
		`title: ${quote(page.title ?? specifier)}`,
		`description: ${quote(page.description)}`,
		"---",
		"",
		"{/* Generated by scripts/api-reference.mjs. Edit the source's TSDoc, not this file. */}",
		"",
		"```ts",
		`import { … } from "${specifier}";`,
		"```",
		"",
	];

	for (const section of sections) {
		const matching = entries.filter((entry) => entry.kind === section.kind);
		if (matching.length === 0) continue;

		parts.push(`## ${section.heading}`, "");
		for (const entry of matching) parts.push(renderEntry(specifier, entry));
	}

	return `${parts.join("\n").trimEnd()}\n`;
}

function renderDeclaration(heading, entry, since) {
	const parts = [`${heading} ${entry.name}`, ""];
	const documentation = entry.documentation.trim();
	if (documentation.length > 0) parts.push(escape(documentation), "");
	if (entry.signature.length > 0) parts.push("```ts", wrap(entry.signature), "```", "");
	if (since) parts.push(`**Since** ${escape(since)}`, "");
	return parts;
}

function renderEntry(specifier, entry) {
	const { since, members } = apiHistory(specifier, entry.name, entry.declaredSince);
	const parts = renderDeclaration("###", entry, since);
	parts.push(...renderAdditions(entry, members, since));
	for (const tag of entry.tags) parts.push(...renderTag(tag));

	for (const member of entry.members) {
		const key = member.name.slice(entry.name.length + 1);
		const tag = member.tags.find((item) => item.name === "since");
		const label =
			members.get(key) ?? memberLabel(since, tag && (tagText(tag).trim() || "next"));
		parts.push(
			...renderDeclaration("####", member, label),
			...renderAdditions(member, apiHistory(specifier, member.name).members, label ?? since),
		);
	}

	return parts.join("\n");
}

// A new import can re-export a declaration whose members already shipped elsewhere.
function memberLabel(since, tag) {
	return since === "next" && tag !== "next" ? undefined : tag;
}

function renderAdditions(entry, history, since) {
	const parts = [];
	for (const [name, tag] of entry.fields) {
		const version = history.get(name) ?? memberLabel(since, tag);
		if (version) parts.push(`- **Since** ${escape(version)} — \`${name}\``);
	}
	if (parts.length > 0) parts.push("");
	return parts;
}

/** The tags worth surfacing; the rest are notes to whoever maintains the source. */
function renderTag(tag) {
	const text = tagText(tag).trim();

	if (tag.name === "example") {
		return text.startsWith("```") ? [text, ""] : ["```ts", text, "```", ""];
	}
	if (tag.name === "deprecated") {
		return [`<Callout type="warn">Deprecated. ${escape(text)}</Callout>`, ""];
	}
	if (tag.name === "see") return [`**See** ${escape(text)}`, ""];

	return [];
}

/**
 * Breaks a long signature across lines.
 *
 * The type printer emits one line however wide the type is, and an intersection
 * of three option objects is well past the width of a code block — so the
 * reference would be accurate and unreadable at the same time. Only the
 * separators between members are broken, at their real nesting depth, so the
 * text is unchanged apart from whitespace.
 */
function wrap(signature) {
	return signature
		.split("\n")
		.map((line) => (line.length <= 96 ? line : breakLine(line)))
		.join("\n");
}

function breakLine(line) {
	const indent = line.slice(0, line.length - line.trimStart().length);
	let depth = 0;
	let out = "";
	let inString;

	for (let index = 0; index < line.length; index += 1) {
		const character = line[index];

		if (inString !== undefined) {
			out += character;
			if (character === inString) inString = undefined;
			continue;
		}
		if (character === '"' || character === "'") {
			inString = character;
			out += character;
			continue;
		}

		if (character === "{") {
			depth += 1;
			out += `{\n${indent}${"  ".repeat(depth)}`;
			continue;
		}
		if (character === "}") {
			depth = Math.max(0, depth - 1);
			out += `\n${indent}${"  ".repeat(depth)}}`;
			continue;
		}
		if (character === ";" && depth > 0) {
			out += `;\n${indent}${"  ".repeat(depth)}`;
			continue;
		}

		out += character;
	}

	// The printer puts a space after `{` and before `}`; with a break in their
	// place those become a blank line and a trailing one.
	return out
		.split("\n")
		.map((part) => part.trimEnd())
		.filter((part, index, parts) => part.length > 0 || index === parts.length - 1)
		.join("\n")
		.trimEnd();
}

function tagText(tag) {
	if (typeof tag.text === "string") return tag.text;
	if (Array.isArray(tag.text)) return tag.text.map((part) => part.text ?? "").join("");
	return "";
}

/**
 * Makes prose safe for MDX without disturbing what it says.
 *
 * TSDoc here is written for a TypeScript reader, so it is full of `<` and `{` —
 * `Effect<A, E, R>`, `{ layer, events }` — and both open a JSX expression in
 * MDX. Escaping happens only outside inline code, because a backslash inside a
 * code span is a backslash rather than an escape.
 */
function escape(text) {
	return text
		.split(/(`[^`]*`)/)
		.map((part, index) => (index % 2 === 1 ? part : part.replace(/[<>{}]/g, "\\$&")))
		.join("");
}
