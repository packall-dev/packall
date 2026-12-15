import { afterEach, describe, expect, it, vi } from "vitest";

import { Host } from "@packall/host";
import { Plugin, Setting } from "@packall/plugin";

const forbidden = vi.fn<() => never>(() => {
	throw new Error("Inspection ran plugin code or attempted I/O");
});
const npm = Plugin.make({
	id: "npm",
	version: "1",
	description: "Node registry",
	rules: forbidden,
	registry: forbidden,
	harness: ["prod", "platforms", "retries"],
	settings: {
		native: Setting.Boolean,
		token: Setting.String.pipe(Setting.withDefault("secret-default"), Setting.secret),
	},
	experimental: [{ id: "native-resolver", settings: ["native"] }],
});
const pypi = Plugin.make({
	id: "pypi",
	version: "2",
	description: "Python registry",
	display: { icon: "package", color: "blue" },
	rules: forbidden,
	registry: forbidden,
	settings: { python: Setting.String },
	experimental: [{ id: "old", settings: ["python"] }],
});
const uv = Plugin.make({
	id: "uv",
	version: "3",
	description: "Python manager",
	display: { icon: "boxes" },
	prepareBundle: forbidden,
	settings: {
		preview: Setting.Boolean,
		limit: Setting.Int,
		platform: Setting.Array(Setting.String),
		cache: Setting.String.pipe(
			Setting.withSchema<string, string>({
				"~standard": { vendor: "test", version: 1, validate: forbidden },
			}),
		),
	},
	capabilities: ["plan"],
	experimental: [
		{ id: "preview", settings: ["preview", "platform"], capabilities: ["plan"] },
		{ id: "limits", settings: ["limit"] },
	],
});
const config = {
	toolVersion: "1",
	default: "npm",
	plugins: [
		["npm", npm, { aliases: ["js"] }],
		["pypi", pypi, { aliases: ["py"], experimental: true }],
		["uv", uv],
	],
	overrides: [["pypi", uv]],
	experimentalFeatures: ["preview"],
} as const satisfies Host.Config;
const host = Host.make(config);
const deny = Host.make({ ...config, experimentalPolicy: "deny" });

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("Host.inspect", () => {
	it("uses the active implementation's display hints for an aliased registration", () => {
		const request = { specs: ["py:demo"] };
		const original = Host.make({ ...config, overrides: [] }).inspect(request);
		expect(original.groups[1]?.metadata.display).toEqual({ icon: "package", color: "blue" });
		const { groups } = host.inspect(request);
		expect(groups[1]).toMatchObject({ registration: "pypi", requestIds: [0] });
		expect(groups[1]?.metadata.display).toStrictEqual({ icon: "boxes" });
		expect(groups[1]?.metadata).toBe(groups[2]?.metadata);
		expect(groups[0]?.metadata).not.toHaveProperty("display");
	});

	it("checks the shape of supplied harness options without exposing their values", () => {
		for (const harness of [
			42,
			[],
			null,
			{ prod: "false" },
			{ registryFallback: 0 },
			{ retries: "0" },
			{ requestTimeoutMs: NaN },
			{ platforms: { _tag: "Targets", targets: [{ os: 1 }] } },
		]) {
			expect(() =>
				Reflect.apply(host.inspect, undefined, [{ specs: ["demo"], harness }]),
			).toThrow("Expected an in-memory inspection request");
		}
		expect(
			host.inspect({
				specs: ["demo"],
				harness: { prod: false, retries: 0, platforms: undefined },
			}).harness,
		).toEqual(["prod", "retries"]);
		expect(
			host.inspect({
				specs: ["demo"],
				harness: { platforms: { _tag: "Targets", targets: [{ os: "linux" }], raw: [] } },
			}).harness,
		).toEqual(["platforms"]);
	});

	it("keeps original specs and global positions across interleaved groups", () => {
		const specs = [
			"pypi:demo==1",
			"uv:requests",
			"requests",
			"pypi:requests",
			"py:npm:x",
			"js:@a/b@1",
		];
		const { routes, groups, diagnostics } = host.inspect({ specs });
		expect(routes.map((route) => route.raw)).toEqual(specs);
		expect(routes.map(({ id, registration, spec }) => [id, registration, spec])).toEqual([
			[0, "pypi", "demo==1"],
			[1, "uv", "requests"],
			[2, "npm", "requests"],
			[3, "pypi", "requests"],
			[4, "pypi", "npm:x"],
			[5, "npm", "@a/b@1"],
		]);
		expect(
			groups.map((group) => [group.registration, group.metadata.id, group.requestIds]),
		).toEqual([
			["npm", "npm", [2, 5]],
			["pypi", "uv", [0, 3, 4]],
			["uv", "uv", [1]],
		]);
		expect(diagnostics).toEqual([
			{ severity: "warning", code: "experimental_use", feature: "pypi" },
		]);
	});

	it("uses the selected alias for bare, unknown and URL inputs and strips a known prefix once", () => {
		const specs = [
			"bare",
			"workspace:*",
			"git+https://host/x",
			"https://host/x:2",
			"file:../x",
			"npm: x:y ",
		];
		const result = host.inspect({ ecosystem: "py", specs });
		expect(result.default).toBe("pypi");
		expect(result.routes.map((route) => route.spec)).toEqual([...specs.slice(0, -1), " x:y "]);
		expect(result.routes.map((route) => route.registration)).toEqual([
			"pypi",
			"pypi",
			"pypi",
			"pypi",
			"pypi",
			"npm",
		]);
		const custom = Host.make({ ...config, plugins: [...config.plugins, ["https", uv]] });
		expect(custom.inspect({ specs: ["https://host/path"] }).routes[0]?.registration).toBe(
			"npm",
		);
	});

	it("never runs hooks or validators, including on a blocked request with pending files", () => {
		vi.stubGlobal("fetch", forbidden);
		const url = "https://user:password@example.org/file";
		const request = {
			specs: [url, "py:demo"],
			options: { npm: { token: "secret-input" }, py: { cache: "private-path" } },
			inputs: [{ kind: "file", registration: "py" }],
			experimental: [url],
		} as const;
		for (const current of [host, deny]) {
			const { routes, ...report } = current.inspect(request);
			expect(routes[0]?.raw).toBe(url);
			expect(report.blocked).toBe(current === deny);
			expect(report.groups[1]?.pending).toEqual(["file", "validation", "resolution"]);
			expect(JSON.stringify(report)).not.toMatch(
				/secret-input|secret-default|password|private-path/,
			);
		}
		expect(forbidden).not.toHaveBeenCalled();
	});

	it("keeps skipped-only and unresolved inputs idle but counts a confirmed lockfile", () => {
		const skipped = {
			specs: [{ spec: "py:skipped", skipped: true }],
			ecosystem: "py",
			options: { pypi: { preview: true } },
		} as const;
		const idle = deny.inspect(skipped);
		expect(idle.routes[0]?.skipped).toBe(true);
		expect(idle.groups[1]?.requestIds).toEqual([]);
		expect(idle.diagnostics).toEqual([]);
		const pending = deny.inspect({ ...skipped, inputs: [{ kind: "file" }] });
		expect(pending.groups[1]?.pending).toContain("file");
		expect(pending.required).toEqual([]);
		expect(pending.blocked).toBe(false);
		const locked = deny.inspect({ ...skipped, inputs: [{ kind: "lockfile" }] });
		expect(locked.required).toEqual(["pypi", "pypi:preview"]);
		expect(locked.blocked).toBe(true);
		expect(
			host.inspect({ inputs: [{ kind: "lockfile", registration: "py" }] }).required,
		).toEqual(["pypi"]);
	});

	it("records supplied settings separately from harness options and enabled features", () => {
		const result = host.inspect({
			specs: ["py:demo"],
			harness: { prod: false },
			options: {
				py: { preview: false, limit: 0, platform: [], cache: undefined },
				npm: { native: true },
			},
			capabilities: { uv: ["plan"] },
		});
		expect(result.harness).toEqual(["prod"]);
		expect(result.groups[1]?.supplied).toEqual(["preview", "limit", "platform"]);
		expect(result.required).toEqual(["pypi", "pypi:limits"]);
		expect(result.groups[0]?.used).toBe(false);
	});

	it.each([
		[{}, "input_invalid"],
		[{ specs: [""] }, "input_invalid"],
		[{ specs: ["py:  "] }, "input_invalid"],
		[{ specs: ["x"], ecosystem: "missing" }, "unknown_registration"],
		[{ inputs: [{ kind: "file", registration: "missing" }] }, "unknown_registration"],
		[{ specs: ["x"], options: { py: { python: "3.12" } } }, "unknown_setting"],
		[{ specs: ["x"], options: { py: {}, pypi: {} } }, "duplicate_namespace"],
		[{ specs: ["x"], capabilities: { pypi: ["old"] } }, "unknown_capability"],
		[{ specs: ["x"], hostFeatures: ["other"] }, "unknown_host_feature"],
	] satisfies Array<[Host.InspectionRequest, string]>)(
		"reports invalid input %#",
		(request, code) => {
			const result = host.inspect(request);
			expect(result.blocked).toBe(true);
			expect(result.diagnostics[0]?.code).toBe(code);
		},
	);
});

