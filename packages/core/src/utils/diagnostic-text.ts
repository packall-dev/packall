export const diagnosticText = (value: string): string =>
	value.replaceAll(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu, (control) =>
		// Separate adjacent URLs for redaction. Keep the marker next to @ inside credentials.
		/\s/u.test(control) ? " \ufffd" : "\ufffd",
	);
