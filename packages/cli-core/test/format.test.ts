import { describe, expect, it } from "vitest";

import { redactCredentials } from "../src/format.js";

describe("redactCredentials", () => {
	it.each([
		["https://user:token@mirror.example/simple/", "https://<redacted>@mirror.example/simple/"],
		["https://token@mirror.example/", "https://<redacted>@mirror.example/"],
		[
			"npm:@acme=https://user:token@npm.acme.example/",
			"npm:@acme=https://<redacted>@npm.acme.example/",
		],
		[
			"*=https://a:b@one.example/ and https://c:d@two.example/",
			"*=https://<redacted>@one.example/ and https://<redacted>@two.example/",
		],
		["https://mirror.example/simple/", "https://mirror.example/simple/"],
		["https://mirror.example/a@b", "https://mirror.example/a@b"],
		["mirror.example", "mirror.example"],
		["https://user:token\n@mirror.example/", "https://<redacted>@mirror.example/"],
		["https://us er:token@mirror.example/", "https://<redacted>@mirror.example/"],
		["https:\\\\user:token@mirror.example/", "https:\\\\<redacted>@mirror.example/"],
		["https:/user:token@mirror.example/", "https:/<redacted>@mirror.example/"],
		["https:user:token@mirror.example/", "https:<redacted>@mirror.example/"],
		["https://user:token with space@mirror.example/", "https://<redacted>@mirror.example/"],
		["https://user:token@mirror.example:bad/", "https://<redacted>@mirror.example:bad/"],
		["@acme/ui=https://npm.acme.example", "@acme/ui=https://npm.acme.example"],
	])("shows %s as %s", (text, shown) => {
		expect(redactCredentials(text)).toBe(shown);
	});
});
