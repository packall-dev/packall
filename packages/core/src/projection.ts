import { checkDestinations, checkRelative } from "./destinations.js";
import { Layout } from "./enums/layout.js";
import { OutputError } from "./errors.js";
import type { Inventory } from "./inventory.js";
import { MANIFEST_FILE, README_FILE, placed } from "./layout.js";

type Request = Inventory["requests"][number];
type Payload = Inventory["payloads"][number];
type Instance = Inventory["packages"][number];
type Group = Inventory["groups"][number];

type Target = {
	readonly registration: string;
	readonly requestIds: [number, ...number[]];
	readonly name: string;
	readonly version: string;
	readonly members: Set<string>;
};

// The first request labels the archive. Every request contributes its
// environments and closure, even when a lock and a fresh spec select the same version.
export const groupTargets = (
	requests: readonly { registration: string; id: number; targets: Request["targets"] }[],
): readonly Target[] => {
	const targets = new Map<string, Target>();
	for (const { registration, id, targets: selected } of requests) {
		for (const { name, version, members } of selected) {
			const key = JSON.stringify([registration, name, version]);
			const existing = targets.get(key);
			if (existing === undefined) {
				targets.set(key, {
					registration,
					requestIds: [id],
					name,
					version,
					members: new Set(members),
				});
				continue;
			}
			existing.requestIds.push(id);
			for (const member of members) existing.members.add(member);
		}
	}
	return [...targets.values()];
};

type PlacedFile = {
	readonly registration: string;
	readonly payload: Payload;
	readonly path: string;
};

export type ProjectedPackage = {
	readonly registration: string;
	readonly instance: Instance;
	readonly files: readonly (PlacedFile & { metadata: Readonly<Record<string, unknown>> })[];
};

type Member = {
	readonly registration: string;
	readonly payloads: ReadonlyMap<string, Payload>;
	readonly item: Instance | Group;
};

const invalid = (detail: string) => new OutputError("inventory", detail);

const indexPayloads = (inventory: Inventory) => {
	const payloads = new Map<string, Payload>();
	for (const payload of inventory.payloads) {
		if (payloads.has(payload.id)) throw invalid("duplicate payload ID");
		checkRelative(payload.filename, true);
		if ("path" in payload.source) checkRelative(payload.source.path);
		if (payload.placement._tag === "Movable") {
			checkRelative(payload.placement.treePath);
			if (payload.placement.flatName !== undefined)
				checkRelative(payload.placement.flatName, true);
		}
		payloads.set(payload.id, payload);
	}

	return payloads;
};

const jointMembership = ({ groups, requests }: Inventory, layout: Layout) => {
	const requestIds = new Set(requests.map(({ id }) => id));
	const joint = new Set<number>();
	const included = new Set<string>();
	for (const group of groups) {
		const ids: readonly number[] | undefined = group.requestIds;
		if (ids === undefined) continue;
		if (ids.length === 0) throw invalid("empty joint request list");
		if (layout === Layout.PerSpec) throw invalid("joint group cannot be split per spec");
		included.add(group.id);
		for (const id of ids) {
			if (!requestIds.has(id)) throw invalid("unknown joint request");
			joint.add(id);
		}
	}
	if (groups.length > 0) checkJointTargets(requests, joint);
	return included;
};

const checkJointTargets = (requests: readonly Request[], joint: ReadonlySet<number>) => {
	for (const { id, targets } of requests) {
		if (joint.has(id)) {
			if (targets.length > 0) throw invalid("joint request has independent targets");
		} else if (targets.length === 0) throw invalid("missing independent target");
	}
};

const checkMembership = (
	inventory: Inventory,
	members: ReadonlyMap<string, Member>,
	layout: Layout,
) => {
	const included = jointMembership(inventory, layout);
	for (const request of inventory.requests) {
		for (const target of request.targets) {
			if (target.members.length === 0) throw invalid("empty target membership");
			for (const id of target.members) included.add(id);
		}
	}
	for (const id of included) {
		if (!members.has(id)) throw invalid("unknown inventory member");
	}
	if (included.size !== members.size) throw invalid("unassigned inventory member");
};

