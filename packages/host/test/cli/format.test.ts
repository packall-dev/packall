import { describe, expect, it } from "vitest";

import { redactCredentials, redactText } from "../../src/cli/format.js";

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
		[
			"pypi:https:/user:token@mirror.example/?a=b c#frag",
			"pypi:https:/<redacted>@mirror.example/?<redacted>",
		],
		["https:user:token@mirror.example/", "https:<redacted>@mirror.example/"],
		["https://user:token with space@mirror.example/", "https://<redacted>@mirror.example/"],
		["https://user:token@mirror.example:bad/", "https://<redacted>@mirror.example:bad/"],
		["@acme/ui=https://npm.acme.example", "@acme/ui=https://npm.acme.example"],
	])("shows %s as %s", (text, shown) => {
		expect(redactCredentials(text)).toBe(shown);
	});
});

describe("redactText", () => {
	it.each([
		["ftp:mirror.example?secret", "ftp://mirror.example/?<redacted>"],
		["https://mirror.example or @scope", "https://mirror.example or @scope"],
		[
			"demo @ https://first last:secret@files.example/a.whl?token (line 2)",
			"demo @ https://<redacted>@files.example/a.whl?<redacted> (line 2)",
		],
		["https://a.example/?<redacted>.", "https://a.example/?<redacted>."],
		["https://<redacted>@user:secret@a.example/", "https://<redacted>@a.example/"],
		[
			"Cannot reach https://mirror.example/simple/.",
			"Cannot reach https://mirror.example/simple/.",
		],
		[
			"Cannot reach https://user:token@mirror.example/simple/.",
			"Cannot reach https://<redacted>@mirror.example/simple/.",
		],
		[
			"got 500 from https://mirror.example/simple/?token=abc#frag, retrying",
			"got 500 from https://mirror.example/simple/?<redacted>#<redacted>, retrying",
		],
		[
			"https://<redacted>@mirror.example/simple/?token=abc: not supported",
			"https://<redacted>@mirror.example/simple/?<redacted>: not supported",
		],
		["(see <https://user:pw@a.example/>)", "(see <https://<redacted>@a.example/>)"],
		["no URL here", "no URL here"],
		[
			"/tmp/https:/user:pw@a.example/file?q=1",
			"/tmp/https://<redacted>@a.example/file?<redacted>",
		],
		[
			"C:\\tmp\\https:\\user:pw@a.example\\file#secret",
			"C:\\tmp\\https://<redacted>@a.example/file#<redacted>",
		],
		[
			`Invalid spec "demo @ https://files.example/demo.whl?name=O'Reilly&token=FAKE_QUERY": no`,
			`Invalid spec "demo @ https://files.example/demo.whl?<redacted>": no`,
		],
		["https://us'er:pa'ss@a.example/ failed", "https://<redacted>@a.example/ failed"],
		["'https://u:p@a.example/'.", "'https://<redacted>@a.example/'."],
		["`https://a.example/?t=1`", "`https://a.example/?<redacted>`"],
	])("shows %j as %j", (text, shown) => {
		expect(redactText(text)).toBe(shown);
	});
});