describe("experimental approvals", () => {
	it("silently accepts blanket approval when there are no gates to approve", () => {
		const stable = Plugin.make({
			id: "stable",
			version: "1",
			description: "Stable manager",
			prepareBundle: forbidden,
		});
		const current = Host.make({
			toolVersion: "1",
			plugins: [["stable", stable]],
			default: "stable",
		});
		for (const experimentalStrict of [true, false]) {
			const result = current.inspect({
				specs: ["demo"],
				experimental: ["*"],
				experimentalStrict,
			});
			expect(result.approved).toEqual([]);
			expect(result.diagnostics).toEqual([]);
			expect(result.blocked).toBe(false);
		}
		expect(
			current.inspect({
				specs: ["demo"],
				experimental: ["missing:*"],
				experimentalStrict: true,
			}).blocked,
		).toBe(true);
	});

	it.each(["warn", "deny"] as const)(
		"applies %s to secret defaults without disclosing them",
		(experimentalPolicy) => {
			const plugin = Plugin.make({
				id: "manager",
				version: "1",
				description: "Manager",
				prepareBundle: forbidden,
				settings: {
					token: Setting.String.pipe(
						Setting.withSchema<string, string>({
							"~standard": { vendor: "test", version: 1, validate: forbidden },
						}),
						Setting.withDefault("hidden-value"),
						Setting.secret,
					),
					preview: Setting.Boolean.pipe(Setting.withDefault(false), Setting.secret),
					mirrors: Setting.Array(Setting.String).pipe(
						Setting.withDefault(["hidden-url"]),
						Setting.secret,
					),
				},
				experimental: [
					{ id: "auth", settings: ["token"] },
					{ id: "preview", settings: ["preview"] },
					{ id: "mirrors", settings: ["mirrors"] },
				],
			});
			const current = Host.make({
				toolVersion: "1",
				default: "local",
				plugins: [["local", plugin]],
				experimentalPolicy,
			});
			const defaults = current.inspect({ specs: ["demo"] });
			const supplied = current.inspect({
				specs: ["demo"],
				options: { local: { token: "hidden-value", mirrors: ["hidden-url"] } },
			});
			expect(supplied.required).toEqual(defaults.required);
			expect(supplied.diagnostics).toEqual(defaults.diagnostics);
			expect(defaults.required).toEqual(["local:auth", "local:mirrors"]);
			expect(defaults.blocked).toBe(experimentalPolicy === "deny");
			expect(defaults.diagnostics.map((item) => item.severity)).toEqual(
				experimentalPolicy === "deny" ? ["error", "error"] : ["warning", "warning"],
			);
			const overridden = current.inspect({
				specs: ["demo"],
				options: { local: { token: "another-value", preview: true, mirrors: [] } },
				experimental: ["local:auth"],
			});
			expect(overridden.required).toEqual(["local:auth", "local:preview"]);
			expect(overridden.diagnostics).toHaveLength(1);
			expect(
				plugin.metadata.options.every((option) => !Object.hasOwn(option, "default")),
			).toBe(true);
			expect(JSON.stringify([defaults, supplied, overridden, plugin.metadata])).not.toMatch(
				/hidden-value|hidden-url|another-value/,
			);
			expect(forbidden).not.toHaveBeenCalled();
		},
	);

	const request = {
		specs: ["lodash", "pypi:requests==2.32.3", "py:another"],
		options: { npm: { native: true }, py: { preview: true } },
		capabilities: { pypi: ["plan"] },
		hostFeatures: ["preview"],
	};
	const required = ["host:preview", "npm:native-resolver", "pypi", "pypi:preview"];
	it("warns once per gate by default and denies the whole proposal with the same routes", () => {
		const warned = host.inspect(request);
		const blocked = deny.inspect(request);
		expect(warned.required).toEqual(required);
		expect(warned.blocked).toBe(false);
		expect(warned.diagnostics).toEqual(
			required.map((feature) => ({ severity: "warning", code: "experimental_use", feature })),
		);
		expect(blocked.routes).toEqual(warned.routes);
		expect(blocked.blocked).toBe(true);
		expect(blocked.diagnostics).toEqual(
			required.map((feature) => ({
				severity: "error",
				code: "experimental_not_enabled",
				feature,
			})),
		);
		expect(host.inspect({ ...request, experimentalPolicy: "deny" }).blocked).toBe(true);
		expect(deny.inspect({ ...request, experimentalPolicy: "warn" }).blocked).toBe(false);
	});

	it("keeps exact registration and feature approvals separate, including aliases", () => {
		const result = deny.inspect({
			...request,
			experimental: ["py", "host:*", "js:native-resolver"],
		});
		expect(result.diagnostics).toEqual([
			{ severity: "error", code: "experimental_not_enabled", feature: "pypi:preview" },
		]);
		expect(result.approved).toEqual(["pypi", "host:preview", "npm:native-resolver"]);
		expect(
			deny.inspect({
				specs: ["py:x"],
				capabilities: { py: ["plan"] },
				experimental: ["py:preview"],
			}).diagnostics,
		).toEqual([{ severity: "error", code: "experimental_not_enabled", feature: "pypi" }]);
	});

	it("expands only active descriptors, without selecting, enabling or remembering anything", () => {
		const result = deny.inspect({
			specs: ["x"],
			experimental: ["py:*", "pypi", "py:limits", "npm:*", "*"],
		});
		expect(result.approved).toEqual([
			"pypi",
			"pypi:preview",
			"pypi:limits",
			"npm:native-resolver",
			"host:preview",
			"uv:preview",
			"uv:limits",
		]);
		expect(result.required).toEqual([]);
		expect(result.groups.map((group) => group.used)).toEqual([true, false, false]);
		expect(deny.inspect({ ...request, experimental: ["*"] }).diagnostics).toEqual([]);
		expect(deny.inspect(request).blocked).toBe(true);
		const original = Host.make({ ...config, overrides: [] });
		expect(original.inspect({ specs: ["x"], experimental: ["py:*"] }).approved).toEqual([
			"pypi",
			"pypi:old",
		]);
	});

	it("keeps unknown selectors independent of denial and blanket approvals", () => {
		const experimental = [
			"missing:*",
			"py:old",
			"*:preview",
			"py:pre*",
			"npm",
			"missing:*",
			"*",
		];
		const result = deny.inspect({ ...request, experimental });
		expect(result.blocked).toBe(false);
		expect(result.diagnostics).toEqual(
			[0, 1, 2, 3, 4].map((index) => ({
				code: "unknown_experimental",
				severity: "warning",
				index,
			})),
		);
		const strict = host.inspect({ ...request, experimental, experimentalStrict: true });
		expect(strict.blocked).toBe(true);
		expect(strict.diagnostics.every((item) => item.severity === "error")).toBe(true);
		expect(host.inspect({ ...request, experimentalStrict: true }).blocked).toBe(false);
	});

	it("reserves host only when host gates exist and validates their names", () => {
		for (const entry of [
			["host", uv],
			["other", uv, { aliases: ["host"] }],
		] as const) {
			const plugins = [...config.plugins, entry];
			expect(() => Host.make({ ...config, plugins })).toThrow(/namespace/);
			expect(() => Host.make({ ...config, plugins, experimentalFeatures: [] })).not.toThrow();
		}
		expect(() =>
			Host.make({ ...config, experimentalFeatures: ["preview", "preview"] }),
		).toThrow(/Duplicate/);
		expect(() => Host.make({ ...config, experimentalFeatures: ["*"] })).toThrow(/Invalid/);
	});
});
