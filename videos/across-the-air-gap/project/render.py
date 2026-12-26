from markdown_it import MarkdownIt

with open("notes.md", encoding="utf-8") as notes:
    print(MarkdownIt().render(notes.read()))