const checkReference = (
	item: Instance | Group,
	file: (Instance | Group)["files"][number],
	payloads: ReadonlyMap<string, Payload>,
) => {
	const payload = payloads.get(file.payloadId);
	if (payload === undefined) throw invalid("missing payload");
	if ("relativePath" in file) {
		checkRelative(file.relativePath);
		if (payload.placement._tag !== "Fixed" || payload.placement.groupId !== item.id) {
			throw invalid("invalid fixed group membership");
		}
	} else if (payload.placement._tag !== "Movable") {
		throw invalid("fixed payload outside its group");
	}
};

const indexMembers = (inventory: Inventory, layout: Layout, manifestV2: boolean) => {
	const { registration, groups, packages } = inventory;
	checkRelative(registration, true);
	const payloads = indexPayloads(inventory);
	const members = new Map<string, Member>();
	const referenced = new Set<string>();
	for (const item of [...packages, ...groups]) {
		if (members.has(item.id) || item.files.length === 0)
			throw invalid("duplicate or empty inventory member");
		members.set(item.id, { registration, payloads, item });
		for (const file of item.files) {
			checkReference(item, file, payloads);
			referenced.add(file.payloadId);
		}
	}
	if (referenced.size !== payloads.size) throw invalid("unreferenced payload");
	checkMembership(inventory, members, layout);
	if (manifestV2) checkEvidence(inventory);
	return members;
};

const checkEvidence = ({ supportsManifestV2, groups, packages, payloads }: Inventory) => {
	if (
		!supportsManifestV2 ||
		groups.length > 0 ||
		packages.some((pkg) => !pkg.registry || !pkg.name || !pkg.version) ||
		payloads.some(({ source }) => !("url" in source) || !source.url)
	)
		throw invalid("incomplete manifest v2 evidence");
};

const place = (members: readonly Member[], layout: Layout) => {
	const nested = new Set(members.map((member) => member.registration)).size > 1;
	const packages: ProjectedPackage[] = [];
	const files: PlacedFile[] = [];
	for (const { registration, payloads, item } of members) {
		const addFile = (id: string, relative: string): PlacedFile => {
			const payload = payloads.get(id);
			if (payload === undefined) throw invalid("missing payload");
			const file = { registration, payload, path: placed(registration, relative, nested) };
			files.push(file);
			return file;
		};
		if ("prefixable" in item) {
			if (layout === Layout.Flat || (nested && !item.prefixable)) {
				throw invalid("layout would break a fixed tree");
			}
			for (const file of item.files) addFile(file.payloadId, file.relativePath);
			continue;
		}
		const references = item.files.map(({ payloadId, metadata }) => {
			const placement = payloads.get(payloadId)?.placement;
			if (placement?._tag !== "Movable") throw invalid("missing movable payload");
			const relative = layout === Layout.Flat ? placement.flatName : placement.treePath;
			if (relative === undefined) throw invalid("payload has no flat name");
			return { ...addFile(payloadId, relative), metadata };
		});
		packages.push({ registration, instance: item, files: references });
	}
	return { files, packages };
};

export const projectInventories = (
	inventories: readonly Inventory[],
	layout: Layout,
	manifestV2: boolean,
) => {
	const byRegistration = new Map<string, ReadonlyMap<string, Member>>();
	const requests = [];
	for (const inventory of inventories) {
		const { registration } = inventory;
		if (byRegistration.has(registration)) throw invalid("duplicate registration");
		byRegistration.set(registration, indexMembers(inventory, layout, manifestV2));
		for (const request of inventory.requests) requests.push({ ...request, registration });
	}
	requests.sort((a, b) => a.id - b.id);
	if (new Set(requests.map(({ id }) => id)).size !== requests.length)
		throw invalid("duplicate request ID");

	if (layout !== Layout.PerSpec) {
		const all: Member[] = [];
		for (const members of byRegistration.values()) all.push(...members.values());
		return [{ target: undefined, ...place(all, layout) }];
	}
	const views = [];
	for (const target of groupTargets(requests)) {
		const members = byRegistration.get(target.registration);
		const included = [...target.members].map((id) => {
			const member = members?.get(id);
			if (member === undefined) throw invalid("unknown target member");
			return member;
		});
		views.push({ target, ...place(included, layout) });
	}
	return views;
};

export const checkProjection = (
	files: readonly PlacedFile[],
	indexes: readonly { path: string }[],
	windows: boolean,
) => {
	const paths = [
		MANIFEST_FILE,
		README_FILE,
		...files.map(({ path }) => path),
		...indexes.map(({ path }) => path),
	];
	checkDestinations(paths, windows);
	return paths;
};
