import { z } from "zod";

export const requestLimit = 12;

const ApprovalSchema = z.enum([
	"pypi",
	"py",
	"pypi:plan",
	"pypi:native",
	"py:*",
	"uv:*",
	"host:*",
	"*",
]);
const EcosystemSchema = z.enum(["npm", "py", "pypi", "uv"]);
const SpecSchema = z.enum([
	"requests",
	"demo==1",
	"npm:demo",
	"pypi:demo==1",
	"pypi:requests",
	"uv:requests",
	"uv:demo==1",
	"py:requests",
	"js:@a/b@1",
]);
const RegistrationSchema = z.enum(["alongside", "replace", "both", "duplicate", "engines"]);
const PolicySchema = z.enum(["warn", "deny"]);

export const choices = {
	approvals: ApprovalSchema.options,
	ecosystem: EcosystemSchema.options,
	spec: SpecSchema.options,
	registration: RegistrationSchema.options,
	policy: PolicySchema.options,
};

const ScenarioSchema = z.strictObject({
	registration: RegistrationSchema,
	ecosystem: EcosystemSchema,
	specs: z
		.array(
			z.strictObject({
				id: z
					.int()
					.min(0)
					.max(requestLimit - 1),
				spec: SpecSchema,
				skipped: z.boolean(),
			}),
		)
		.max(requestLimit)
		.refine((items) => new Set(items.map((item) => item.id)).size === items.length),
	policy: PolicySchema,
	approve: z
		.array(ApprovalSchema)
		.max(ApprovalSchema.options.length)
		.refine((items) => new Set(items).size === items.length),
	preview: z.boolean(),
	strict: z.boolean(),
	file: z.boolean(),
	peer: z.boolean(),
	frozen: z.boolean(),
});

export type Scenario = z.infer<typeof ScenarioSchema>;

const common = {
	strict: false,
	file: false,
	peer: false,
	frozen: false,
	preview: false,
	policy: "deny",
	ecosystem: "npm",
} as const;

function requests(...specs: z.infer<typeof SpecSchema>[]) {
	return specs.map((spec, id) => ({ id, spec, skipped: false }));
}

export const examples = {
	"Mixed requests": {
		...common,
		approve: [],
		registration: "alongside",
		policy: "warn",
		specs: requests("pypi:demo==1", "uv:requests", "requests", "pypi:requests"),
	},
	"Override PyPI": {
		...common,
		approve: [],
		registration: "replace",
		ecosystem: "py",
		specs: requests("npm:demo", "demo==1", "py:requests", "uv:demo==1"),
	},
	"Approval scope": {
		...common,
		registration: "both",
		preview: true,
		approve: ["pypi"],
		specs: requests("requests", "py:requests", "uv:requests"),
	},
	"Skipped input": {
		...common,
		approve: [],
		registration: "engines",
		specs: [...requests("npm:demo"), { id: 1, spec: "py:requests", skipped: true }],
	},
	"Duplicate registration": {
		...common,
		approve: [],
		registration: "duplicate",
		specs: requests("requests"),
	},
	"Compare frozen mode": {
		...common,
		registration: "replace",
		frozen: true,
		approve: ["py:*"],
		specs: requests("pypi:requests"),
	},
} satisfies Record<string, Scenario>;

const SelectionSchema = z
	.strictObject({
		format: z.literal(1),
		build: z.string(),
		compare: z.string().nullable(),
		scenario: ScenarioSchema,
	})
	.refine((value) => value.build !== value.compare);

export type Selection = z.infer<typeof SelectionSchema>;

export function encode(selection: Selection) {
	return encodeURIComponent(JSON.stringify(SelectionSchema.parse(selection)));
}

export function restore(hash: string) {
	if (hash.length > 6000) return;
	try {
		const raw = decodeURIComponent(hash);
		const data: unknown = JSON.parse(raw);
		const parsed = SelectionSchema.safeParse(data);
		return parsed.success && JSON.stringify(data) === raw ? parsed.data : undefined;
	} catch {
		return;
	}
}
