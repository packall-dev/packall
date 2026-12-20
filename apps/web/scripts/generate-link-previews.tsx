import { mkdir, writeFile } from "node:fs/promises";

import { render } from "takumi-js";

import type { ReactElement } from "react";

type Preview = {
	file: string;
	element: ReactElement;
};

const outputDirectory = new URL("../public/link-previews/", import.meta.url);

const accentCrateSrc = crateDataUri("#4fd589", 2);
const darkCrateSrc = crateDataUri("#0c0e14", 2.2);
const watermarkCrateSrc = crateDataUri("#172320", 1.2);

const docsChapters = [
	{ number: "01", label: "Guides" },
	{ number: "02", label: "CLI Flags" },
	{ number: "03", label: "API References" },
] as const;

const previews = [
	{ file: "home.png", element: <HomePreview /> },
	{ file: "run.png", element: <RunPreview /> },
	{ file: "blog.png", element: <ReadingPreview section={"blog"} /> },
	{ file: "docs.png", element: <ReadingPreview section={"docs"} /> },
] satisfies readonly Preview[];

await mkdir(outputDirectory, { recursive: true });
await Promise.all(previews.map(generatePreview));

function crateDataUri(stroke: string, strokeWidth: number) {
	const svg = `<svg width="160" height="160" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="${String(strokeWidth)}" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg"><path d="M12 2 20.66 7 20.66 17 12 22 3.34 17 3.34 7Z"/><path d="M12 12 3.34 7M12 12 20.66 7M12 12v10"/></svg>`;

	return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

async function generatePreview(preview: Preview) {
	const image = await render(preview.element, {
		width: 1200,
		height: 630,
		format: "png",
	});

	await writeFile(new URL(preview.file, outputDirectory), image);
}

function HomePreview() {
	return (
		<div
			tw={
				"relative flex h-full w-full flex-col justify-between overflow-hidden bg-[#0c0e14] p-20 text-[#e5e8f0]"
			}
			style={{ fontFamily: "Geist" }}
		>
			<img
				alt={""}
				height={500}
				tw={"absolute -right-24 -bottom-24"}
				width={500}
				src={watermarkCrateSrc}
			/>

			<div tw={"relative flex items-center justify-between"}>
				<div tw={"flex items-center gap-5"}>
					<img alt={""} height={68} width={68} src={accentCrateSrc} />
					<span
						tw={"text-6xl font-medium tracking-tight text-[#e5e8f0]"}
						style={{ fontFamily: "Geist Mono" }}
					>
						packall
					</span>
				</div>

				<div
					tw={
						"rounded-full border border-[#2e3340] bg-[#07080c] px-6 py-2.5 text-xl text-[#949bab]"
					}
					style={{ fontFamily: "Geist Mono" }}
				>
					Packages behind a firewall
				</div>
			</div>

			<div tw={"relative flex flex-col gap-7"}>
				<div tw={"flex flex-col gap-2"}>
					<div tw={"text-7xl font-bold leading-none tracking-tight text-[#e5e8f0]"}>
						Carry packages
					</div>
					<div tw={"text-7xl font-bold leading-none tracking-tight text-[#4fd589]"}>
						across an air gap.
					</div>
				</div>

				<div
					tw={
						"flex items-center self-start rounded-lg border border-[#2e3340] bg-[#07080c] px-6 py-3.5 text-2xl text-[#e5e8f0]"
					}
					style={{ fontFamily: "Geist Mono" }}
				>
					<span tw={"mr-3 text-[#4fd589]"}>$</span>
					<span>packall react@19.2.8</span>
				</div>
			</div>
		</div>
	);
}

function RunPreview() {
	return (
		<div
			tw={"flex h-full w-full flex-col bg-[#0c0e14] p-12 text-[#e5e8f0]"}
			style={{ fontFamily: "Geist" }}
		>
			<div
				tw={
					"relative flex h-full w-full flex-col justify-between overflow-hidden rounded-2xl border-2 border-[#4fd589] bg-[#07080c]"
				}
			>
				<img
					alt={""}
					height={440}
					tw={"absolute -right-24 -bottom-24"}
					width={440}
					src={watermarkCrateSrc}
				/>

				<div
					tw={
						"relative flex items-center justify-between bg-[#4fd589] px-10 py-5 text-[#0c0e14]"
					}
					style={{ fontFamily: "Geist Mono" }}
				>
					<div tw={"flex items-center gap-4"}>
						<img alt={""} height={42} width={42} src={darkCrateSrc} />
						<span tw={"text-3xl font-bold tracking-tight"}>packall</span>
						<span tw={"ml-2 text-xl font-semibold opacity-75"}>user@guest:~</span>
					</div>
					<div
						tw={
							"rounded-full bg-[#0c0e14] px-6 py-2 text-xl font-medium text-[#4fd589]"
						}
					>
						live shell · no install
					</div>
				</div>

				<div tw={"relative flex flex-1 flex-col justify-center gap-6 px-12"}>
					<div
						tw={"flex items-center text-8xl font-bold tracking-tight text-[#e5e8f0]"}
						style={{ fontFamily: "Geist Mono" }}
					>
						<span tw={"mr-6 text-[#4fd589]"}>$</span>
						<span>/run</span>
						<div tw={"ml-5 h-20 w-10 bg-[#4fd589]"} />
					</div>

					<div tw={"text-5xl font-semibold tracking-tight text-[#949bab]"}>
						Run the real CLI in your browser.
					</div>
				</div>
			</div>
		</div>
	);
}

function ReadingPreview(props: { section: "docs" | "blog" }) {
	const { section } = props;
	const blog = section === "blog";
	const chapters = blog
		? [
				{ number: "01", label: "Releases" },
				{ number: "02", label: "Guides" },
				{ number: "03", label: "RSS" },
			]
		: docsChapters;
	return (
		<div
			tw={
				"relative flex h-full w-full flex-col justify-between overflow-hidden bg-[#101916] text-[#e5e8f0]"
			}
			style={{ fontFamily: "Geist" }}
		>
			<img
				alt={""}
				height={480}
				tw={"absolute -right-28 -bottom-24"}
				width={480}
				src={watermarkCrateSrc}
			/>

			<div
				tw={
					"relative flex items-center justify-between border-b-2 border-[#4fd589] bg-[#13261d] px-16 py-8"
				}
				style={{ fontFamily: "Geist Mono" }}
			>
				<div tw={"flex items-center gap-4"}>
					<img alt={""} height={48} width={48} src={accentCrateSrc} />
					<span tw={"text-4xl font-medium tracking-tight text-[#e5e8f0]"}>packall</span>
				</div>

				<div
					tw={
						"rounded-full border border-[#345345] bg-[#0c0e14] px-6 py-2 text-xl text-[#4fd589]"
					}
				>
					{blog ? "release notes" : "reference & guides"}
				</div>
			</div>

			<div tw={"relative flex flex-1 flex-col justify-center gap-5 px-16"}>
				<div
					tw={"text-8xl font-bold tracking-tight text-[#e5e8f0]"}
					style={{ fontFamily: "Geist Mono" }}
				>
					<span tw={"text-[#4fd589]"}>/</span>
					{section}
				</div>

				<div tw={"text-5xl font-semibold tracking-tight text-[#949bab]"}>
					{blog ? "News from packall." : "Guides, CLI flags, and API References."}
				</div>
			</div>

			<div
				tw={
					"relative flex items-center gap-10 border-t border-[#263830] px-16 py-7 text-2xl"
				}
				style={{ fontFamily: "Geist Mono" }}
			>
				{chapters.map((chapter) => (
					<div key={chapter.number} tw={"flex items-center gap-3"}>
						<span tw={"font-bold text-[#4fd589]"}>{chapter.number}</span>
						<span tw={"font-semibold text-[#e5e8f0]"} style={{ fontFamily: "Geist" }}>
							{chapter.label}
						</span>
					</div>
				))}
			</div>
		</div>
	);
}
