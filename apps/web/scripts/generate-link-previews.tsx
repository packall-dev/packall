import { mkdir, readFile, writeFile } from "node:fs/promises";

import { render } from "takumi-js";

type Preview = {
	file: string;
	section: string;
	title: string;
	description: string;
	command: string;
	result: string;
};

type PreviewCardProps = {
	logo: string;
	preview: Preview;
};

const outputDirectory = new URL("../public/link-previews/", import.meta.url);
const logoBytes = await readFile(new URL("../public/favicon.svg", import.meta.url));
const logoSrc = `data:image/svg+xml;base64,${logoBytes.toString("base64")}`;

const previews = [
	{
		file: "home.png",
		section: "HOME",
		title: "Carry npm packages across an air gap",
		description: "One command. Every dependency. Verified tarballs.",
		command: "$ packall react-dom@19.2.8",
		result: "3 verified tarballs",
	},
	{
		file: "run.png",
		section: "RUNNER",
		title: "Run packall in your browser",
		description: "The real CLI, a temporary filesystem, and downloadable tarballs.",
		command: "$ packall tsdown --platform win32 --platform linux --dry-run",
		result: "win32 + linux · dry run",
	},
	{
		file: "docs.png",
		section: "DOCS",
		title: "Bundle npm for restricted networks",
		description: "Guides, CLI reference, and the full TypeScript API.",
		command: "$ packall --help",
		result: "Guides · reference · API",
	},
] satisfies readonly Preview[];

await mkdir(outputDirectory, { recursive: true });
await Promise.all(previews.map(generatePreview));

async function generatePreview(preview: Preview) {
	const image = await render(<PreviewCard logo={logoSrc} preview={preview} />, {
		width: 1200,
		height: 630,
		format: "png",
	});

	await writeFile(new URL(preview.file, outputDirectory), image);
}

function PreviewCard(props: PreviewCardProps) {
	const { logo, preview } = props;

	return (
		<div
			tw={
				"relative flex h-full w-full flex-col justify-between overflow-hidden bg-[#0f1218] px-16 py-12 text-[#edf2f7]"
			}
			style={{ fontFamily: "Geist" }}
		>
			<div
				tw={
					"absolute -top-64 -right-24 h-[480px] w-[480px] rotate-45 border border-[#20392d]"
				}
			/>
			<div tw={"absolute -top-40 -right-8 h-80 w-80 rotate-45 border border-[#20392d]"} />

			<div tw={"relative flex items-center justify-between"}>
				<div tw={"flex items-center gap-4"}>
					<img alt={""} height={52} width={52} src={logo} />
					<div tw={"text-3xl font-bold tracking-tight"}>packall</div>
				</div>
				<div
					tw={
						"rounded-lg border border-[#345345] px-4 py-2 text-lg font-bold tracking-widest text-[#4fd589]"
					}
				>
					{preview.section}
				</div>
			</div>

			<div tw={"relative flex flex-col gap-4"}>
				<div
					tw={"max-w-[980px] text-6xl font-bold leading-none tracking-tight text-balance"}
				>
					{preview.title}
				</div>
				<div tw={"max-w-[940px] text-2xl leading-8 text-[#aeb8c5]"}>
					{preview.description}
				</div>
			</div>

			<div
				tw={
					"relative flex items-center justify-between gap-8 rounded-lg border border-[#29333f] bg-[#0b0e13] px-6 py-4 text-lg"
				}
			>
				<div tw={"text-[#d9e1e9]"}>{preview.command}</div>
				<div tw={"whitespace-nowrap text-[#4fd589]"}>{preview.result}</div>
			</div>
		</div>
	);
}
