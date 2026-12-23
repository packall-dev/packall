import { useDocsSearch } from "fumadocs-core/search/client";
import { staticClient } from "fumadocs-core/search/client/orama-static";
import { useOnChange } from "fumadocs-core/utils/use-on-change";
import {
	SearchDialog,
	SearchDialogClose,
	SearchDialogContent,
	SearchDialogFooter,
	SearchDialogHeader,
	SearchDialogIcon,
	SearchDialogInput,
	SearchDialogList,
	SearchDialogOverlay,
	TagsList,
	TagsListItem,
} from "fumadocs-ui/components/dialog/search";
import type { SearchItemType } from "fumadocs-ui/components/dialog/search";
import type { DefaultSearchDialogProps } from "fumadocs-ui/components/dialog/search-default";

import { useMemo, useRef, useState } from "react";

import { allowFocusUntilBlur } from "@/lib/focus";

/**
 * Wraps Fumadocs search dialog primitives with `<SearchDialogFooter>` nested inside
 * `<SearchDialogContent>`, preventing scope tags from rendering into `<body>` while closed.
 */
export function DocsSearchDialog(props: DefaultSearchDialogProps) {
	const {
		type: _type,
		defaultTag,
		tags = [],
		api,
		delayMs,
		allowClear = false,
		links = [],
		footer,
		...rest
	} = props;
	const [tag, setTag] = useState(defaultTag);
	const openerRef = useRef<Element>(null);
	const client = staticClient({ from: api, tag });
	const search = useDocsSearch({ client, delayMs });

	const defaultItems = useMemo<Array<SearchItemType> | null>(() => {
		if (links.length === 0) return null;
		return links.map(([name, link]) => ({
			type: "page",
			id: name,
			content: name,
			url: link,
		}));
	}, [links]);

	useOnChange(defaultTag, (value) => {
		setTag(value);
	});

	return (
		<SearchDialog
			{...search}
			{...rest}
			// A chosen result moves the page, and focusing the opener would scroll it back.
			onSelect={() => {
				openerRef.current = null;
			}}
		>
			<SearchDialogOverlay />
			<SearchDialogContent
				onOpenAutoFocus={() => {
					openerRef.current = document.activeElement;
				}}
				// Radix returns focus to its own trigger, and this dialog has none.
				onCloseAutoFocus={(event) => {
					event.preventDefault();
					const opener = openerRef.current;
					if (!(opener instanceof HTMLElement)) return;

					opener.focus({ preventScroll: true });
					// A control that cannot take focus is hidden, such as one in a closed sidebar.
					if (document.activeElement === opener || opener.tabIndex >= 0) return;

					// The skip link's target stopped being focusable when the dialog opened.
					allowFocusUntilBlur(opener);
					opener.focus({ preventScroll: true });
				}}
			>
				<SearchDialogHeader>
					<SearchDialogIcon />
					<SearchDialogInput />
					<SearchDialogClose />
				</SearchDialogHeader>
				<SearchDialogList defaultItems={defaultItems} />
				<SearchDialogFooter>
					{tags.length > 0 && (
						<TagsList allowClear={allowClear} tag={tag} onTagChange={setTag}>
							{tags.map((item) => (
								<TagsListItem key={item.value} value={item.value}>
									{item.name}
								</TagsListItem>
							))}
						</TagsList>
					)}
					{footer}
				</SearchDialogFooter>
			</SearchDialogContent>
		</SearchDialog>
	);
}
