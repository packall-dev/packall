import { appConfig } from "@/configs/app.config";

/**
 * The schema.org description of packall as a free, open-source developer tool.
 *
 * The publisher is the GitHub organization the project lives in. It names no address, email or phone,
 * because the project publishes none; support goes through the issue tracker.
 */
export function softwareApplication(url: (path: string) => string) {
	return {
		"@context": "https://schema.org",
		"@type": "SoftwareApplication",
		name: appConfig.name,
		alternateName: "@packall/cli",
		description: appConfig.description,
		url: url("/"),
		applicationCategory: "DeveloperApplication",
		applicationSubCategory: "npm package bundler",
		operatingSystem: "Windows, macOS, Linux",
		softwareRequirements: "Node.js 20.11 or later",
		downloadUrl: appConfig.npm.url,
		license: `${appConfig.source.url}/blob/main/LICENSE`,
		isAccessibleForFree: true,
		offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
		softwareHelp: { "@type": "CreativeWork", url: url("/docs") },
		sameAs: [appConfig.source.url, appConfig.npm.url],
		publisher: {
			"@type": "Organization",
			name: appConfig.name,
			url: url("/"),
			logo: url("/apple-touch-icon.png"),
			sameAs: [appConfig.source.group],
			contactPoint: {
				"@type": "ContactPoint",
				contactType: "technical support",
				url: `${appConfig.source.url}/issues`,
				availableLanguage: "English",
			},
		},
	};
}
